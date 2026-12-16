import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const configuredDataDir = process.env.DATA_DIR?.trim();
if (!configuredDataDir) {
  throw new Error("Set DATA_DIR to the existing production data directory before creating a backup.");
}

const dataDir = resolve(configuredDataDir);
const databasePath = join(dataDir, "portal.sqlite");
const archiveDatabasePath = join(dataDir, "employee-profile-archive.sqlite");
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
const backupArchiveDatabasePath = join(backupDir, "employee-profile-archive.sqlite");
const backupKeyPath = join(backupDir, ".application-key");
let sourceDb;
let backupDb;
let sourceArchiveDb;
let backupArchiveDb;

try {
  sourceDb = new DatabaseSync(databasePath);
  sourceDb.exec("PRAGMA busy_timeout = 5000;");
  sourceDb.exec(`VACUUM INTO '${backupDatabasePath.replace(/'/g, "''")}';`);
  if (existsSync(archiveDatabasePath)) {
    if (!statSync(archiveDatabasePath).isFile()) {
      throw new Error(`Employee profile archive is not a file at ${archiveDatabasePath}.`);
    }
    sourceArchiveDb = new DatabaseSync(archiveDatabasePath);
    sourceArchiveDb.exec("PRAGMA busy_timeout = 5000;");
    sourceArchiveDb.exec(`VACUUM INTO '${backupArchiveDatabasePath.replace(/'/g, "''")}';`);
  }
  copyFileSync(keyPath, backupKeyPath);

  backupDb = new DatabaseSync(backupDatabasePath);
  const integrity = backupDb.prepare("PRAGMA integrity_check").get()?.integrity_check;
  if (integrity !== "ok") {
    throw new Error(`Backup database integrity check failed: ${integrity ?? "no result"}.`);
  }
  if (sourceArchiveDb) {
    backupArchiveDb = new DatabaseSync(backupArchiveDatabasePath);
    const archiveIntegrity = backupArchiveDb.prepare("PRAGMA integrity_check").get()?.integrity_check;
    if (archiveIntegrity !== "ok") {
      throw new Error(`Employee archive backup integrity check failed: ${archiveIntegrity ?? "no result"}.`);
    }
  }
  if (readFileSync(backupKeyPath).length !== 32) {
    throw new Error("The copied application encryption key failed validation.");
  }
  if (process.platform !== "win32") {
    chmodSync(backupDir, 0o700);
    chmodSync(backupDatabasePath, 0o600);
    if (sourceArchiveDb) chmodSync(backupArchiveDatabasePath, 0o600);
    chmodSync(backupKeyPath, 0o600);
  }
} finally {
  backupArchiveDb?.close();
  sourceArchiveDb?.close();
  backupDb?.close();
  sourceDb?.close();
}

console.log(`Verified database${sourceArchiveDb ? " and employee archive" : ""} and encryption-key backup created at ${backupDir}`);
