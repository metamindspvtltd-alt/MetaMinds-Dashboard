/**
 * Erases all records and private backups from this app's default local database.
 * This is deliberately separate from ordinary development startup.
 * Usage: npm run reset:all -- --execute --confirm-delete-all-local-data
 */
import "../src/load-env.mjs";
import { createServer } from "node:net";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

const defaultDir = resolve(join(homedir(), ".meta-minds-portal"));
const dataDir = resolve(process.env.DATA_DIR?.trim() || defaultDir);
const normalized = (value) => process.platform === "win32" ? value.toLowerCase() : value;
if (normalized(dataDir) !== normalized(defaultDir) || process.env.CI || process.env.NODE_ENV === "production") {
  throw new Error("Refusing reset outside the default local development data directory.");
}
if (/(production|live|prod-db)/i.test(dataDir)) throw new Error("Configured data directory looks like production data.");
const databasePath = join(dataDir, "portal.sqlite");
const archiveDatabasePath = join(dataDir, "employee-profile-archive.sqlite");
if (!existsSync(databasePath)) throw new Error("No local portal database exists; there is nothing to reset.");
const db = new DatabaseSync(databasePath);
const appUrl = new URL(process.env.APP_URL || "http://localhost:5173");
if (!["localhost", "127.0.0.1", "[::1]"].includes(appUrl.hostname)) throw new Error("Reset requires a local APP_URL.");

const port = Number(process.env.PORT || 3001);
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
  .all().map((row) => row.name);
const counts = Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n]));
console.log("Local MetaMinds data reset preview (no records changed):");
for (const [table, count] of Object.entries(counts)) if (count) console.log(`  ${table}: ${count}`);
if (existsSync(archiveDatabasePath)) {
  const archiveDb = new DatabaseSync(archiveDatabasePath);
  const snapshotCount = archiveDb.prepare("SELECT COUNT(*) AS n FROM employee_profile_snapshots").get().n;
  archiveDb.close();
  if (snapshotCount) console.log(`  employee_profile_snapshots (separate archive): ${snapshotCount}`);
}
if (!process.argv.includes("--execute")) {
  console.log("Preview only. Add --execute --confirm-delete-all-local-data to erase all listed records and private backups.");
  db.close();
  process.exit(0);
}
if (!process.argv.includes("--confirm-delete-all-local-data")) {
  db.close();
  throw new Error("Explicit confirmation flag --confirm-delete-all-local-data is required.");
}

// Hold the normal API port for the whole destructive section, preventing a
// local app server from opening the same SQLite database mid-reset.
const portGuard = createServer();
await new Promise((resolveListen, rejectListen) => {
  portGuard.once("error", (error) => {
    if (error.code === "EADDRINUSE") rejectListen(new Error(`MetaMinds API is listening on port ${port}; close it before resetting.`));
    else rejectListen(error);
  });
  portGuard.listen({ port, host: "::", ipv6Only: false }, resolveListen);
});

db.exec("PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE");
try {
  for (const table of tables) {
    if (table === "schema_migrations") continue;
    db.prepare(`DELETE FROM "${table}"`).run();
  }
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'").get()) {
    db.exec("DELETE FROM sqlite_sequence");
  }
  db.exec("COMMIT");
  const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
  if (checkpoint.busy !== 0) throw new Error("Could not checkpoint SQLite WAL; no files were removed.");
  db.exec("VACUUM");
} catch (error) {
  db.exec("ROLLBACK");
  db.close();
  throw error;
}
for (const table of tables) {
  if (table === "schema_migrations") continue;
  if (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get().n !== 0) {
    db.close();
    throw new Error(`Reset verification failed: ${table} still has records.`);
  }
}
db.close();

const backupDir = resolve(join(dataDir, "backups"));
const dataPrefix = `${resolve(dataDir)}${sep}`;
if (normalized(backupDir).startsWith(normalized(dataPrefix)) && existsSync(backupDir)) {
  rmSync(backupDir, { recursive: true, force: true });
}
const keyPath = join(dataDir, ".application-key");
if (existsSync(keyPath)) rmSync(keyPath, { force: true });
for (const filename of ["portal.sqlite-wal", "portal.sqlite-shm", "employee-profile-archive.sqlite", "employee-profile-archive.sqlite-wal", "employee-profile-archive.sqlite-shm"]) {
  const sidecar = resolve(join(dataDir, filename));
  if (normalized(sidecar).startsWith(normalized(dataPrefix)) && existsSync(sidecar)) rmSync(sidecar, { force: true });
}
console.log("All database records and private backups were removed. The app will create a new encryption key on its next start.");
console.log("Create the first CEO account with: npm run setup:admin");
await new Promise((resolveClose) => portGuard.close(resolveClose));
