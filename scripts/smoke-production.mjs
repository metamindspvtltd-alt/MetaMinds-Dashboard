import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

async function getFreePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

const port = await getFreePort();
const dataDir = await mkdtemp(join(tmpdir(), "metaminds-production-smoke-"));
const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.mjs"], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    NODE_ENV: "production",
    HOST: "127.0.0.1",
    PORT: String(port),
    APP_URL: "https://metamindspvtltd.in",
    DATA_DIR: dataDir,
    ADMIN_BOOTSTRAP_EMAIL: "",
    ADMIN_BOOTSTRAP_PASSWORD: "",
    RESEND_API_KEY: "",
    EMAILJS_SERVICE_ID: "",
    EMAILJS_TEMPLATE_ID: "",
    EMAILJS_PUBLIC_KEY: "",
    EMAILJS_PRIVATE_KEY: "",
    SMTP_HOST: "",
    SMTP_USER: "",
    SMTP_PASSWORD: "",
  },
  stdio: ["ignore", "ignore", "pipe"],
});

let serverErrors = "";
server.stderr.setEncoding("utf8");
server.stderr.on("data", (chunk) => { serverErrors += chunk; });

try {
  const baseUrl = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 80 && !ready; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Production server exited early:\n${serverErrors}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      ready = response.ok;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.equal(ready, true, `Production server did not start:\n${serverErrors}`);

  const healthResponse = await fetch(`${baseUrl}/api/health`);
  assert.match(healthResponse.headers.get("content-type") || "", /application\/json/);
  assert.equal(healthResponse.status, 200);
  assert.equal((await healthResponse.json()).ok, true);

  const homeResponse = await fetch(`${baseUrl}/`);
  assert.equal(homeResponse.status, 200);
  const homeHtml = await homeResponse.text();
  assert.match(homeHtml, /<title>Meta Minds \| Engineering Digital Experiences<\/title>/);
  assert.doesNotMatch(homeHtml, /\/src\/main\.tsx/);
  assert.doesNotMatch(homeHtml, /<script(?![^>]*\bsrc=)[^>]*>/i, "Marketing HTML must not embed inline scripts rejected by CSP.");

  const employeeResponse = await fetch(`${baseUrl}/employee/`);
  assert.equal(employeeResponse.status, 200);
  const employeeHtml = await employeeResponse.text();
  assert.match(employeeHtml, /<title>MetaMinds Pvt\. Ltd\. \| People portal<\/title>/);
  assert.doesNotMatch(employeeHtml, /<script(?![^>]*\bsrc=)[^>]*>/i, "Portal HTML must not embed inline scripts rejected by CSP.");
  assert.match(employeeResponse.headers.get("permissions-policy") || "", /camera=\(self\)/);
  assert.match(employeeResponse.headers.get("content-security-policy") || "", /https:\/\/www\.google\.com/);

  const adminResponse = await fetch(`${baseUrl}/admin/`);
  assert.equal(adminResponse.status, 200);
  assert.match(await adminResponse.text(), /<title>MetaMinds Pvt\. Ltd\. \| People portal<\/title>/);

  const spaRouteResponse = await fetch(`${baseUrl}/employee/applications`, { headers: { Accept: "text/html" } });
  assert.equal(spaRouteResponse.status, 200);
  assert.match(await spaRouteResponse.text(), /<title>MetaMinds Pvt\. Ltd\. \| People portal<\/title>/);

  const missingAssetResponse = await fetch(`${baseUrl}/assets/nonexistent-chunk.js`, { headers: { Accept: "text/javascript" } });
  assert.equal(missingAssetResponse.status, 404);

  const portalConfigResponse = await fetch(`${baseUrl}/MetaMinds/portal-config.js`);
  assert.equal(portalConfigResponse.status, 200);
  const portalConfig = await portalConfigResponse.text();
  assert.match(portalConfig, /employeePortalUrl:\s*"\/employee\/"/);
  assert.match(portalConfig, /adminPortalUrl:\s*"\/admin\/"/);

  console.log("Production route smoke test passed: marketing home, employee/admin portals, and JSON API health.");
} finally {
  if (server.exitCode === null) {
    await new Promise((resolve) => {
      server.once("exit", resolve);
      server.kill();
    });
  }
  await rm(dataDir, { recursive: true, force: true });
}
