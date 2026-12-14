# Database backup and restore

The portal's SQLite file contains sensitive HR data. The sibling `.application-key` decrypts protected database payloads; a database-only backup is incomplete. Keep both files together, restrict access, and encrypt backups outside the application.

## Create a verified backup

Run this from the application release directory with the exact existing production data path:

```sh
DATA_DIR=/absolute/path/to/existing/private/data npm run backup:production
```

The script refuses to run if `DATA_DIR`, `portal.sqlite`, or `.application-key` is missing or invalid. It uses SQLite `VACUUM INTO` for a consistent database snapshot, copies the key beside it, runs `PRAGMA integrity_check`, uses private file permissions on POSIX systems, and prints only the backup directory. Backups are created under `$DATA_DIR/backups/`.

Copy the verified backup directory to a separate protected location and encrypt it at rest. Retain backups according to an approved company policy; the backup directory itself contains sensitive employee data and a decryption key.

## Restore

1. Stop the application and verify that the chosen backup directory contains both `portal.sqlite` and `.application-key`.
2. Create a separate protected copy of the current data directory before changing anything.
3. Restore both files into the exact configured `DATA_DIR`; do not combine a database from one backup with a key from another.
4. Move any existing `portal.sqlite-wal` and `portal.sqlite-shm` aside with the pre-restore copy so they cannot be applied to the restored database.
5. Restrict permissions (`DATA_DIR` and backup directory `0700`; database and key `0600` on POSIX).
6. Start the app and check `/api/health`, the startup log, and representative authorized records. Migrations run at startup; retain the pre-restore copy until the release is verified.

Never restore into a different/empty production directory as a troubleshooting shortcut. Confirm `DATA_DIR` and the existing production files before any restore. Do not run `npm run reset:all`, demo seeders, or destructive cleanup against production.
