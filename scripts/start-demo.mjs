import "../src/load-env.mjs";
import { spawn, spawnSync } from "node:child_process";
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
const { apiHost, apiPort, vitePort, apiProxyTarget, appUrl } = resolveDemoLaunchConfig();

const portReady = await prepareDevPorts({
  apiHost,
  apiPort,
  vitePort,
  repoRoot,
  replaceExisting,
});
if (!portReady.ok) {
  process.exit(portReady.exitCode ?? 1);
}

const demoDataDir = resolve(repoRoot, ".meta-minds-demo");
const setup = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "scripts/setup-demo-accounts.mjs"], {
  cwd: repoRoot,
  env: { ...process.env, NODE_ENV: "development" },
  encoding: "utf8",
});
if (setup.error || setup.status !== 0) {
  throw new Error(setup.stderr || setup.error?.message || "Could not prepare the isolated demo accounts.");
}
process.stdout.write(setup.stdout);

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
    APP_URL: appUrl,
    METAMINDS_PORTS_CHECKED: "1",
  },
  stdio: "inherit",
});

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
