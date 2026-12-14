export const DEFAULT_ADMIN_EMAIL = "support.metaminds@gmail.com";

/**
 * Ensures an initial CEO account exists when explicitly requested via
 * environment bootstrap variables (`ADMIN_BOOTSTRAP_PASSWORD`).
 * Never overwrites or alters existing CEO accounts.
 */
export function ensureBootstrapAdminAccount({
  db,
  hashPassword,
  email = process.env.ADMIN_BOOTSTRAP_EMAIL,
  password = process.env.ADMIN_BOOTSTRAP_PASSWORD,
} = {}) {
  if (!db || typeof hashPassword !== "function") return { created: false, reason: "invalid_dependencies" };

  const existingCeo = db.prepare("SELECT id, email FROM users WHERE role = 'ceo' LIMIT 1").get();
  if (existingCeo) {
    return { created: false, reason: "ceo_exists", email: existingCeo.email };
  }

  const trimmedPassword = typeof password === "string" ? password : "";
  if (!trimmedPassword) {
    return { created: false, reason: "password_not_configured" };
  }
  if (trimmedPassword.length < 12) {
    throw new Error("ADMIN_BOOTSTRAP_PASSWORD must be at least 12 characters.");
  }

  const resolvedEmail = (String(email || DEFAULT_ADMIN_EMAIL).trim() || DEFAULT_ADMIN_EMAIL).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resolvedEmail)) {
    throw new Error("ADMIN_BOOTSTRAP_EMAIL must be a valid email address.");
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const doubleCheck = db.prepare("SELECT id, email FROM users WHERE role = 'ceo' LIMIT 1").get();
    if (doubleCheck) {
      db.exec("COMMIT");
      return { created: false, reason: "ceo_exists", email: doubleCheck.email };
    }
    const existingByEmail = db.prepare("SELECT id, role FROM users WHERE email = ? COLLATE NOCASE LIMIT 1").get(resolvedEmail);
    if (existingByEmail) {
      throw new Error(`Cannot bootstrap CEO account: ${resolvedEmail} already belongs to another portal role.`);
    }
    db.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'ceo', 1)").run(
      resolvedEmail,
      hashPassword(trimmedPassword),
    );
    db.prepare("INSERT OR REPLACE INTO company_settings(key, value) VALUES ('admin_bootstrap_password_pending', 'true')").run();
    db.exec("COMMIT");
    return { created: true, reason: "created", email: resolvedEmail };
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw error;
  }
}

export function clearBootstrapPasswordPending(db) {
  db.prepare("DELETE FROM company_settings WHERE key = 'admin_bootstrap_password_pending'").run();
}
