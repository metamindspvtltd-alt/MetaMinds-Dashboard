import { existsSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";

/**
 * Load `.env` from the working directory when present without emitting missing-file warnings.
 */
export function loadOptionalEnvFile(rootDir = process.cwd()) {
  const envFilePath = resolve(rootDir, ".env");
  if (existsSync(envFilePath) && typeof process.loadEnvFile === "function") {
    process.loadEnvFile(envFilePath);
  }
}

loadOptionalEnvFile();
