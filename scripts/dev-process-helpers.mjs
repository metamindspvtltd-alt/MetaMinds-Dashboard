import { spawnSync } from "node:child_process";
import net from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

/**
 * Parse CLI flags controlling dev startup behavior.
 */
export function parseDevCliArgs(argv = process.argv.slice(2), env = process.env) {
  const args = new Set(argv);
  return {
    replaceExisting: args.has("--replace") || args.has("--force") || env.METAMINDS_REPLACE_DEV === "1",
  };
}

/**
 * Resolve and validate port/host environment settings for the development launcher.
 */
function localNetworkIpv4(interfaces) {
  const addresses = Object.values(interfaces)
    .flat()
    .filter((entry) => entry && (entry.family === "IPv4" || entry.family === 4) && !entry.internal)
    .map((entry) => entry.address)
    .filter(isPrivateLanIpv4);
  const priority = (address) => {
    if (address.startsWith("192.168.")) return 0;
    if (address.startsWith("10.")) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return 2;
    return 3;
  };
  return addresses.sort((left, right) => priority(left) - priority(right))[0] || "";
}

function isPrivateLanIpv4(address) {
  if (net.isIP(address) !== 4) return false;
  const [first, second] = address.split(".").map(Number);
  return first === 10
    || (first === 192 && second === 168)
    || (first === 172 && second >= 16 && second <= 31);
}

export function resolveDevLaunchConfig(env = process.env, interfaces = networkInterfaces()) {
  const apiHost = env.HOST || "127.0.0.1";
  const apiPort = parsePortNumber(env.PORT || "3002", "PORT");
  const vitePort = parsePortNumber(env.VITE_PORT || "4173", "VITE_PORT");
  const connectHost = apiHost === "0.0.0.0" || apiHost === "::" ? "127.0.0.1" : apiHost;
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || `http://${connectHost}:${apiPort}`;
  const appUrl = `http://localhost:${vitePort}`;
  const configuredAppUrl = env.APP_URL?.trim();
  const configuredUrl = configuredAppUrl ? new URL(configuredAppUrl) : null;
  const configuredLanHost = configuredUrl && isPrivateLanIpv4(configuredUrl.hostname)
    ? configuredUrl.hostname
    : "";
  const lanHost = configuredLanHost || localNetworkIpv4(interfaces);
  const publicAppUrl = `http://${lanHost || "localhost"}:${vitePort}`;
  return { apiHost, apiPort, vitePort, apiProxyTarget, appUrl, publicAppUrl };
}

function parsePortNumber(rawValue, label) {
  const port = Number(rawValue);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${label} must be an integer TCP port between 1 and 65535 (received "${rawValue}").`);
  }
  return port;
}

/**
 * Return the loopback/bind host addresses to probe for a listening server.
 */
export function hostsToProbeForPort(host) {
  if (!host || host === "localhost") return ["127.0.0.1", "::1"];
  if (host === "0.0.0.0" || host === "::") return ["0.0.0.0", "127.0.0.1", "::1"];
  return [host];
}

/**
 * Probe whether a single host:port can be bound exclusively.
 */
export async function canBindAddress(port, host) {
  return await new Promise((resolve) => {
    const tester = net.createServer();
    tester.unref();
    tester.once("error", (error) => {
      const code = error?.code;
      if (code === "EADDRNOTAVAIL" || code === "EAFNOSUPPORT" || code === "EINVAL") {
        resolve({ free: true });
        return;
      }
      resolve({ free: false, host, reason: code || error?.message || "UNKNOWN" });
    });
    tester.once("listening", () => {
      tester.close(() => resolve({ free: true }));
    });
    tester.listen({ port, host, exclusive: true });
  });
}

/**
 * Probe all target host bindings for a port and return the first conflict if busy.
 */
export async function checkPortAvailability(port, hosts) {
  for (const host of new Set(hosts)) {
    const result = await canBindAddress(port, host);
    if (!result.free) return result;
  }
  return { free: true };
}

function collectPosixDescendants(rootPid, runSync = spawnSync) {
  const ps = runSync("ps", ["-eo", "pid=,ppid="], {
    encoding: "utf8",
    timeout: 3000,
  });
  if (ps.error || ps.status !== 0 || !ps.stdout) return [];

  const childrenByParent = new Map();
  for (const rawLine of ps.stdout.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^(\d+)\s+(\d+)$/);
    if (!match) continue;
    const childPid = Number(match[1]);
    const parentPid = Number(match[2]);
    if (!Number.isInteger(childPid) || childPid <= 1) continue;
    let children = childrenByParent.get(parentPid);
    if (!children) {
      children = [];
      childrenByParent.set(parentPid, children);
    }
    children.push(childPid);
  }

  const descendants = [];
  const seen = new Set([rootPid]);
  const queue = [rootPid];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const childPid of childrenByParent.get(current) ?? []) {
      if (seen.has(childPid) || childPid === process.pid) continue;
      seen.add(childPid);
      descendants.push(childPid);
      queue.push(childPid);
    }
  }
  return descendants;
}

/**
 * Terminate a child process and all of its descendants cleanly across platforms.
 */
export function killProcessTree(
  target,
  platform = process.platform,
  { runSync = spawnSync, sendSignal = process.kill } = {},
) {
  const pid = typeof target === "number" ? target : target?.pid;
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  if (platform === "win32") {
    const result = runSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    if (!result.error && result.status === 0) return true;
  }

  const descendants = platform === "win32" ? [] : collectPosixDescendants(pid, runSync);
  let killed = false;
  try {
    if (typeof target === "object" && typeof target?.kill === "function") {
      killed = Boolean(target.kill("SIGTERM"));
    } else {
      sendSignal(pid, "SIGTERM");
      killed = true;
    }
  } catch {
    // Root may have already exited while descendants remain.
  }

  for (const childPid of descendants.reverse()) {
    try {
      sendSignal(childPid, "SIGTERM");
      killed = true;
    } catch {
      // Descendant already exited.
    }
  }
  return killed;
}

/**
 * Parse Windows `netstat -ano` TCP listener rows for the requested ports.
 */
export function parseNetstatListeners(output, targetPorts) {
  const portSet = new Set(targetPorts.map(Number));
  const seen = new Set();
  const listeners = [];
  for (const rawLine of String(output || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !/^TCP/i.test(line)) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 5) continue;
    const [, localEndpoint, , state, pidRaw] = parts;
    if (state.toUpperCase() !== "LISTENING") continue;
    const lastColon = localEndpoint.lastIndexOf(":");
    if (lastColon <= 0) continue;
    const address = localEndpoint.slice(0, lastColon).replace(/^\[|\]$/g, "");
    const port = Number(localEndpoint.slice(lastColon + 1));
    const pid = Number(pidRaw);
    if (!portSet.has(port) || !Number.isInteger(pid) || pid <= 0) continue;
    const key = `${pid}:${port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    listeners.push({ localAddress: address, port, pid });
  }
  return listeners;
}

/**
 * Parse `lsof -F pcn` output for TCP LISTEN sockets into listener rows.
 */
export function parseLsofListeners(output, targetPorts) {
  const portSet = new Set(targetPorts.map(Number));
  const seen = new Set();
  const listeners = [];
  let currentPid = null;
  let currentName = "";

  for (const rawLine of String(output || "").split(/\r?\n/)) {
    if (!rawLine) continue;
    const tag = rawLine[0];
    const value = rawLine.slice(1);
    if (tag === "p") {
      currentPid = Number(value);
      currentName = "";
    } else if (tag === "c") {
      currentName = value;
    } else if (tag === "n" && Number.isInteger(currentPid) && currentPid > 0) {
      const lastColon = value.lastIndexOf(":");
      if (lastColon <= 0) continue;
      const port = Number(value.slice(lastColon + 1));
      if (!portSet.has(port)) continue;
      const key = `${currentPid}:${port}`;
      if (seen.has(key)) continue;
      seen.add(key);
      listeners.push({
        localAddress: value.slice(0, lastColon).replace(/^\[|\]$/g, ""),
        port,
        pid: currentPid,
        name: currentName,
      });
    }
  }
  return listeners;
}

function normalizeForMatch(value) {
  return String(value || "").replace(/\\/g, "/").toLowerCase();
}

function normalizeProcessRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    pid: Number(raw.ProcessId ?? raw.pid),
    parentPid: Number(raw.ParentProcessId ?? raw.parentPid) || null,
    name: String(raw.Name ?? raw.name ?? ""),
    commandLine: String(raw.CommandLine ?? raw.commandLine ?? ""),
  };
}

function inspectWindowsSystemListeners(targetPorts) {
  const netstat = spawnSync("netstat", ["-ano", "-p", "TCP"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 4000,
  });
  const netstat6 = spawnSync("netstat", ["-ano", "-p", "TCPv6"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 4000,
  });
  const combined = `${netstat.stdout || ""}\n${netstat6.stdout || ""}`;
  const netstatListeners = parseNetstatListeners(combined, targetPorts);
  if (netstatListeners.length === 0 && !netstat.error && netstat.status === 0) {
    return { listeners: [], processes: [] };
  }

  const listenerPids = [...new Set(netstatListeners.map((item) => item.pid).filter((pid) => Number.isInteger(pid) && pid > 0))];
  const portList = targetPorts.map(Number).filter(Number.isInteger).join(",");
  const script = listenerPids.length > 0
    ? [
        `$procs = @()`,
        `$pending = @(${listenerPids.join(",")})`,
        `$seen = @{}`,
        `for ($depth = 0; $depth -lt 12 -and $pending.Count -gt 0; $depth++) {`,
        `  $filter = ($pending | ForEach-Object { "ProcessId=$_" }) -join ' OR '`,
        `  $batch = @(Get-CimInstance Win32_Process -Filter $filter -Property ProcessId,ParentProcessId,Name,CommandLine -ErrorAction SilentlyContinue)`,
        `  $next = @()`,
        `  foreach ($proc in $batch) {`,
        `    $idStr = [string]$proc.ProcessId`,
        `    if ($seen.ContainsKey($idStr)) { continue }`,
        `    $seen[$idStr] = $true`,
        `    $procs += [PSCustomObject]@{ ProcessId = $proc.ProcessId; ParentProcessId = $proc.ParentProcessId; Name = $proc.Name; CommandLine = $proc.CommandLine }`,
        `    if ($proc.ParentProcessId -gt 0 -and !$seen.ContainsKey([string]$proc.ParentProcessId)) { $next += [int]$proc.ParentProcessId }`,
        `  }`,
        `  $pending = @($next | Select-Object -Unique)`,
        `}`,
        `[PSCustomObject]@{ procs = @($procs) } | ConvertTo-Json -Depth 4 -Compress`,
      ].join("; ")
    : [
        `$ports = @(${portList})`,
        `$conns = Get-NetTCPConnection -LocalPort $ports -State Listen -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,OwningProcess`,
        `$allProcs = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CommandLine -ErrorAction SilentlyContinue`,
        `$procMap = @{}`,
        `foreach ($proc in $allProcs) { $procMap[[string]$proc.ProcessId] = $proc }`,
        `$procs = @()`,
        `$pending = @($conns | ForEach-Object { [int]$_.OwningProcess } | Select-Object -Unique)`,
        `$seen = @{}`,
        `for ($depth = 0; $depth -lt 12 -and $pending.Count -gt 0; $depth++) {`,
        `  $next = @()`,
        `  foreach ($processId in $pending) {`,
        `    if ($seen.ContainsKey([string]$processId)) { continue }`,
        `    $seen[[string]$processId] = $true`,
        `    $proc = $procMap[[string]$processId]`,
        `    if ($proc) {`,
        `      $procs += [PSCustomObject]@{ ProcessId = $proc.ProcessId; ParentProcessId = $proc.ParentProcessId; Name = $proc.Name; CommandLine = $proc.CommandLine }`,
        `      if ($proc.ParentProcessId -gt 0 -and !$seen.ContainsKey([string]$proc.ParentProcessId)) { $next += [int]$proc.ParentProcessId }`,
        `    }`,
        `  }`,
        `  $pending = @($next | Select-Object -Unique)`,
        `}`,
        `[PSCustomObject]@{ conns = @($conns); procs = @($procs) } | ConvertTo-Json -Depth 4 -Compress`,
      ].join("; ");

  const ps = spawnSync("powershell.exe", ["-NoProfile", "-Command", script], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 12000,
    maxBuffer: 1024 * 1024,
  });

  if (!ps.error && ps.status === 0 && ps.stdout.trim()) {
    try {
      const parsed = JSON.parse(ps.stdout.trim());
      let listeners = netstatListeners;
      if (listeners.length === 0) {
        const seen = new Set();
        listeners = [];
        for (const conn of Array.isArray(parsed.conns) ? parsed.conns : []) {
          if (!conn || typeof conn !== "object") continue;
          const pid = Number(conn.OwningProcess);
          const port = Number(conn.LocalPort);
          if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(port)) continue;
          const key = `${pid}:${port}`;
          if (seen.has(key)) continue;
          seen.add(key);
          listeners.push({ localAddress: String(conn.LocalAddress || ""), port, pid });
        }
      }
      const processes = (Array.isArray(parsed.procs) ? parsed.procs : [])
        .map(normalizeProcessRecord)
        .filter((p) => p && Number.isInteger(p.pid) && p.pid > 0);
      return { listeners, processes };
    } catch {
      // Fall through to netstat fallback below.
    }
  }

  return {
    listeners: netstatListeners,
    processes: [],
  };
}

function inspectPosixSystemListeners(targetPorts) {
  const listeners = [];
  for (const port of new Set(targetPorts.map(Number))) {
    const lsof = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-F", "pcn"], {
      encoding: "utf8",
      timeout: 3000,
    });
    if (!lsof.error && lsof.status === 0) {
      listeners.push(...parseLsofListeners(lsof.stdout, [port]));
    }
  }
  const ps = spawnSync("ps", ["-eo", "pid=,ppid=,args="], {
    encoding: "utf8",
    timeout: 3000,
  });
  const processes = [];
  if (!ps.error && ps.status === 0) {
    for (const rawLine of ps.stdout.split(/\r?\n/)) {
      const match = rawLine.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
      if (!match) continue;
      processes.push({
        pid: Number(match[1]),
        parentPid: Number(match[2]) || null,
        name: path.basename(match[3].split(/\s+/)[0] || ""),
        commandLine: match[3],
      });
    }
  }
  return { listeners, processes };
}

export function inspectSystemListeners(targetPorts, platform = process.platform) {
  return platform === "win32"
    ? inspectWindowsSystemListeners(targetPorts)
    : inspectPosixSystemListeners(targetPorts);
}

function resolveRepoRootPath(repoRoot) {
  if (typeof repoRoot === "string") {
    if (/^[A-Za-z]:[\\/]/.test(repoRoot)) return path.win32.normalize(repoRoot);
    if (repoRoot.startsWith("/")) return path.posix.normalize(repoRoot);
  }
  return path.resolve(repoRoot);
}

/**
 * Classify listeners holding conflicted ports into orphaned MetaMinds processes,
 * active MetaMinds instances, or unrelated external processes.
 */
export function analyzePortConflictOwners({ listeners, processes, repoRoot, apiPort }) {
  const processMap = new Map(processes.map((proc) => [proc.pid, proc]));
  const normalizedRepo = normalizeForMatch(resolveRepoRootPath(repoRoot));

  const walkAncestors = (startPid) => {
    const chain = [];
    const seen = new Set();
    let currentPid = startPid;
    for (let depth = 0; depth < 12 && currentPid && !seen.has(currentPid); depth += 1) {
      seen.add(currentPid);
      const proc = processMap.get(currentPid);
      if (!proc) break;
      chain.push(proc);
      currentPid = proc.parentPid;
    }
    return chain;
  };

  const matchesRepoPath = (commandLine) => {
    const normalized = normalizeForMatch(commandLine);
    return Boolean(normalizedRepo) && normalized.includes(normalizedRepo);
  };

  const isCoordinatorCommand = (commandLine) => {
    const normalized = normalizeForMatch(commandLine);
    return /(?:^|[\s"'/])scripts\/start-dev\.mjs(?=$|[\s"'])|(?:^|[\s"'/])dev\.mjs(?=$|[\s"'])/.test(normalized);
  };

  const isServerListener = (proc, port) => {
    const normalized = normalizeForMatch(proc?.commandLine);
    if (!normalized.includes("src/server.mjs")) return false;
    return (
      matchesRepoPath(normalized) ||
      (port === Number(apiPort) && normalized.includes("--disable-warning=experimentalwarning"))
    );
  };

  const isViteListener = (proc) => {
    const normalized = normalizeForMatch(proc?.commandLine);
    return normalized.includes("vite.js") && matchesRepoPath(normalized);
  };

  const evaluated = listeners.map((listener) => {
    const proc = processMap.get(listener.pid);
    const chain = walkAncestors(listener.pid);
    const coordinator = [...chain].reverse().find((entry) => isCoordinatorCommand(entry.commandLine)) || null;
    const belongsToRepo = isServerListener(proc, listener.port) || isViteListener(proc);
    const isOrphan = belongsToRepo && !coordinator;
    const watchParent = chain.find((entry) =>
      normalizeForMatch(entry.commandLine).includes("--watch") &&
      normalizeForMatch(entry.commandLine).includes("src/server.mjs")
    );
    return {
      ...listener,
      name: proc?.name || listener.name || "unknown process",
      commandLine: proc?.commandLine || "",
      belongsToRepo,
      isOrphan,
      coordinatorPid: coordinator?.pid || null,
      watchParentPid: watchParent?.pid || null,
    };
  });

  // Legacy orphan check: if one sibling listener proves repo ownership (e.g. Vite) and
  // the other matches MetaMinds' `--disable-warning=ExperimentalWarning src/server.mjs`,
  // both are part of this repo; keep external processes strictly separated.
  return {
    orphanedRepoListeners: evaluated.filter((item) => item.belongsToRepo && item.isOrphan),
    activeRepoListeners: evaluated.filter((item) => item.belongsToRepo && !item.isOrphan),
    externalListeners: evaluated.filter((item) => !item.belongsToRepo),
  };
}

async function waitForPortsToClear(portChecks, timeoutMs = 3500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let allFree = true;
    for (const check of portChecks) {
      const result = await checkPortAvailability(check.port, check.hosts);
      if (!result.free) {
        allFree = false;
        break;
      }
    }
    if (allFree) return true;
    await delay(100);
  }
  return false;
}

/**
 * Verify target dev ports are free before launching the watcher/Vite children.
 * Automatically stops stale orphaned MetaMinds listeners, supports `--replace`
 * for restarting an already-running MetaMinds instance, and prints actionable
 * diagnostics without leaving `node --watch` stuck in an EADDRINUSE loop.
 */
export async function prepareDevPorts({
  apiHost,
  apiPort,
  vitePort,
  publicAppUrl,
  repoRoot = process.cwd(),
  replaceExisting = false,
}) {
  const portChecks = [
    { port: Number(apiPort), hosts: hostsToProbeForPort(apiHost), label: "Backend API" },
    { port: Number(vitePort), hosts: ["127.0.0.1", "::1"], label: "Frontend Vite" },
  ];

  const busyChecks = [];
  for (const check of portChecks) {
    const availability = await checkPortAvailability(check.port, check.hosts);
    if (!availability.free) busyChecks.push({ ...check, ...availability });
  }
  if (busyChecks.length === 0) return { ok: true };

  const targetPorts = busyChecks.map((check) => check.port);
  const { listeners, processes } = inspectSystemListeners(targetPorts);
  const { orphanedRepoListeners, activeRepoListeners, externalListeners } = analyzePortConflictOwners({
    listeners,
    processes,
    repoRoot,
    apiPort,
  });

  if (externalListeners.length > 0 || listeners.length === 0) {
    console.error("\x1b[31mCannot start MetaMinds Portal because required port(s) are already in use:\x1b[0m");
    for (const busy of busyChecks) {
      const holders = listeners.filter((l) => l.port === busy.port);
      if (holders.length > 0) {
        for (const holder of holders) {
          const proc = processes.find((p) => p.pid === holder.pid);
          console.error(`  - ${busy.label} port ${busy.port}: PID ${holder.pid} (${proc?.name || holder.name || "process"})`);
        }
      } else {
        console.error(`  - ${busy.label} port ${busy.port} (${busy.host}): occupied (${busy.reason || "EADDRINUSE"})`);
      }
    }
    console.error("Free those ports or override PORT / VITE_PORT before running again.");
    return { ok: false, exitCode: 1 };
  }

  if (orphanedRepoListeners.length > 0 && activeRepoListeners.length === 0) {
    const targets = new Set();
    for (const orphan of orphanedRepoListeners) {
      if (orphan.watchParentPid) targets.add(orphan.watchParentPid);
      targets.add(orphan.pid);
    }
    for (const pid of targets) {
      killProcessTree(pid);
    }
    const cleared = await waitForPortsToClear(portChecks);
    if (cleared) {
      console.log(
        `\x1b[33mCleaned up stale MetaMinds Portal process(es): PID ${[...targets].join(", ")}\x1b[0m`
      );
      return { ok: true };
    }
    console.error("\x1b[31mStale MetaMinds Portal process(es) did not release the ports in time.\x1b[0m");
    return { ok: false, exitCode: 1 };
  }

  if (activeRepoListeners.length > 0 && replaceExisting) {
    const targets = new Set();
    for (const active of activeRepoListeners) {
      if (active.coordinatorPid) targets.add(active.coordinatorPid);
      if (active.watchParentPid) targets.add(active.watchParentPid);
      targets.add(active.pid);
    }
    for (const pid of targets) {
      killProcessTree(pid);
    }
    const cleared = await waitForPortsToClear(portChecks);
    if (cleared) {
      console.log(
        `\x1b[33mStopped previous MetaMinds Portal instance (PID ${[...targets].join(", ")}). Restarting...\x1b[0m`
      );
      return { ok: true };
    }
    console.error("\x1b[31mCould not stop the previous MetaMinds Portal instance in time.\x1b[0m");
    return { ok: false, exitCode: 1 };
  }

  const displayApiHost = apiHost === "0.0.0.0" || apiHost === "::" ? "127.0.0.1" : apiHost;
  const pids = [...new Set(activeRepoListeners.map((item) => item.pid))].join(", ");
  console.log("MetaMinds Portal is already running; no duplicate instance was started.");
  console.log(`  Website       : http://localhost:${vitePort}/`);
  console.log(`  Employee Login: http://localhost:${vitePort}/employee/`);
  if (publicAppUrl && publicAppUrl !== `http://localhost:${vitePort}`) {
    console.log(`  Mobile Link   : ${publicAppUrl}/employee/`);
  }
  console.log(`  Backend API : http://${displayApiHost}:${apiPort}`);
  console.log(`  Active PIDs : ${pids}`);
  console.log("");
  console.log("Use the existing session, or run \"npm run dev -- --replace\" to restart it.");
  return { ok: false, exitCode: 0 };
}
