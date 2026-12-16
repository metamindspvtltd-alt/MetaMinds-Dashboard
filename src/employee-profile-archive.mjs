import { chmodSync } from "node:fs";
import { join } from "node:path";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { dataDir, encryptionKey } from "./database.mjs";

const archivePath = join(dataDir, "employee-profile-archive.sqlite");
const archiveDb = new DatabaseSync(archivePath);
archiveDb.exec(`
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS employee_profile_snapshots (
    employee_row_id INTEGER PRIMARY KEY,
    archived_at TEXT NOT NULL,
    archived_by INTEGER NOT NULL,
    encrypted_profile TEXT NOT NULL
  );
`);
chmodSync(archivePath, 0o600);

function encryptProfile(profile) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(profile)), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

function decryptProfile(value) {
  const parts = value.split(".");
  if (parts.length !== 3) throw new Error("Employee profile archive entry is invalid.");
  const [iv, tag, encrypted] = parts.map((part) => Buffer.from(part, "base64url"));
  if (iv.length !== 12 || tag.length !== 16) throw new Error("Employee profile archive entry is invalid.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8"));
}

export function saveEmployeeProfileSnapshot(employeeRowId, archivedAt, archivedBy, profile) {
  archiveDb.prepare(`
    INSERT INTO employee_profile_snapshots (
      employee_row_id, archived_at, archived_by, encrypted_profile
    ) VALUES (?, ?, ?, ?)
    ON CONFLICT(employee_row_id) DO UPDATE SET
      archived_at = excluded.archived_at,
      archived_by = excluded.archived_by,
      encrypted_profile = excluded.encrypted_profile
  `).run(employeeRowId, archivedAt, archivedBy, encryptProfile(profile));
}

export function loadEmployeeProfileSnapshot(employeeRowId) {
  const snapshot = archiveDb.prepare(`
    SELECT encrypted_profile AS encryptedProfile
    FROM employee_profile_snapshots
    WHERE employee_row_id = ?
  `).get(employeeRowId);
  return snapshot ? decryptProfile(snapshot.encryptedProfile) : null;
}
