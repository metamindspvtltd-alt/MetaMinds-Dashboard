import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const configuredDataDir = process.env.DATA_DIR?.trim();
if (!configuredDataDir) {
  throw new Error("Set DATA_DIR to the existing production data directory before creating a backup.");
}

const dataDir = resolve(configuredDataDir);
const databasePath = join(dataDir, "portal.sqlite");
const keyPath = join(dataDir, ".application-key");
if (!existsSync(databasePath) || !statSync(databasePath).isFile()) {
  throw new Error(`The existing portal database was not found at ${databasePath}. No files were created.`);
}
if (!existsSync(keyPath) || !statSync(keyPath).isFile()) {
  throw new Error(`The application encryption key was not found at ${keyPath}. No files were created.`);
}
if (readFileSync(keyPath).length !== 32) {
  throw new Error("The application encryption key is invalid; refusing to create an unusable backup.");
}

const backupRoot = join(dataDir, "backups");
mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const backupDir = mkdtempSync(join(backupRoot, `backup-${timestamp}-`));
const backupDatabasePath = join(backupDir, "portal.sqlite");
const backupKeyPath = join(backupDir, ".application-key");
let sourceDb;
let backupDb;

try {
  sourceDb = new DatabaseSync(databasePath);
  sourceDb.exec("PRAGMA busy_timeout = 5000;");
  sourceDb.exec(`VACUUM INTO '${backupDatabasePath.replace(/'/g, "''")}';`);
  copyFileSync(keyPath, backupKeyPath);

  backupDb = new DatabaseSync(backupDatabasePath);
  const integrity = backupDb.prepare("PRAGMA integrity_check").get()?.integrity_check;
  if (integrity !== "ok") {
    throw new Error(`Backup database integrity check failed: ${integrity ?? "no result"}.`);
  }
  if (readFileSync(backupKeyPath).length !== 32) {
    throw new Error("The copied application encryption key failed validation.");
  }
  if (process.platform !== "win32") {
    chmodSync(backupDir, 0o700);
    chmodSync(backupDatabasePath, 0o600);
    chmodSync(backupKeyPath, 0o600);
  }
} finally {
  backupDb?.close();
  sourceDb?.close();
}

console.log(`Verified database and encryption-key backup created at ${backupDir}`);
