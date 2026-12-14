import "../src/load-env.mjs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import {
  killProcessTree,
  parseDevCliArgs,
  prepareDevPorts,
  resolveDemoLaunchConfig,
} from "./dev-process-helpers.mjs";

const repoRoot = process.cwd();
const { replaceExisting } = parseDevCliArgs();
const { apiHost, apiPort, vitePort, apiProxyTarget, appUrl, publicAppUrl } = resolveDemoLaunchConfig();

function openWebsite(url) {
  const command = process.platform === "win32"
    ? ["cmd.exe", ["/c", "start", "", url]]
    : process.platform === "darwin"
      ? ["open", [url]]
      : ["xdg-open", [url]];
  const opener = spawn(command[0], command[1], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  opener.on("error", (error) => {
    console.warn(`Could not open the website automatically: ${error.message}`);
    console.warn(`Open it manually at ${url}`);
  });
  opener.unref();
}

const portReady = await prepareDevPorts({
  apiHost,
  apiPort,
  vitePort,
  publicAppUrl,
  repoRoot,
  replaceExisting,
});
if (!portReady.ok) {
  if (portReady.exitCode === 0) {
    openWebsite(`${appUrl}/`);
  }
  process.exit(portReady.exitCode ?? 1);
}

const demoDataDir = resolve(repoRoot, ".meta-minds-demo");
const demo = spawn(process.execPath, [resolve(repoRoot, "dev.mjs")], {
  cwd: repoRoot,
  env: {
    ...process.env,
    DATA_DIR: demoDataDir,
    NODE_ENV: "development",
    DEMO_MODE: "true",
    HOST: apiHost,
    PORT: String(apiPort),
    VITE_PORT: String(vitePort),
    VITE_API_PROXY_TARGET: apiProxyTarget,
    METAMINDS_OPEN_SITE: "1",
    APP_URL: publicAppUrl,
    METAMINDS_PORTS_CHECKED: "1",
  },
  stdio: "inherit",
});
if (publicAppUrl !== appUrl) {
  console.log(`Mobile / invitation link: ${publicAppUrl}/employee/ (open on the same Wi-Fi network).`);
}

let cleanedUp = false;
function cleanupChild() {
  if (cleanedUp) return;
  cleanedUp = true;
  killProcessTree(demo);
}

function shutdown(exitCode = 0) {
  cleanupChild();
  process.exit(exitCode);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"]) {
  process.on(signal, () => shutdown(0));
}
process.on("exit", cleanupChild);
demo.on("exit", (code) => {
  cleanedUp = true;
  process.exit(code ?? 0);
});
