import "../src/load-env.mjs";
import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { resolve, join } from "node:path";
import { resolveDemoLaunchConfig } from "./dev-process-helpers.mjs";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dataDir = resolve(repoRoot, ".meta-minds-demo");
const databasePath = join(dataDir, "portal.sqlite");
if (process.env.CI || process.env.NODE_ENV === "production") {
  throw new Error("Refusing to clear demo data in CI or production.");
}
if (!existsSync(databasePath)) throw new Error("No isolated demo database exists; there is nothing to clear.");
const { apiPort, appUrl } = resolveDemoLaunchConfig();
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(appUrl).hostname)) {
  throw new Error("Demo-data cleanup requires a local APP_URL.");
}

const db = new DatabaseSync(databasePath);
const portGuard = createServer();
try {
  const tables = db.prepare(`
    SELECT name FROM sqlite_master
    WHERE type='table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `).all().map(({ name }) => name);
  if (!tables.includes("users") || !tables.includes("employees")) {
    throw new Error("The demo database is missing its user or employee tables.");
  }

  const ceoCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='ceo'").get().n;
  const teamLeadCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='team_lead'").get().n;
  if (ceoCount < 1 || teamLeadCount < 1) {
    throw new Error("Expected an existing CEO/admin and team-lead account; refusing to alter this database.");
  }

  await new Promise((resolveListen, rejectListen) => {
    portGuard.once("error", (error) => {
      if (error.code === "EADDRINUSE") rejectListen(new Error(`MetaMinds API is listening on port ${apiPort}; close it before clearing demo data.`));
      else rejectListen(error);
    });
    portGuard.listen({ port: apiPort, host: "::", ipv6Only: false }, resolveListen);
  });

  const demoEmployeeCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='employee'").get().n;
  const preservedTables = new Set([
    "schema_migrations",
    "company_settings",
    "company_holidays",
    "calendar_observances",
    "attendance_automation_policy",
    "departments",
    "teams",
    "leave_types",
  ]);
  const retainedEmployeeTables = new Set([
    "employee_emergency_contacts",
    "employee_self_profiles",
    "employee_skills",
    "team_members",
  ]);

  db.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE");
  try {
    for (const table of tables) {
      if (preservedTables.has(table)) continue;
      if (table === "users") {
        db.exec("DELETE FROM users WHERE role NOT IN ('ceo', 'team_lead')");
      } else if (table === "employees") {
        db.exec(`
          DELETE FROM employees
          WHERE user_id NOT IN (SELECT id FROM users WHERE role='team_lead')
        `);
      } else if (retainedEmployeeTables.has(table)) {
        db.exec(`
          DELETE FROM "${table}"
          WHERE employee_id NOT IN (
            SELECT e.id FROM employees e JOIN users u ON u.id=e.user_id WHERE u.role='team_lead'
          )
        `);
      } else {
        db.exec(`DELETE FROM "${table}"`);
      }
    }
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'").get()) {
      db.exec("DELETE FROM sqlite_sequence");
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }

  db.exec("PRAGMA foreign_keys=ON");
  const remainingEmployees = db.prepare(`
    SELECT COUNT(*) AS n FROM employees e
    JOIN users u ON u.id=e.user_id
    WHERE u.role <> 'team_lead'
  `).get().n;
  const remainingEmployeeUsers = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='employee'").get().n;
  if (remainingEmployees !== 0 || remainingEmployeeUsers !== 0) {
    throw new Error("Cleanup verification failed: demo employee accounts or profiles remain.");
  }
  for (const table of tables) {
    if (preservedTables.has(table) || table === "users" || table === "employees" || retainedEmployeeTables.has(table)) continue;
    if (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n !== 0) {
      throw new Error(`Cleanup verification failed: ${table} still contains demo records.`);
    }
  }

  const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
  if (checkpoint.busy !== 0) throw new Error("Could not checkpoint the demo database WAL.");
  db.exec("VACUUM");
  const preservedAccounts = db.prepare("SELECT email, role FROM users ORDER BY role, email").all();
  console.log(`Removed ${demoEmployeeCount} demo employee accounts and all sample operational data.`);
  console.log(`Preserved CEO/admin and team-lead accounts: ${preservedAccounts.map(({ email, role }) => `${role} ${email}`).join(", ")}`);
} finally {
  db.close();
  if (portGuard.listening) await new Promise((resolveClose) => portGuard.close(resolveClose));
}
