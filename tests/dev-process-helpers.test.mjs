import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  analyzePortConflictOwners,
  checkPortAvailability,
  hostsToProbeForPort,
  killProcessTree,
  parseDevCliArgs,
  parseLsofListeners,
  parseNetstatListeners,
  resolveDemoLaunchConfig,
} from "../scripts/dev-process-helpers.mjs";

test("parseDevCliArgs and resolveDemoLaunchConfig resolve defaults and overrides", () => {
  assert.deepEqual(parseDevCliArgs([], {}), { replaceExisting: false });
  assert.deepEqual(parseDevCliArgs(["--replace"], {}), { replaceExisting: true });
  assert.deepEqual(parseDevCliArgs([], { METAMINDS_REPLACE_DEV: "1" }), { replaceExisting: true });

  const wifiInterfaces = {
    WiFi: [{ address: "192.168.1.24", family: "IPv4", internal: false }],
    Loopback: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
  };
  const defaults = resolveDemoLaunchConfig({}, wifiInterfaces);
  assert.equal(defaults.apiHost, "127.0.0.1");
  assert.equal(defaults.apiPort, 3002);
  assert.equal(defaults.vitePort, 4173);
  assert.equal(defaults.apiProxyTarget, "http://127.0.0.1:3002");
  assert.equal(defaults.appUrl, "http://localhost:4173");
  assert.equal(defaults.publicAppUrl, "http://192.168.1.24:4173");

  const custom = resolveDemoLaunchConfig(
    { HOST: "127.0.0.1", PORT: "4100", VITE_PORT: "6100", APP_URL: "http://localhost:5173" },
    wifiInterfaces,
  );
  assert.equal(custom.apiProxyTarget, "http://127.0.0.1:4100");
  assert.equal(custom.appUrl, "http://localhost:6100");
  assert.equal(custom.publicAppUrl, "http://192.168.1.24:6100");

  const configuredLan = resolveDemoLaunchConfig(
    { APP_URL: "http://10.20.30.40:5173" },
    wifiInterfaces,
  );
  assert.equal(configuredLan.publicAppUrl, "http://10.20.30.40:4173");
  const publicAppUrlIsNotUsedForLocalDemo = resolveDemoLaunchConfig(
    { APP_URL: "https://portal.example.test" },
    wifiInterfaces,
  );
  assert.equal(publicAppUrlIsNotUsedForLocalDemo.publicAppUrl, "http://192.168.1.24:4173");
  assert.equal(resolveDemoLaunchConfig({}, {}).publicAppUrl, "http://localhost:4173");

  assert.throws(() => resolveDemoLaunchConfig({ PORT: "not-a-port" }), /PORT must be an integer/);
  assert.deepEqual(hostsToProbeForPort("localhost"), ["127.0.0.1", "::1"]);
  assert.deepEqual(hostsToProbeForPort("0.0.0.0"), ["0.0.0.0", "127.0.0.1", "::1"]);
  assert.deepEqual(hostsToProbeForPort("127.0.0.1"), ["127.0.0.1"]);
});

test("checkPortAvailability detects busy IPv4 and IPv6 loopback listeners", async (t) => {
  const ipv4Server = net.createServer();
  await new Promise((resolve, reject) => {
    ipv4Server.once("error", reject);
    ipv4Server.listen(0, "127.0.0.1", resolve);
  });
  const ipv4Port = ipv4Server.address().port;
  try {
    const busy = await checkPortAvailability(ipv4Port, ["127.0.0.1"]);
    assert.equal(busy.free, false);
  } finally {
    await new Promise((resolve) => ipv4Server.close(resolve));
  }

  const afterClose = await checkPortAvailability(ipv4Port, ["127.0.0.1"]);
  assert.equal(afterClose.free, true);

  let ipv6Server = net.createServer();
  try {
    await new Promise((resolve, reject) => {
      ipv6Server.once("error", reject);
      ipv6Server.listen(0, "::1", resolve);
    });
  } catch (error) {
    if (error?.code === "EADDRNOTAVAIL" || error?.code === "EAFNOSUPPORT") {
      t.skip("IPv6 loopback ::1 is not enabled on this host");
      return;
    }
    throw error;
  }

  const ipv6Port = ipv6Server.address().port;
  try {
    const busyLoopback = await checkPortAvailability(ipv6Port, ["127.0.0.1", "::1"]);
    assert.equal(busyLoopback.free, false);
    assert.equal(busyLoopback.host, "::1");
  } finally {
    await new Promise((resolve) => ipv6Server.close(resolve));
  }
});

test("parseNetstatListeners and parseLsofListeners deduplicate LISTEN sockets", () => {
  const netstatOutput = [
    "  TCP    127.0.0.1:3002         0.0.0.0:0              LISTENING       7816",
    "  TCP    127.0.0.1:3002         127.0.0.1:59001        ESTABLISHED     7816",
    "  TCP    [::1]:5174             [::]:0                 LISTENING       11116",
    "  TCP    [::1]:5174             [::1]:59002            TIME_WAIT       0",
  ].join("\n");
  assert.deepEqual(parseNetstatListeners(netstatOutput, [3002, 5174]), [
    { localAddress: "127.0.0.1", port: 3002, pid: 7816 },
    { localAddress: "::1", port: 5174, pid: 11116 },
  ]);

  const lsofOutput = "p2201\ncnode\nn127.0.0.1:3002\np2202\ncnode\nn[::1]:5174\n";
  assert.deepEqual(parseLsofListeners(lsofOutput, [3002, 5174]), [
    { localAddress: "127.0.0.1", port: 3002, pid: 2201, name: "node" },
    { localAddress: "::1", port: 5174, pid: 2202, name: "node" },
  ]);
});

test("analyzePortConflictOwners separates active, orphaned, and external listeners", () => {
  const repoRoot = "D:\\Projects\\MetaMinds-Dashboard";
  const processes = [
    { pid: 19364, parentPid: 16604, name: "node.exe", commandLine: "node scripts/start-demo.mjs" },
    { pid: 27592, parentPid: 19364, name: "node.exe", commandLine: "node D:\\Projects\\MetaMinds-Dashboard\\dev.mjs" },
    {
      pid: 16956,
      parentPid: 27592,
      name: "node.exe",
      commandLine: "node --watch --disable-warning=ExperimentalWarning D:\\Projects\\MetaMinds-Dashboard\\src\\server.mjs",
    },
    {
      pid: 7816,
      parentPid: 16956,
      name: "node.exe",
      commandLine: "node --disable-warning=ExperimentalWarning src/server.mjs",
    },
    {
      pid: 11116,
      parentPid: 27592,
      name: "node.exe",
      commandLine: "node D:\\Projects\\MetaMinds-Dashboard\\node_modules\\vite\\bin\\vite.js",
    },
    {
      pid: 8801,
      parentPid: 99999,
      name: "node.exe",
      commandLine: "node --disable-warning=ExperimentalWarning src/server.mjs",
    },
    {
      pid: 8802,
      parentPid: 99999,
      name: "node.exe",
      commandLine: "node D:\\Projects\\MetaMinds-Dashboard\\node_modules\\vite\\bin\\vite.js",
    },
    {
      pid: 9901,
      parentPid: 1,
      name: "python.exe",
      commandLine: "python -m http.server 3002",
    },
    {
      pid: 9902,
      parentPid: 1,
      name: "node.exe",
      commandLine: "node D:\\Projects\\MetaMinds-Dashboard\\tests\\dev-process-helpers.test.mjs",
    },
  ];

  const active = analyzePortConflictOwners({
    listeners: [
      { port: 3002, pid: 7816 },
      { port: 5174, pid: 11116 },
    ],
    processes,
    repoRoot,
    apiPort: 3002,
  });
  assert.equal(active.activeRepoListeners.length, 2);
  assert.equal(active.orphanedRepoListeners.length, 0);
  assert.equal(active.externalListeners.length, 0);
  assert.equal(active.activeRepoListeners[0].coordinatorPid, 19364);

  const orphaned = analyzePortConflictOwners({
    listeners: [
      { port: 3002, pid: 8801 },
      { port: 5174, pid: 8802 },
    ],
    processes,
    repoRoot,
    apiPort: 3002,
  });
  assert.equal(orphaned.orphanedRepoListeners.length, 2);
  assert.equal(orphaned.activeRepoListeners.length, 0);
  assert.equal(orphaned.externalListeners.length, 0);

  const external = analyzePortConflictOwners({
    listeners: [
      { port: 3002, pid: 9901 },
      { port: 5174, pid: 9902 },
    ],
    processes,
    repoRoot,
    apiPort: 3002,
  });
  assert.equal(external.externalListeners.length, 2);
  assert.equal(external.orphanedRepoListeners.length, 0);
  assert.equal(external.activeRepoListeners.length, 0);

  const posixRepoRoot = "/home/runner/work/MetaMinds-Dashboard/MetaMinds-Dashboard";
  const posixProcesses = [
    { pid: 100, parentPid: 1, name: "node", commandLine: "node /home/runner/work/MetaMinds-Dashboard/MetaMinds-Dashboard/dev.mjs" },
    { pid: 101, parentPid: 100, name: "node", commandLine: "node --disable-warning=ExperimentalWarning src/server.mjs" },
    { pid: 102, parentPid: 100, name: "node", commandLine: "node /home/runner/work/MetaMinds-Dashboard/MetaMinds-Dashboard/node_modules/vite/bin/vite.js" },
  ];
  const posixActive = analyzePortConflictOwners({
    listeners: [
      { port: 3002, pid: 101 },
      { port: 5174, pid: 102 },
    ],
    processes: posixProcesses,
    repoRoot: posixRepoRoot,
    apiPort: 3002,
  });
  assert.equal(posixActive.activeRepoListeners.length, 2);
  assert.equal(posixActive.orphanedRepoListeners.length, 0);
  assert.equal(posixActive.externalListeners.length, 0);
});

test("killProcessTree terminates a nested grandchild process holding a TCP port", async () => {
  const grandchildScript = [
    'import net from "node:net";',
    'const s = net.createServer();',
    's.listen(0, "127.0.0.1", () => {',
    '  process.stdout.write(String(s.address().port) + "\\n");',
    '});',
    'setInterval(() => {}, 60000);',
  ].join(" ");

  const parentScript = [
    'import { spawn } from "node:child_process";',
    `const child = spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(grandchildScript)}], { stdio: ["ignore", "pipe", "inherit"] });`,
    'child.stdout.on("data", (chunk) => process.stdout.write(chunk));',
    'setInterval(() => {}, 60000);',
  ].join(" ");

  const parent = spawn(process.execPath, ["--input-type=module", "-e", parentScript], {
    stdio: ["ignore", "pipe", "inherit"],
  });

  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for grandchild listener port")), 5000);
    parent.stdout.on("data", (chunk) => {
      const value = Number(String(chunk).trim());
      if (Number.isInteger(value) && value > 0) {
        clearTimeout(timer);
        resolve(value);
      }
    });
  });

  try {
    const busy = await checkPortAvailability(port, ["127.0.0.1"]);
    assert.equal(busy.free, false);

    assert.equal(killProcessTree(parent), true);

    let released = false;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const status = await checkPortAvailability(port, ["127.0.0.1"]);
      if (status.free) {
        released = true;
        break;
      }
      await delay(100);
    }
    assert.equal(released, true, `Expected port ${port} held by grandchild to be freed by killProcessTree`);
  } finally {
    killProcessTree(parent);
  }
});

test("killProcessTree signals root and nested descendants on POSIX platforms", () => {
  const signaled = [];
  const psOutput = [
    "  500   100",
    "  501   500",
    "  502   501",
    "  999     1",
  ].join("\n");

  const ok = killProcessTree(500, "linux", {
    runSync: (cmd, args) => {
      assert.equal(cmd, "ps");
      assert.deepEqual(args, ["-eo", "pid=,ppid="]);
      return { status: 0, stdout: psOutput };
    },
    sendSignal: (pid, signal) => {
      signaled.push({ pid, signal });
    },
  });

  assert.equal(ok, true);
  assert.deepEqual(signaled, [
    { pid: 500, signal: "SIGTERM" },
    { pid: 502, signal: "SIGTERM" },
    { pid: 501, signal: "SIGTERM" },
  ]);
});

async function reserveEphemeralPort(host = "127.0.0.1") {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("start-demo.mjs exits cleanly on busy port without starting node --watch", async () => {
  const blocker = net.createServer();
  await new Promise((resolve, reject) => {
    blocker.once("error", reject);
    blocker.listen(0, "127.0.0.1", resolve);
  });
  const busyApiPort = blocker.address().port;
  const freeVitePort = await reserveEphemeralPort("127.0.0.1");

  try {
    const result = await new Promise((resolve, reject) => {
      const proc = spawn(process.execPath, ["scripts/start-demo.mjs"], {
        env: {
          ...process.env,
          HOST: "127.0.0.1",
          PORT: String(busyApiPort),
          VITE_PORT: String(freeVitePort),
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      proc.stdout.on("data", (chunk) => { stdout += chunk; });
      proc.stderr.on("data", (chunk) => { stderr += chunk; });
      const timer = setTimeout(() => {
        killProcessTree(proc);
        reject(new Error("start-demo.mjs hung instead of failing fast on busy port"));
      }, 8000);
      proc.on("exit", (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });

    assert.equal(result.code, 1);
    assert.doesNotMatch(result.stdout, /Demo accounts ready/);
    assert.match(result.stderr, /already/i);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test("dev.mjs starts API + Vite on isolated ports and releases all ports on teardown", async () => {
  const apiPort = await reserveEphemeralPort("127.0.0.1");
  const vitePort = await reserveEphemeralPort("127.0.0.1");
  const tempDataDir = mkdtempSync(join(tmpdir(), "mm-dev-test-"));

  const devProc = spawn(process.execPath, ["dev.mjs"], {
    env: {
      ...process.env,
      DATA_DIR: tempDataDir,
      NODE_ENV: "development",
      DEMO_MODE: "true",
      HOST: "127.0.0.1",
      PORT: String(apiPort),
      VITE_PORT: String(vitePort),
      VITE_API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`,
      APP_URL: `http://localhost:${vitePort}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let logs = "";
  devProc.stdout.on("data", (chunk) => { logs += chunk; });
  devProc.stderr.on("data", (chunk) => { logs += chunk; });

  try {
    let apiReady = false;
    let websiteReady = false;
    let portalReady = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      if (!apiReady) {
        try {
          const res = await fetch(`http://127.0.0.1:${apiPort}/api/auth/me`);
          if (res.ok) apiReady = true;
        } catch {}
      }
      if (!websiteReady) {
        try {
          const res = await fetch(`http://localhost:${vitePort}`);
          websiteReady = res.ok && (await res.text()).includes("Meta Minds | Engineering Digital Experiences");
        } catch {}
      }
      if (!portalReady) {
        try {
          const res = await fetch(`http://localhost:${vitePort}/employee/`);
          portalReady = res.ok && (await res.text()).includes("People portal");
        } catch {}
      }
      if (apiReady && websiteReady && portalReady) break;
      await delay(200);
    }

    assert.equal(apiReady, true, `API did not start cleanly. Logs:\n${logs}`);
    assert.equal(websiteReady, true, `Company website did not load at /. Logs:\n${logs}`);
    assert.equal(portalReady, true, `Employee portal did not load at /employee/. Logs:\n${logs}`);
  } finally {
    killProcessTree(devProc);
    let freed = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const apiFree = (await checkPortAvailability(apiPort, ["127.0.0.1"])).free;
      const viteFree = (await checkPortAvailability(vitePort, ["127.0.0.1", "::1"])).free;
      if (apiFree && viteFree) {
        freed = true;
        break;
      }
      await delay(100);
    }
    try {
      rmSync(tempDataDir, { recursive: true, force: true });
    } catch {}
    assert.equal(freed, true, "Expected API and Vite ports to be freed after killProcessTree");
  }
});
