import { chmodSync } from "node:fs";
import { join } from "node:path";
import { createCipheriv, randomBytes } from "node:crypto";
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
