import { spawn } from "node:child_process";
import process from "node:process";
import fs from "node:fs";
import path from "node:path";
import {
  killProcessTree,
  parseDevCliArgs,
  prepareDevPorts,
} from "./scripts/dev-process-helpers.mjs";

const isWin = process.platform === "win32";
const repoRoot = process.cwd();
const localVitePath = path.resolve("node_modules", "vite", "bin", "vite.js");
const serverEntryPath = path.resolve("src", "server.mjs");
const hasLocalVite = fs.existsSync(localVitePath);
const apiHost = process.env.HOST || "0.0.0.0";
const apiPort = process.env.PORT || "3001";
const appPort = process.env.VITE_PORT || "5173";

if (process.env.METAMINDS_PORTS_CHECKED !== "1") {
  const { replaceExisting } = parseDevCliArgs();
  const portReady = await prepareDevPorts({
    apiHost,
    apiPort: Number(apiPort),
    vitePort: Number(appPort),
    repoRoot,
    replaceExisting,
  });
  if (!portReady.ok) {
    process.exit(portReady.exitCode ?? 1);
  }
}

console.log("\x1b[36m%s\x1b[0m", "====================================================");
console.log("\x1b[36m%s\x1b[0m", " Starting MetaMinds Portal (Server + Client)        ");
console.log("\x1b[36m%s\x1b[0m", ` Backend API : http://localhost:${apiPort}                `);
console.log("\x1b[36m%s\x1b[0m", ` Frontend App: http://localhost:${appPort}                `);
console.log("\x1b[36m%s\x1b[0m", "====================================================");

let shuttingDown = false;
let cleanedUp = false;
let serverProcess = null;
let restartTimer = null;

function startServer() {
  if (shuttingDown) return;
  const hasDotEnv = fs.existsSync(path.resolve(repoRoot, ".env"));
  const serverArgs = [
    "--watch",
    ...(hasDotEnv ? ["--env-file-if-exists=.env"] : []),
    "--disable-warning=ExperimentalWarning",
    serverEntryPath,
  ];
  serverProcess = spawn(
    process.execPath,
    serverArgs,
    { stdio: "inherit" }
  );

  serverProcess.on("error", (err) => {
    console.error("\x1b[31m[server error]\x1b[0m", err);
  });

  serverProcess.on("exit", (code) => {
    if (!shuttingDown) {
      console.log("\x1b[33m[server exited with code " + code + ", restarting in 500ms...]\x1b[0m");
      restartTimer = setTimeout(startServer, 500);
    }
  });
}

startServer();

// 2. Start Vite on the configured frontend port
const client = hasLocalVite
  ? spawn(process.execPath, [localVitePath], { stdio: "inherit" })
  : spawn(isWin ? "npx.cmd" : "npx", ["vite"], { stdio: "inherit", shell: isWin });

client.on("error", (err) => {
  console.error("\x1b[31m[client error]\x1b[0m", err);
  if (!shuttingDown) shutdown(1);
});

client.on("exit", (code) => {
  if (shuttingDown) return;
  console.error(`\x1b[31m[client exited with code ${code ?? 1}; stopping backend server]\x1b[0m`);
  shutdown(code && code !== 0 ? code : 1);
});

function cleanupChildren() {
  if (cleanedUp) return;
  cleanedUp = true;
  shuttingDown = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  killProcessTree(serverProcess);
  killProcessTree(client);
}

function shutdown(exitCode = 0) {
  cleanupChildren();
  process.exit(exitCode);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) {
  process.on(signal, () => shutdown(0));
}
process.on("exit", cleanupChildren);
