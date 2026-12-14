import "./load-env.mjs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { db } from "./database.mjs";
import { hashPassword } from "./domain.mjs";
import { DEFAULT_ADMIN_EMAIL, ensureBootstrapAdminAccount } from "./admin-bootstrap.mjs";

const envPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD || "";
const envEmail = (process.env.ADMIN_BOOTSTRAP_EMAIL || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();

if (envPassword) {
  const result = ensureBootstrapAdminAccount({
    db,
    hashPassword,
    email: envEmail,
    password: envPassword,
  });
  if (result.created) {
    console.log(`CEO account created for ${result.email}. Enroll an authenticator at first sign-in and change the bootstrap password in Settings once configuration is complete.`);
  } else {
    console.log(`A CEO account already exists (${result.email}). Use the authenticated portal to manage access or rotate its password in Settings.`);
  }
  process.exit(0);
}

if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
  throw new Error("Run this setup command in an interactive terminal or set ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD in the environment.");
}

const rl = createInterface({ input: stdin, output: stdout });
try {
  if (db.prepare("SELECT 1 FROM users WHERE role = 'ceo' LIMIT 1").get()) {
    throw new Error("A CEO account already exists. Use the authenticated portal to manage access.");
  }
  const enteredEmail = (await rl.question(`CEO/MD email [${DEFAULT_ADMIN_EMAIL}]: `)).trim();
  const email = (enteredEmail || DEFAULT_ADMIN_EMAIL).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
  rl.close();
  const password = await new Promise((resolve, reject) => {
    let value = "";
    stdout.write("Initial password (minimum 12 characters): ");
    stdin.setRawMode(true);
    stdin.resume();
    const restore = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      stdout.write("\n");
    };
    const onData = (buffer) => {
      for (const character of buffer.toString("utf8")) {
        if (character === "\u0003") {
          restore();
          reject(new Error("Setup cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          restore();
          resolve(value);
          return;
        }
        if (character === "\u007f" || character === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        if (character >= " " && character !== "\u007f" && value.length < 256) value += character;
      }
    };
    stdin.on("data", onData);
  });
  if (password.length < 12) throw new Error("Initial password must be at least 12 characters.");
  const passwordHash = hashPassword(password);
  db.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'ceo', 1)").run(email, passwordHash);
  db.prepare("INSERT OR REPLACE INTO company_settings(key, value) VALUES ('admin_bootstrap_password_pending', 'true')").run();
  console.log("CEO account created. Enroll an authenticator at first sign-in and update your password after setup.");
} finally {
  rl.close();
}
