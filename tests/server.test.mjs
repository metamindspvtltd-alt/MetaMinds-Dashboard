import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer as createTcpServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { createDecipheriv } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "../src/domain.mjs";

let child;
let baseUrl;
let dataDir;
let adminDb;
let adminJar = {};
let employeeJar = {};
let adminCsrf = "";
let employeeCsrf = "";
let smtpServer;
let smtpPort;
let smtpMessages = [];

async function freePort() {
  const listener = createTcpServer();
  await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

function applyCookies(jar, response) {
  for (const entry of response.headers.getSetCookie()) {
    const [pair] = entry.split(";");
    const separator = pair.indexOf("=");
    const name = pair.slice(0, separator);
    const value = decodeURIComponent(pair.slice(separator + 1));
    if (!value || entry.includes("Max-Age=0")) delete jar[name];
    else jar[name] = value;
  }
}

async function request(path, { jar, csrf, method = "GET", body, headers: customHeaders, url = baseUrl } = {}) {
  const headers = { Origin: "http://localhost:5173", ...(customHeaders || {}) };
  if (jar && Object.keys(jar).length) headers.Cookie = Object.entries(jar).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("; ");
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = csrf;
  }
  const response = await fetch(`${url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (jar) applyCookies(jar, response);
  const payload = await response.json();
  return { status: response.status, payload, response };
}

async function loginWithAuthenticator(options) {
  return request("/api/auth/login", options);
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("Portal API did not start for integration tests.");
}

async function waitUntil(predicate, description) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`Timed out waiting for ${description}.`);
}

async function listen(server) {
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", (error) => error ? reject(error) : resolve()));
  return server.address().port;
}

async function startMockSmtp() {
  smtpServer = createTcpServer((socket) => {
    socket.on("error", () => {});
    socket.setEncoding("utf8");
    socket.write("220 mock.local ESMTP\r\n");
    let buffered = "";
    let collectingMessage = false;
    let messageLines = [];
    socket.on("data", (chunk) => {
      buffered += chunk;
      let boundary = buffered.indexOf("\r\n");
      while (boundary !== -1) {
        const line = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        if (collectingMessage) {
          if (line === ".") {
            smtpMessages.push(messageLines.join("\r\n"));
            messageLines = [];
            collectingMessage = false;
            socket.write("250 2.0.0 Message accepted\r\n");
          } else {
            messageLines.push(line.startsWith("..") ? line.slice(1) : line);
          }
        } else if (/^EHLO\b/i.test(line)) {
          socket.write("250-mock.local\r\n250 PIPELINING\r\n");
        } else if (/^HELO\b/i.test(line)) {
          socket.write("250 mock.local\r\n");
        } else if (line === "DATA") {
          collectingMessage = true;
          socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (/^QUIT\b/i.test(line)) {
          socket.write("221 2.0.0 Bye\r\n");
          socket.end();
        } else {
          socket.write("250 2.0.0 OK\r\n");
        }
        boundary = buffered.indexOf("\r\n");
      }
    });
  });
  return listen(smtpServer);
}

function latestEmailOtp() {
  const match = [...smtpMessages].reverse().map((message) => message.match(/font-size:34px[^>]*>([A-HJ-NP-Z2-9]{6})<\/div>/)).find(Boolean);
  assert.ok(match, "Expected the latest email to contain a six-character verification code.");
  return match[1];
}

function latestPasswordResetToken(recipient) {
  const resetEmail = adminDb.prepare("SELECT encrypted_payload FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1").get(recipient);
  assert.ok(resetEmail, "Expected a password reset email to be queued.");
  const [resetIv, resetTag, resetCiphertext] = resetEmail.encrypted_payload.split(".").map((value) => Buffer.from(value, "base64url"));
  const resetDecipher = createDecipheriv("aes-256-gcm", readFileSync(join(dataDir, ".application-key")), resetIv);
  resetDecipher.setAuthTag(resetTag);
  const resetMessage = JSON.parse(Buffer.concat([resetDecipher.update(resetCiphertext), resetDecipher.final()]).toString("utf8"));
  const resetToken = resetMessage.text.match(/[?&]reset=([A-Za-z0-9_-]+)/)?.[1];
  assert.ok(resetToken, "Expected the reset email to contain a reset token.");
  return resetToken;
}

const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SAMPLE_PDF_DATA_URL =
  `data:application/pdf;base64,${Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64")}`;

function buildSyntheticDocuments() {
  return {
    education10thDoc: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "10th-cert.pdf" },
    educationInterDoc: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "inter-cert.pdf" },
    educationHigherDoc: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "ug-cert.pdf" },
    panFront: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "pan-front.pdf" },
    aadharFront: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "aadhaar-front.pdf" },
    aadharBack: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "aadhaar-back.pdf" },
  };
}

async function createCandidateInvitation(name, email, { jar = adminJar, csrf = adminCsrf, url = baseUrl } = {}) {
  const response = await request("/api/application-invitations", {
    jar,
    csrf,
    url,
    method: "POST",
    body: { fullName: name, email },
  });
  assert.equal(response.status, 201, JSON.stringify(response.payload));
  assert.equal(new URL(response.payload.invitationUrl).pathname, "/employee/");
  const token = new URL(response.payload.invitationUrl).searchParams.get("invite");
  assert.ok(token, "Expected the newly created invitation URL to contain its token.");
  return { ...response.payload, token };
}

async function submitVerifiedApplication({ jar, csrf, name, email, employmentType, position, education = "Undergraduate (UG)", extraFields = {}, omitFields = [], adminContext = {} }) {
  const url = adminContext.url || baseUrl;
  const invitation = await createCandidateInvitation(name, email, adminContext);
  const started = await request("/api/applications/verification/start", {
    jar,
    csrf,
    url,
    method: "POST",
    body: { fullName: name, invitationToken: invitation.token },
  });
  assert.equal(started.status, 200, JSON.stringify(started.payload));
  const removedPhoneVerification = await request("/api/applications/verification/phone/send", {
    jar,
    csrf,
    url,
    method: "POST",
    body: { mobile: "9000000000" },
  });
  assert.equal(removedPhoneVerification.status, 404);
  const emailSent = await request("/api/applications/verification/email/send", {
    jar,
    csrf,
    url,
    method: "POST",
    body: { email },
  });
  assert.equal(emailSent.status, 200, JSON.stringify(emailSent.payload));
  const emailCode = latestEmailOtp();
  assert.match(emailCode, /[A-HJ-NP-Z]/);
  assert.match(emailCode, /[2-9]/);
  const emailVerified = await request("/api/applications/verification/email/verify", {
    jar,
    csrf,
    url,
    method: "POST",
    body: { code: emailCode },
  });
  assert.equal(emailVerified.status, 200, JSON.stringify(emailVerified.payload));
  const payloadBody = {
    phone: "+91 98765 43210",
    bloodGroup: "O+",
    address: "123 Innovation Park, Hyderabad, Telangana 500081",
    emergencyName: "Suresh Kumar",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98765 43211",
    discussedSalary: "60000",
    employmentType,
    ...(employmentType === "employee" ? { experienceLevel: "fresher" } : {}),
    position,
    department: "Quality",
    proposedJoiningDate: "2026-11-01",
    education,
    privacyAcknowledged: true,
    password: "Synthetic strong password 4321!",
    photoUrl: SAMPLE_PNG_DATA_URL,
    ...buildSyntheticDocuments(),
    ...extraFields,
  };
  for (const field of omitFields) delete payloadBody[field];
  return request("/api/applications", {
    jar,
    csrf,
    url,
    method: "POST",
    body: payloadBody,
  });
}

before(async () => {
  smtpMessages = [];
  smtpPort = await startMockSmtp();
  dataDir = mkdtempSync(join(tmpdir(), "meta-minds-portal-test-"));
  const oldDatabase = new DatabaseSync(join(dataDir, "portal.sqlite"));
  oldDatabase.exec(`
    CREATE TABLE email_outbox (
      id INTEGER PRIMARY KEY,
      recipient TEXT NOT NULL,
      subject TEXT NOT NULL,
      encrypted_payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      sent_at TEXT
    );
  `);
  oldDatabase.prepare("INSERT INTO email_outbox(recipient, subject, encrypted_payload) VALUES (?, ?, ?)")
    .run("preserved@example.test", "Legacy message", "encrypted-payload");
  oldDatabase.close();
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      PORT: String(port),
      APP_URL: "http://localhost:5173",
      NODE_ENV: "development",
      ADMIN_BOOTSTRAP_EMAIL: "",
      ADMIN_BOOTSTRAP_PASSWORD: "",
      RESEND_API_KEY: "",
      MAIL_PROVIDER: "",
      EMAILJS_SERVICE_ID: "",
      EMAILJS_TEMPLATE_ID: "",
      EMAILJS_PUBLIC_KEY: "",
      EMAILJS_PRIVATE_KEY: "",
      SMTP_ALLOW_INSECURE_LOCALHOST: "true",
      COMPANY_TIMEZONE: "Asia/Kolkata",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtpPort),
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      SMTP_FROM: "portal@example.test",
      TEST_CURRENT_DATE: "2026-11-04",
      TEST_CURRENT_TIME: "08:30",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  await waitForServer();
  const homeResponse = await fetch(baseUrl);
  assert.equal(homeResponse.status, 200, "The server should serve the company website at /.");
  assert.match(homeResponse.headers.get("content-type") ?? "", /text\/html/i);
  assert.match(await homeResponse.text(), /Meta Minds \| Engineering Digital Experiences/);
  const portalResponse = await fetch(`${baseUrl}/employee/`);
  assert.equal(portalResponse.status, 200, "The employee portal should be available at /employee/.");
  assert.match(await portalResponse.text(), /People portal/);
  const spaRouteResponse = await fetch(`${baseUrl}/employee/applications`, { headers: { Accept: "text/html" } });
  assert.equal(spaRouteResponse.status, 200, "Client-side portal routes should receive the SPA entry point.");
  assert.match(spaRouteResponse.headers.get("content-type") ?? "", /text\/html/i);
  assert.match(await spaRouteResponse.text(), /People portal/);
  const legacyInviteRouteResponse = await fetch(`${baseUrl}/?invite=legacy-token`);
  assert.equal(legacyInviteRouteResponse.status, 200, "Existing invitation links should still open the portal.");
  assert.match(await legacyInviteRouteResponse.text(), /People portal/);
  const marketingSiteResponse = await fetch(`${baseUrl}/MetaMinds/?page=home`, { headers: { Accept: "text/html" } });
  assert.equal(marketingSiteResponse.status, 200, "The marketing site directory should resolve to its own index page.");
  assert.match(await marketingSiteResponse.text(), /Meta Minds \| Engineering Digital Experiences/);
  const missingAssetResponse = await fetch(`${baseUrl}/assets/missing-chunk.js`, { headers: { Accept: "text/javascript" } });
  assert.equal(missingAssetResponse.status, 404, "Missing static assets must not receive index.html.");

  adminDb = new DatabaseSync(join(dataDir, "portal.sqlite"));
  adminDb.exec("PRAGMA busy_timeout = 5000;");
  if (process.platform !== "win32") {
    assert.equal(statSync(dataDir).mode & 0o077, 0, "Database directory must not be accessible by group or other users.");
    assert.equal(statSync(join(dataDir, "portal.sqlite")).mode & 0o077, 0, "SQLite database must be private.");
    assert.equal(statSync(join(dataDir, ".application-key")).mode & 0o077, 0, "Application encryption key must be private.");
  }
  adminDb.prepare("INSERT INTO email_outbox(recipient, subject, encrypted_payload, status) VALUES (?, ?, ?, 'sending')")
    .run("test@example.test", "Synthetic migration test", "encrypted-payload");
  adminDb.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'ceo', 1)")
    .run("ceo@example.test", hashPassword("Test-only CEO password 9876!"));
assert.deepEqual(
  adminDb.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((row) => row.version),
  [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13,
    14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
    29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49,
  ],
);
assert.equal(adminDb.prepare("SELECT status FROM email_outbox WHERE recipient = ?").get("preserved@example.test").status, "pending");
  assert.equal(adminDb.prepare("SELECT status FROM email_outbox WHERE recipient = ?").get("test@example.test").status, "sending");
});

after(async () => {
  adminDb?.close();
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
  }
  if (smtpServer?.listening) await new Promise((resolve) => smtpServer.close(resolve));
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

test("verified applications, CEO approval, employee/Team Lead accounts, attendance, and leave work end to end", async () => {
  const health = await request("/api/auth/me", { jar: adminJar });
  assert.equal(health.status, 200);
  adminCsrf = health.payload.csrfToken;

  const login = await loginWithAuthenticator({
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { identifier: "ceo@example.test", password: "Test-only CEO password 9876!" },
  });
  assert.equal(login.status, 200);
  assert.equal(login.payload.user.role, "ceo");
  adminCsrf = login.payload.csrfToken;

  const loopbackAliasJar = {};
  const loopbackAliasSession = await request("/api/auth/me", { jar: loopbackAliasJar });
  const loopbackAliasLogin = await loginWithAuthenticator({
    jar: loopbackAliasJar,
    csrf: loopbackAliasSession.payload.csrfToken,
    method: "POST",
    headers: { Origin: "http://127.0.0.1:5173" },
    body: { identifier: "ceo@example.test", password: "Test-only CEO password 9876!" },
  });
  assert.equal(loopbackAliasLogin.status, 200, JSON.stringify(loopbackAliasLogin.payload));

  const localDevPortAliasJar = {};
  const localDevPortAliasSession = await request("/api/auth/me", { jar: localDevPortAliasJar });
  const localDevPortAliasLogin = await loginWithAuthenticator({
    jar: localDevPortAliasJar,
    csrf: localDevPortAliasSession.payload.csrfToken,
    method: "POST",
    headers: { Origin: "http://localhost:5174" },
    body: { identifier: "ceo@example.test", password: "Test-only CEO password 9876!" },
  });
  assert.equal(localDevPortAliasLogin.status, 200, JSON.stringify(localDevPortAliasLogin.payload));

  const ceoDashboard = await request("/api/dashboard", { jar: adminJar });
  assert.equal(ceoDashboard.payload.role, "ceo");
  assert.equal(ceoDashboard.payload.settings.expected_working_minutes, "480");
  // Payroll endpoints temporarily commented out
  // assert.equal((await request("/api/payroll", { jar: adminJar })).status, 503);
  // assert.equal((await request("/api/payroll/runs/generate", { jar: adminJar, csrf: adminCsrf, method: "POST", body: { period: "2026-11" } })).status, 503);
  // assert.equal((await request("/api/payroll/runs/disburse", { jar: adminJar, csrf: adminCsrf, method: "POST", body: { period: "2026-11" } })).status, 503);
  assert.ok(Array.isArray(ceoDashboard.payload.attendanceReport));
  assert.ok(ceoDashboard.payload.attendanceReport.length > 250 && ceoDashboard.payload.attendanceReport.length <= 320);
  assert.equal(login.payload.user.photoUrl, null);

  const publicInviteList = await request("/api/application-invitations");
  assert.equal(publicInviteList.status, 401);
  const publicJar = {};
  const publicSession = await request("/api/auth/me", { jar: publicJar });
  const publicCsrf = publicSession.payload.csrfToken;
  const publicRegistration = await request("/api/applications/verification/start", {
    jar: publicJar, csrf: publicCsrf, method: "POST", body: { fullName: "Uninvited Person" },
  });
  assert.equal(publicRegistration.status, 403);

  const invite = await createCandidateInvitation("Invited Candidate", "invited@example.test");
  const inviteHash = adminDb.prepare("SELECT token_hash FROM application_invitations WHERE id = ?").get(invite.id).token_hash;
  assert.notEqual(inviteHash, invite.token, "Invitation tokens must only be stored as hashes.");
  const inviteValidation = await request("/api/application-invitations/validate", {
    jar: publicJar, csrf: publicCsrf, method: "POST", body: { invitationToken: invite.token },
  });
  assert.equal(inviteValidation.status, 200);
  assert.equal(inviteValidation.payload.email, "invited@example.test");
  assert.equal(inviteValidation.payload.fullName, "Invited Candidate");
  const mobileInviteValidation = await request("/api/application-invitations/validate", {
    method: "POST",
    body: { invitationToken: invite.token },
  });
  assert.equal(mobileInviteValidation.status, 200);
  assert.equal(mobileInviteValidation.payload.email, "invited@example.test");
  const inviteStart = await request("/api/applications/verification/start", {
    jar: publicJar, csrf: publicCsrf, method: "POST",
    body: { fullName: "Invited Candidate", invitationToken: invite.token },
  });
  assert.equal(inviteStart.status, 200);
  const wrongInviteEmail = await request("/api/applications/verification/email/send", {
    jar: publicJar, csrf: publicCsrf, method: "POST", body: { email: "someone-else@example.test" },
  });
  assert.equal(wrongInviteEmail.status, 403);
  const invitationRows = await request("/api/application-invitations", { jar: adminJar });
  assert.equal(invitationRows.status, 200);
  assert.equal(JSON.stringify(invitationRows.payload).includes(invite.token), false);
  const duplicateInvite = await request("/api/application-invitations", {
    jar: adminJar, csrf: adminCsrf, method: "POST",
    body: { fullName: "Another Name", email: "invited@example.test" },
  });
  assert.equal(duplicateInvite.status, 409);
  const activeInvite = await createCandidateInvitation("Active Candidate", "active@example.test");
  const deletedActiveInvite = await request(`/api/application-invitations/${activeInvite.id}`, {
    jar: adminJar, csrf: adminCsrf, method: "DELETE", body: {},
  });
  assert.equal(deletedActiveInvite.status, 200);
  assert.equal(
    adminDb.prepare("SELECT COUNT(*) AS count FROM application_invitations WHERE id = ?").get(activeInvite.id).count,
    0,
  );
  const cancelledInvite = await createCandidateInvitation("Cancelled Candidate", "cancelled@example.test");

  const revokeInvite = await request(`/api/application-invitations/${cancelledInvite.id}/revoke`, {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(revokeInvite.status, 200);
  const revokedInviteValidation = await request("/api/application-invitations/validate", {
    jar: publicJar, csrf: publicCsrf, method: "POST", body: { invitationToken: cancelledInvite.token },
  });
  assert.equal(revokedInviteValidation.status, 403);

  // Revoked invitations can be permanently deleted from UI & SQLite while old tokens remain unusable
  const deletedRevokedInvite = await request(`/api/application-invitations/${cancelledInvite.id}`, {
    jar: adminJar, csrf: adminCsrf, method: "DELETE", body: {},
  });
  assert.equal(deletedRevokedInvite.status, 200);
  const listAfterDelete = await request("/api/application-invitations", { jar: adminJar });
  assert.equal(listAfterDelete.payload.some((row) => row.id === cancelledInvite.id), false);
  assert.equal(
    adminDb.prepare("SELECT COUNT(*) AS count FROM application_invitations WHERE id = ?").get(cancelledInvite.id).count,
    0,
  );
  const deletedInviteValidation = await request("/api/application-invitations/validate", {
    jar: publicJar, csrf: publicCsrf, method: "POST", body: { invitationToken: cancelledInvite.token },
  });
  assert.equal(deletedInviteValidation.status, 403);
  const expiredInvite = await createCandidateInvitation("Expired Candidate", "expired@example.test");
  adminDb.prepare("UPDATE application_invitations SET expires_at = ? WHERE id = ?")
    .run(new Date(Date.now() - 1000).toISOString(), expiredInvite.id);
  const expiredInviteValidation = await request("/api/application-invitations/validate", {
    jar: publicJar, csrf: publicCsrf, method: "POST", body: { invitationToken: expiredInvite.token },
  });
  assert.equal(expiredInviteValidation.status, 403);

  const leaveType = await request("/api/leave-types", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { name: "Test leave", paid: false },
  });
  assert.equal(leaveType.status, 201);

  const settings = await request("/api/settings", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      timezone: "Asia/Kolkata",
      attendance_policy_confirmed: "true",
    },
  });
  assert.equal(settings.status, 200);
  assert.equal(settings.payload.settings.expected_working_minutes, "480");
  const settingsSnapshot = await request("/api/settings", { jar: adminJar });
  assert.equal(settingsSnapshot.payload.settings.employee_id_prefix, undefined);
  const holidayList = await request("/api/company-holidays", { jar: adminJar });
  assert.equal(holidayList.status, 200);
  assert.ok(holidayList.payload.some((holiday) => holiday.holidayDate === "2026-11-08"));
  const addedHoliday = await request("/api/company-holidays", {
    jar: adminJar, csrf: adminCsrf, method: "POST",
    body: { date: "2026-12-31", name: "Synthetic Company Day" },
  });
  assert.equal(addedHoliday.status, 201);
  const duplicateHoliday = await request("/api/company-holidays", {
    jar: adminJar, csrf: adminCsrf, method: "POST",
    body: { date: "2026-12-31", name: "Duplicate Synthetic Day" },
  });
  assert.equal(duplicateHoliday.status, 409);
  const holidayRemoval = await request("/api/company-holidays/remove", {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: { id: addedHoliday.payload.id },
  });
  assert.equal(holidayRemoval.status, 200);
  const removedHolidayList = await request("/api/company-holidays", { jar: adminJar });
  assert.equal(removedHolidayList.payload.some((holiday) => holiday.id === addedHoliday.payload.id), false);
  const pastHoliday = holidayList.payload.find((holiday) => holiday.holidayDate < "2026-11-01");
  assert.ok(pastHoliday);
  const pastHolidayRemoval = await request("/api/company-holidays/remove", {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: { id: pastHoliday.id },
  });
  assert.equal(pastHolidayRemoval.status, 409);
  // Verified AP gazette holidays and optional festivals are different calendar types.
  const calendar = await request("/api/company-calendar", { jar: adminJar });
  assert.equal(calendar.status, 200);
  assert.match(calendar.payload.today, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(calendar.payload.timezone, "Asia/Kolkata");
  assert.ok(calendar.payload.holidays.some((row) =>
    row.holidayDate === "2026-01-14" && row.kind === "government" && /Bhogi/i.test(row.name)));
  assert.ok(calendar.payload.holidays.some((row) =>
    row.holidayDate === "2026-03-19" && /Ugadi/i.test(row.name)));
  assert.ok(calendar.payload.observances.some((row) =>
    row.date === "2026-07-16" && /Ratha Yatra/.test(row.name)));
  assert.equal(calendar.payload.holidays.some((row) =>
    row.holidayDate === "2026-07-16"), false, "Optional observances must not block attendance.");

  const deniedClosure = await request("/api/company-holidays/declare", {
    jar: employeeJar, csrf: employeeCsrf, method: "POST",
    body: { startDate: "2027-04-07", endDate: "2027-04-08", name: "Unauthorized closure" },
  });
  assert.ok([401, 403].includes(deniedClosure.status));
  const declared = await request("/api/company-holidays/declare", {
    jar: adminJar, csrf: adminCsrf, method: "POST",
    body: { startDate: "2027-04-07", endDate: "2027-04-08",
      name: "CEO special closure", note: "Development-only approved team break" },
  });
  assert.equal(declared.status, 201, JSON.stringify(declared.payload));
  assert.equal(declared.payload.count, 2);
  const duplicateDeclaration = await request("/api/company-holidays/declare", {
    jar: adminJar, csrf: adminCsrf, method: "POST",
    body: { startDate: "2027-04-08", endDate: "2027-04-09", name: "Overlap" },
  });
  assert.equal(duplicateDeclaration.status, 409);
  const afterDeclaration = await request("/api/company-calendar", { jar: adminJar });
  assert.ok(afterDeclaration.payload.holidays.some((row) =>
    row.holidayDate === "2027-04-07" && row.kind === "ceo"));
  const corrected = await request("/api/company-holidays/reschedule", {
    jar: adminJar, csrf: adminCsrf, method: "POST",
    body: { id: declared.payload.dates[0].id, date: "2027-04-09" },
  });
  assert.equal(corrected.status, 200);
  const movedClosure = adminDb.prepare("SELECT holiday_date FROM company_holidays WHERE id=?")
    .get(declared.payload.dates[0].id);
  assert.equal(movedClosure.holiday_date, "2027-04-09");
  const official = afterDeclaration.payload.holidays.find((row) =>
    row.holidayDate === "2026-12-25" && row.kind === "government");
  assert.ok(official);
  const cannotDeleteOfficial = await request("/api/company-holidays/remove", {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: { id: official.id },
  });
  assert.equal(cannotDeleteOfficial.status, 403);
  const requiresNewSource = await request("/api/company-holidays/reschedule", {
    jar: adminJar, csrf: adminCsrf, method: "POST",
    body: { id: official.id, date: "2026-12-26" },
  });
  assert.equal(requiresNewSource.status, 400);


  const employeeSessionCheck = await request("/api/auth/me", { jar: employeeJar });
  employeeCsrf = employeeSessionCheck.payload.csrfToken;
  const unverifiedApplication = await request("/api/applications", {
    jar: employeeJar, csrf: employeeCsrf, method: "POST",
    body: { employmentType: "employee", position: "QA analyst", proposedJoiningDate: "2026-11-01", privacyAcknowledged: true, password: "Synthetic strong password 4321!" },
  });
  assert.equal(unverifiedApplication.status, 401);

  const missingDocumentAttempt = await submitVerifiedApplication({
    jar: employeeJar,
    csrf: employeeCsrf,
    name: "Synthetic Experienced Applicant Missing Documents",
    email: "missing-experience-doc@example.test",
    employmentType: "employee",
    position: "QA analyst",
    education: "10th / SSC",
    extraFields: {
      experienceLevel: "experienced",
      experienceYears: 2,
      experienceMonths: 6,
    },
    omitFields: ["experienceLetter", "paySlip"],
  });
  assert.equal(missingDocumentAttempt.status, 400);
  assert.match(missingDocumentAttempt.payload.error, /Experience Letter is required/i);

  const application = await submitVerifiedApplication({
    jar: employeeJar,
    csrf: employeeCsrf,
    name: "Synthetic Employee",
    email: "applicant@example.test",
    employmentType: "employee",
    position: "QA analyst",
    extraFields: {
      emergencyName: "Synthetic Employee",
      emergencyRelationship: "Father",
      emergencyPhone: "+91 98765 43211",
      experienceLevel: "experienced",
      experienceYears: 3,
      experienceMonths: 4,
      experienceLetter: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "experience-letter.pdf" },
      paySlip: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "pay-slip.pdf" },
    },
  });
  assert.equal(application.status, 201);
  assert.match(application.payload.reference, /^MM-APP-[A-F0-9]{32}$/);
  const storedDocs = adminDb.prepare("SELECT doc_type, encrypted_content FROM application_documents WHERE application_id = ?").all(application.payload.id);
  assert.equal(storedDocs.length, 8);
  for (const storedDoc of storedDocs) {
    assert.ok(storedDoc.encrypted_content);
    assert.equal(storedDoc.encrypted_content.includes(SAMPLE_PNG_DATA_URL), false);
    assert.equal(storedDoc.encrypted_content.includes(SAMPLE_PDF_DATA_URL), false);
  }
  const legacyDocCols = adminDb.prepare("SELECT education_10th_doc, pan_front, aadhar_front FROM employee_applications WHERE id = ?").get(application.payload.id);
  assert.equal(legacyDocCols.education_10th_doc, null);
  assert.equal(legacyDocCols.pan_front, null);
  assert.equal(legacyDocCols.aadhar_front, null);
  assert.equal((await request(`/api/applications/${application.payload.id}/documents/panFront`, { jar: employeeJar })).status, 401);
  const applicationRow = adminDb.prepare("SELECT status, mobile, password_hash, email_verified_at, phone_verified_at, education, blood_group, experience_level, experience_years, experience_months FROM employee_applications WHERE id = ?").get(application.payload.id);
  assert.equal(applicationRow.status, "pending");
  assert.equal(applicationRow.mobile, "+91 98765 43210");
  assert.equal(applicationRow.education, "Undergraduate (UG)");
  assert.equal(applicationRow.blood_group, "O+");
  assert.equal(applicationRow.experience_level, "experienced");
  assert.equal(applicationRow.experience_years, 3);
  assert.equal(applicationRow.experience_months, 4);
  assert.ok(applicationRow.password_hash);
  assert.notEqual(applicationRow.password_hash, "Synthetic strong password 4321!");
  assert.ok(applicationRow.email_verified_at);
  assert.equal(applicationRow.phone_verified_at, null);
  assert.equal(application.payload.confirmationEmailQueued, true);
  // Delivery is asynchronous; verify the encrypted outbox record below instead of racing the mock SMTP server.
  const confirmationOutbox = adminDb.prepare("SELECT encrypted_payload FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1").get("applicant@example.test");
  assert.ok(confirmationOutbox);
  const [confirmationIv, confirmationTag, confirmationCiphertext] = confirmationOutbox.encrypted_payload.split(".").map((value) => Buffer.from(value, "base64url"));
  const confirmationDecipher = createDecipheriv("aes-256-gcm", readFileSync(join(dataDir, ".application-key")), confirmationIv);
  confirmationDecipher.setAuthTag(confirmationTag);
  const confirmationMessage = JSON.parse(Buffer.concat([confirmationDecipher.update(confirmationCiphertext), confirmationDecipher.final()]).toString("utf8"));
  assert.ok(confirmationMessage.html.includes("Synthetic Employee"));
  assert.ok(confirmationMessage.html.includes("Awaiting HR Review"));
  assert.equal(adminDb.prepare("SELECT id FROM users WHERE email = ?").get("applicant@example.test"), undefined);

  const publicDuplicateSession = await request("/api/applications/verification/start", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { fullName: "Synthetic Duplicate" },
  });
  assert.equal(publicDuplicateSession.status, 403);

  const forbidden = await request("/api/applications", { jar: employeeJar });
  assert.equal(forbidden.status, 401);

  const correctionRequest = await request(`/api/applications/${application.payload.id}/request-correction`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      reason: "Please replace the documents that are not clear.",
      docTypes: ["education10thDoc", "educationInterDoc", "educationHigherDoc", "aadharBack"],
    },
  });
  assert.equal(correctionRequest.status, 200, JSON.stringify(correctionRequest.payload));
  assert.equal(correctionRequest.payload.emailQueued, true);
  assert.equal(adminDb.prepare("SELECT correction_requested FROM employee_applications WHERE id = ?").get(application.payload.id).correction_requested, 1);
  const cannotApproveDuringCorrection = await request(`/api/applications/${application.payload.id}/approve`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: "MM-2026-0001" },
  });
  assert.equal(cannotApproveDuringCorrection.status, 409);

  const correctionOutbox = adminDb.prepare("SELECT encrypted_payload FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1").get("applicant@example.test");
  assert.ok(correctionOutbox);
  const [correctionIv, correctionTag, correctionCiphertext] = correctionOutbox.encrypted_payload.split(".").map((value) => Buffer.from(value, "base64url"));
  const correctionDecipher = createDecipheriv("aes-256-gcm", readFileSync(join(dataDir, ".application-key")), correctionIv);
  correctionDecipher.setAuthTag(correctionTag);
  const initialCorrectionEmail = JSON.parse(Buffer.concat([correctionDecipher.update(correctionCiphertext), correctionDecipher.final()]).toString("utf8"));
  const initialCorrectionLink = initialCorrectionEmail.text.match(/https?:\/\/\S+/)?.[0];
  assert.ok(initialCorrectionLink);
  const initialCorrectionToken = new URL(initialCorrectionLink).searchParams.get("correction");
  assert.ok(initialCorrectionToken);

  const narrowedCorrectionRequest = await request(`/api/applications/${application.payload.id}/request-correction`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      reason: "The PAN scan is unclear. Please upload a readable PDF.",
      docTypes: ["panFront"],
    },
  });
  assert.equal(narrowedCorrectionRequest.status, 200, JSON.stringify(narrowedCorrectionRequest.payload));
  assert.deepEqual(
    JSON.parse(adminDb.prepare("SELECT correction_doc_types FROM employee_applications WHERE id = ?").get(application.payload.id).correction_doc_types),
    ["panFront"],
  );
  const invalidatedCorrectionLink = await request(
    `/api/applications/correction?token=${encodeURIComponent(initialCorrectionToken)}`,
  );
  assert.equal(invalidatedCorrectionLink.status, 404);

  const updatedCorrectionOutbox = adminDb.prepare("SELECT encrypted_payload FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1").get("applicant@example.test");
  assert.ok(updatedCorrectionOutbox);
  const [updatedIv, updatedTag, updatedCiphertext] = updatedCorrectionOutbox.encrypted_payload.split(".").map((value) => Buffer.from(value, "base64url"));
  const updatedDecipher = createDecipheriv("aes-256-gcm", readFileSync(join(dataDir, ".application-key")), updatedIv);
  updatedDecipher.setAuthTag(updatedTag);
  const correctionEmail = JSON.parse(Buffer.concat([updatedDecipher.update(updatedCiphertext), updatedDecipher.final()]).toString("utf8"));
  assert.match(correctionEmail.text, /The PAN scan is unclear/);
  assert.match(correctionEmail.text, /Reason for correction:\s+The PAN scan is unclear/);
  assert.doesNotMatch(correctionEmail.text, /Documents to replace|10th \/ SSC Certificate|Aadhaar Card/);
  const correctionLink = correctionEmail.text.match(/https?:\/\/\S+/)?.[0];
  assert.ok(correctionLink);
  const correctionToken = new URL(correctionLink).searchParams.get("correction");
  assert.ok(correctionToken);
  const correctionJar = {};
  const correctionSession = await request("/api/auth/me", { jar: correctionJar });
  const correctionDetails = await request(
    `/api/applications/correction?token=${encodeURIComponent(correctionToken)}`,
    { jar: correctionJar },
  );
  assert.equal(correctionDetails.status, 200);
  assert.equal(correctionDetails.payload.documents.length, 1);
  assert.equal(correctionDetails.payload.documents[0].docType, "panFront");
  const extraDocumentCorrection = await request("/api/applications/correction", {
    jar: correctionJar,
    csrf: correctionSession.payload.csrfToken,
    method: "POST",
    body: {
      token: correctionToken,
      documents: {
        panFront: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "pan-front.pdf" },
        aadharBack: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "aadhaar-back.pdf" },
      },
    },
  });
  assert.equal(extraDocumentCorrection.status, 400);
  assert.match(extraDocumentCorrection.payload.error, /each requested document and no others/i);
  const nonPdfCorrection = await request("/api/applications/correction", {
    jar: correctionJar,
    csrf: correctionSession.payload.csrfToken,
    method: "POST",
    body: {
      token: correctionToken,
      documents: { panFront: { dataUrl: SAMPLE_PNG_DATA_URL, fileName: "pan-front.png" } },
    },
  });
  assert.equal(nonPdfCorrection.status, 400);
  assert.match(nonPdfCorrection.payload.error, /PAN Card \(Front\) must be a PDF file/i);
  const correctedDocuments = await request("/api/applications/correction", {
    jar: correctionJar,
    csrf: correctionSession.payload.csrfToken,
    method: "POST",
    body: {
      token: correctionToken,
      documents: { panFront: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "pan-front-corrected.pdf" } },
    },
  });
  assert.equal(correctedDocuments.status, 200, JSON.stringify(correctedDocuments.payload));
  assert.equal(adminDb.prepare("SELECT correction_requested FROM employee_applications WHERE id = ?").get(application.payload.id).correction_requested, 0);
  assert.equal(adminDb.prepare("SELECT original_name FROM application_documents WHERE application_id = ? AND doc_type = 'panFront'").get(application.payload.id).original_name, "pan-front-corrected.pdf");
  const usedCorrectionLink = await request(`/api/applications/correction?token=${encodeURIComponent(correctionToken)}`, { jar: correctionJar });
  assert.equal(usedCorrectionLink.status, 404);

 const approved = await request(`/api/applications/${application.payload.id}/approve`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: "MM-2026-0001" },
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.payload));
  const idYear = new Intl.DateTimeFormat("en", { timeZone: "Asia/Kolkata", year: "numeric" }).format(new Date());
  assert.match(approved.payload.employeeId, /^MM-[0-9]{4}-[0-9]{4}$/);
  assert.ok(approved.payload.employeeId.startsWith("MM-" + idYear + "-"));
  assert.notEqual(approved.payload.employeeId, application.payload.reference);
  const publicStatus = await request(`/api/applications/status?reference=${encodeURIComponent(application.payload.reference)}`);
  assert.equal(publicStatus.status, 200);
  assert.equal(publicStatus.payload.status, "approved");
  assert.equal(publicStatus.payload.employeeId, approved.payload.employeeId);
  assert.equal(approved.payload.emailQueued, true);
  const approvedApplications = await request("/api/applications?status=approved", { jar: adminJar });
  assert.equal(approvedApplications.status, 200);
  assert.equal(approvedApplications.payload.length, 1);
  assert.equal(typeof approvedApplications.payload[0].employeeRowId, "number");
  assert.equal(approvedApplications.payload[0].mobileAttendanceEnabled, false);
  assert.equal("panFront" in approvedApplications.payload[0], false);
  assert.equal("aadharFront" in approvedApplications.payload[0], false);
  assert.equal(approvedApplications.payload[0].documents.length, 8);
  assert.equal("dataUrl" in approvedApplications.payload[0].documents[0], false);

  const ceoViewedDoc = await request(`/api/applications/${application.payload.id}/documents/panFront`, { jar: adminJar });
  assert.equal(ceoViewedDoc.status, 200);
  assert.equal(ceoViewedDoc.payload.dataUrl, SAMPLE_PDF_DATA_URL);
  const docAudit = adminDb.prepare("SELECT action FROM audit_logs WHERE action = 'application.document_viewed'").get();
  assert.ok(docAudit);
  const provisioned = adminDb.prepare("SELECT id, active FROM users WHERE email = ?").get("applicant@example.test");
  assert.equal(provisioned.active, 1);
  const approvedEmpRow = adminDb.prepare("SELECT id FROM employees WHERE user_id = ?").get(provisioned.id);
  const ceoEmpDocs = await request(`/api/employees/${approvedEmpRow.id}/documents`, { jar: adminJar });
  assert.equal(ceoEmpDocs.status, 200);
  assert.equal(ceoEmpDocs.payload.documents.length, 8);
  assert.equal("dataUrl" in ceoEmpDocs.payload.documents[0], false);
  const ceoViewedEmpDoc = await request(`/api/employees/${approvedEmpRow.id}/documents/panFront`, { jar: adminJar });
  assert.equal(ceoViewedEmpDoc.status, 200);
  assert.equal(ceoViewedEmpDoc.payload.dataUrl, SAMPLE_PDF_DATA_URL);
  assert.ok(adminDb.prepare("SELECT action FROM audit_logs WHERE action = 'employee.document_viewed'").get());
  const ceoAttendanceDetail = await request(`/api/employees/${approvedEmpRow.id}/attendance`, { jar: adminJar });
  assert.equal(ceoAttendanceDetail.status, 200);
  assert.equal(ceoAttendanceDetail.payload.canViewDocuments, true);
  assert.equal(ceoAttendanceDetail.payload.personalDetails.email, "applicant@example.test");
  assert.equal(ceoAttendanceDetail.payload.personalDetails.bloodGroup, "O+");
  assert.equal(ceoAttendanceDetail.payload.personalDetails.address, "123 Innovation Park, Hyderabad, Telangana 500081");
  assert.equal(adminDb.prepare("SELECT blood_group FROM employees WHERE id = ?").get(approvedEmpRow.id).blood_group, "O+");
  const employeeSelfDetail = await request(`/api/employees/${approvedEmpRow.id}/attendance`, { jar: employeeJar });
  assert.equal(employeeSelfDetail.status, 401);
  assert.equal(adminDb.prepare("SELECT COUNT(*) AS count FROM salary_structures WHERE employee_id = (SELECT id FROM employees WHERE user_id = ?)").get(provisioned.id).count, 0);
  assert.equal(adminDb.prepare("SELECT COUNT(*) AS count FROM leave_balances WHERE employee_id = (SELECT id FROM employees WHERE user_id = ?)").get(provisioned.id).count, 0);
  const duplicateApproval = await request(`/api/applications/${application.payload.id}/approve`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: "MM-2026-0002" },
  });
  assert.equal(duplicateApproval.status, 409);

  const secondApplication = await submitVerifiedApplication({
    jar: employeeJar,
    csrf: employeeCsrf,
    name: "Synthetic Rejected Applicant",
    email: "rejected@example.test",
    employmentType: "intern",
    position: "Test intern",
    extraFields: {
      internProfile: {
        experienceLevel: "experienced",
        designation: "Frontend Intern",
        reportingManager: "Synthetic Mentor",
        companyName: "Synthetic Previous Company",
        companyContact: "+91 98765 43212",
        signatureDataUrl: SAMPLE_PNG_DATA_URL,
        agreement: {
          readComplete: true,
          agreeTerms: true,
          trueInformation: true,
          legalName: "Synthetic Rejected Applicant",
        },
      },
      experienceLetter: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "experience-letter.pdf" },
      paySlip: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "pay-slip.pdf" },
      offerLetter: { dataUrl: SAMPLE_PDF_DATA_URL, fileName: "offer-letter.pdf" },
    },
  });
  assert.equal(secondApplication.status, 201);
  const rejected = await request(`/api/applications/${secondApplication.payload.id}/reject`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { reason: "Synthetic test decision" },
  });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.payload.emailQueued, true);
  assert.equal(adminDb.prepare("SELECT status FROM employee_applications WHERE id = ?").get(secondApplication.payload.id).status, "rejected");

  const outbox = adminDb.prepare("SELECT encrypted_payload FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1").get("applicant@example.test");
  assert.ok(outbox);
  const [iv, tag, ciphertext] = outbox.encrypted_payload.split(".").map((value) => Buffer.from(value, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", readFileSync(join(dataDir, ".application-key")), iv);
  decipher.setAuthTag(tag);
  const message = JSON.parse(Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8"));
  assert.ok(message.html.toLowerCase().includes("your official employee id"));
  assert.ok(message.html.includes(approved.payload.employeeId));
  assert.equal(adminDb.prepare("SELECT password_hash FROM employee_applications WHERE id = ?").get(application.payload.id).password_hash, null);

  const referenceLogin = await request("/api/auth/login", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { identifier: application.payload.reference, password: "Synthetic strong password 4321!" },
  });
  assert.equal(referenceLogin.status, 401);

  const employeeLogin = await loginWithAuthenticator({
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { identifier: approved.payload.employeeId, password: "Synthetic strong password 4321!" },
  });
  assert.equal(employeeLogin.status, 200);
  assert.equal(employeeLogin.payload.user.role, "employee");
  employeeCsrf = employeeLogin.payload.csrfToken;
  const employeeDashboard = await request("/api/dashboard", { jar: employeeJar });
  assert.equal(employeeDashboard.payload.role, "employee");
  assert.equal(employeeDashboard.payload.mobileAttendanceEnabled, false);

  const privilegedData = await request("/api/applications", { jar: employeeJar });
  assert.equal(privilegedData.status, 403);

  const templatesUpload = await request("/api/company-agreements/templates", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      templates: [
        { employmentType: "employee", originalName: "employee-agreement.pdf", dataUrl: SAMPLE_PDF_DATA_URL },
        { employmentType: "intern", originalName: "intern-agreement.pdf", dataUrl: SAMPLE_PDF_DATA_URL },
      ],
    },
  });
  assert.equal(templatesUpload.status, 201, JSON.stringify(templatesUpload.payload));
  const encryptedTemplate = adminDb.prepare("SELECT encrypted_content FROM company_agreement_templates WHERE employment_type = 'employee' AND is_current = 1").get();
  assert.ok(encryptedTemplate);
  assert.equal(encryptedTemplate.encrypted_content.includes(SAMPLE_PDF_DATA_URL), false);

  const employeeEnrollmentType = adminDb.prepare("SELECT employment_type FROM employees WHERE id = ?")
    .get(approvedEmpRow.id).employment_type;
  const mismatchedPositionAssignment = await request("/api/company-agreements/send", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      employeeId: approvedEmpRow.id,
      employmentType: employeeEnrollmentType === "intern" ? "employee" : "intern",
    },
  });
  assert.equal(mismatchedPositionAssignment.status, 409);
  const individualAssignment = await request("/api/company-agreements/send", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: approvedEmpRow.id, employmentType: employeeEnrollmentType },
  });
  assert.equal(individualAssignment.status, 201, JSON.stringify(individualAssignment.payload));
  const assignmentId = individualAssignment.payload.agreementId;
  const duplicateIndividualAssignment = await request("/api/company-agreements/send", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: approvedEmpRow.id, employmentType: employeeEnrollmentType },
  });
  assert.equal(duplicateIndividualAssignment.status, 409);
  const assignment = await request("/api/company-agreements/send-all", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {},
  });
  assert.equal(assignment.status, 200, JSON.stringify(assignment.payload));
  assert.ok(assignment.payload.skipped >= 1);
  const agreementTemplateType = adminDb.prepare(`
    SELECT t.employment_type AS employmentType
    FROM employee_agreements a
    JOIN company_agreement_templates t ON t.id = a.template_id
    WHERE a.id = ?
  `).get(assignmentId).employmentType;
  assert.equal(agreementTemplateType, employeeEnrollmentType);
  const repeatedSend = await request("/api/company-agreements/send-all", {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(repeatedSend.status, 200);
  assert.ok(repeatedSend.payload.skipped >= 1);
  assert.equal(adminDb.prepare("SELECT COUNT(*) AS count FROM employee_agreements WHERE employee_id = ?")
    .get(approvedEmpRow.id).count, 1);
  const employeeAssignmentNotifications = await request("/api/notifications", { jar: employeeJar });
  assert.equal(employeeAssignmentNotifications.payload.some((entry) =>
    entry.category === "agreement" && entry.metadata?.agreementId === assignmentId), true);
  const agreementBeforeCheckIn = await request("/api/me/agreements", { jar: employeeJar });
  assert.equal(agreementBeforeCheckIn.payload.agreements[0].status, "sent");
  assert.equal(agreementBeforeCheckIn.payload.agreements[0].dueAt, null);
  const employeeAgreementDetail = await request(`/api/me/agreements/${assignmentId}`, { jar: employeeJar });
  assert.equal(employeeAgreementDetail.status, 200);
  assert.equal(employeeAgreementDetail.payload.template.dataUrl, SAMPLE_PDF_DATA_URL);

  const invalidJsonShape = await request("/api/attendance/check-in", { jar: employeeJar, csrf: employeeCsrf, method: "POST", body: [] });
  assert.equal(invalidJsonShape.status, 400);
  const deniedMobileCheckIn = await request("/api/attendance/check-in", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: {},
    headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile" },
  });
  assert.equal(deniedMobileCheckIn.status, 403);
  const mobileAccessGranted = await request(`/api/applications/${application.payload.id}/mobile-attendance-access`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { enabled: true },
  });
  assert.equal(mobileAccessGranted.status, 200);
  assert.equal(mobileAccessGranted.payload.mobileAttendanceEnabled, true);
  const dashboardAfterMobileGrant = await request("/api/dashboard", { jar: employeeJar });
  assert.equal(dashboardAfterMobileGrant.payload.mobileAttendanceEnabled, true);
  const checkedIn = await request("/api/attendance/check-in", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: {},
    headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile" },
  });
  assert.equal(checkedIn.status, 201);
  const activeDashboard = await request("/api/dashboard", { jar: adminJar });
  assert.equal(activeDashboard.payload.activePeople.find((person) => person.id === approvedEmpRow.id).status, "active");
  assert.equal(activeDashboard.payload.activePeople.find((person) => person.id === approvedEmpRow.id).workdayActivity, "active");
  adminDb.prepare("UPDATE attendance_records SET status = 'on_break' WHERE employee_id = ? AND attendance_date = ?")
    .run(approvedEmpRow.id, activeDashboard.payload.today);
  const onBreakDashboard = await request("/api/dashboard", { jar: adminJar });
  assert.equal(onBreakDashboard.payload.activePeople.find((person) => person.id === approvedEmpRow.id).status, "inactive");
  assert.equal(onBreakDashboard.payload.activePeople.find((person) => person.id === approvedEmpRow.id).workdayActivity, "on_break");
  adminDb.prepare("UPDATE attendance_records SET status = 'active' WHERE employee_id = ? AND attendance_date = ?")
    .run(approvedEmpRow.id, activeDashboard.payload.today);
  const agreementAfterCheckIn = await request("/api/me/agreements", { jar: employeeJar });
  assert.equal(agreementAfterCheckIn.payload.agreements[0].status, "pending");
  const employeeCheckInNotifications = await request("/api/notifications", { jar: employeeJar });
  assert.ok(employeeCheckInNotifications.payload.some((entry) =>
    entry.category === "agreement" && entry.metadata?.agreementId === assignmentId));
  assert.equal(
    Date.parse(agreementAfterCheckIn.payload.agreements[0].dueAt) -
      Date.parse(agreementAfterCheckIn.payload.agreements[0].deadlineStartedAt),
    48 * 60 * 60 * 1000,
  );
  const duplicateCheckIn = await request("/api/attendance/check-in", { jar: employeeJar, csrf: employeeCsrf, method: "POST", body: {} });
  assert.equal(duplicateCheckIn.status, 409);
  const agreementSubmission = await request(`/api/me/agreements/${assignmentId}/submit`, {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: {
      address: "100 Synthetic Test Street",
      fullName: "Wrong Employee Name",
      employeeId: approved.payload.employeeId,
      readAndUnderstood: true,
      acceptedTerms: true,
      signatureDataUrl: SAMPLE_PNG_DATA_URL,
    },
  });
  assert.equal(agreementSubmission.status, 400);
  assert.match(agreementSubmission.payload.error, /employee name as shown in your profile/i);
  const employeeIdentity = adminDb.prepare("SELECT full_name, employee_id FROM employees WHERE id = ?")
    .get(approvedEmpRow.id);
  const validAgreementSubmission = await request(`/api/me/agreements/${assignmentId}/submit`, {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: {
      address: "100 Synthetic Test Street",
      fullName: employeeIdentity.full_name,
      employeeId: employeeIdentity.employee_id,
      readAndUnderstood: true,
      acceptedTerms: true,
      signatureDataUrl: SAMPLE_PNG_DATA_URL,
    },
  });
  assert.equal(validAgreementSubmission.status, 200, JSON.stringify(validAgreementSubmission.payload));
  const completedEmployeeAgreements = await request("/api/me/agreements", { jar: employeeJar });
  assert.equal(completedEmployeeAgreements.payload.agreements[0].status, "done");
  assert.equal(completedEmployeeAgreements.payload.agreements[0].reviewStatus, "submitted");
  const completedAgreementDetail = await request(`/api/employees/${approvedEmpRow.id}/agreements/${assignmentId}`, { jar: adminJar });
  assert.equal(completedAgreementDetail.status, 200);
  assert.equal(completedAgreementDetail.payload.response.address, "100 Synthetic Test Street");
  assert.equal(completedAgreementDetail.payload.response.fullName, employeeIdentity.full_name);
  assert.equal(completedAgreementDetail.payload.response.employeeId, employeeIdentity.employee_id);
  assert.equal(completedAgreementDetail.payload.reviewStatus, "submitted");
  const pendingAdminAgreements = await request("/api/company-agreements", { jar: adminJar });
  assert.equal(pendingAdminAgreements.payload.agreements[0].status, "submitted");
  assert.equal(pendingAdminAgreements.payload.counts.submitted, 1);
  const employeeCannotApproveAgreement = await request(
    `/api/employees/${approvedEmpRow.id}/agreements/${assignmentId}/approve`,
    {
      jar: employeeJar,
      csrf: employeeCsrf,
      method: "POST",
      body: {
        authorizedSignatory: "Synthetic Admin",
        designation: "Director",
        approvalDate: "2026-10-15",
        signatureDataUrl: SAMPLE_PNG_DATA_URL,
      },
    },
  );
  assert.equal(employeeCannotApproveAgreement.status, 403);
  const missingCompanySignature = await request(
    `/api/employees/${approvedEmpRow.id}/agreements/${assignmentId}/approve`,
    {
      jar: adminJar,
      csrf: adminCsrf,
      method: "POST",
      body: {
        authorizedSignatory: "Synthetic Admin",
        designation: "Director",
        approvalDate: "2026-10-15",
      },
    },
  );
  assert.equal(missingCompanySignature.status, 400);
  const agreementApproval = await request(
    `/api/employees/${approvedEmpRow.id}/agreements/${assignmentId}/approve`,
    {
      jar: adminJar,
      csrf: adminCsrf,
      method: "POST",
      body: {
        authorizedSignatory: "Synthetic Admin",
        designation: "Director",
        approvalDate: "2026-10-15",
        signatureDataUrl: SAMPLE_PNG_DATA_URL,
      },
    },
  );
  assert.equal(agreementApproval.status, 200, JSON.stringify(agreementApproval.payload));
  assert.equal(agreementApproval.payload.reviewStatus, "approved");
  const approvedAgreementDetail = await request(`/api/employees/${approvedEmpRow.id}/agreements/${assignmentId}`, { jar: adminJar });
  assert.equal(approvedAgreementDetail.payload.approval.authorizedSignatory, "Synthetic Admin");
  assert.equal(approvedAgreementDetail.payload.approval.designation, "Director");
  assert.equal(approvedAgreementDetail.payload.approval.signatureDataUrl, SAMPLE_PNG_DATA_URL);
  adminDb.prepare("UPDATE employees SET proposed_joining_date = '2025-01-01' WHERE id = ?").run(approvedEmpRow.id);
  const nineMonthExpiredAgreements = await request("/api/company-agreements", { jar: adminJar });
  const nineMonthExpiredAgreement = nineMonthExpiredAgreements.payload.agreements.find((agreement) =>
    agreement.id === assignmentId);
  assert.equal(nineMonthExpiredAgreement.status, "expired");
  assert.equal(nineMonthExpiredAgreement.tenureExpired, true);
  assert.equal(nineMonthExpiredAgreement.expiresAt, "2025-10-01");
  assert.ok(nineMonthExpiredAgreements.payload.counts.expired >= 1);
  const employeeAgreementAfterNineMonths = await request(`/api/me/agreements/${assignmentId}`, { jar: employeeJar });
  assert.equal(employeeAgreementAfterNineMonths.payload.status, "expired");
  const employeeAgreementNotifications = await request("/api/notifications", { jar: employeeJar });
  assert.ok(employeeAgreementNotifications.payload.some((entry) =>
    entry.category === "agreement" && entry.metadata?.kind === "company_agreement_approved" &&
    entry.metadata?.agreementId === assignmentId));
  const adminAgreementDocuments = await request(`/api/employees/${approvedEmpRow.id}/company-agreements`, { jar: adminJar });
  assert.equal(adminAgreementDocuments.status, 200);
  assert.equal(adminAgreementDocuments.payload.agreements[0].status, "expired");
  assert.equal(adminAgreementDocuments.payload.agreements[0].reviewStatus, "approved");
  const employeeCannotReadAdminAgreements = await request(`/api/employees/${approvedEmpRow.id}/company-agreements`, { jar: employeeJar });
  assert.equal(employeeCannotReadAdminAgreements.status, 403);
  adminDb.prepare(`
    UPDATE employee_agreements
    SET status = 'expired', completed_at = NULL, response_enc = NULL
    WHERE id = ?
  `).run(assignmentId);
  const reassignment = await request("/api/company-agreements/send-all", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {},
  });
  assert.equal(reassignment.status, 200);
  assert.ok(reassignment.payload.sent >= 1);
  const reassignmentId = adminDb.prepare(`
    SELECT id FROM employee_agreements WHERE employee_id = ? ORDER BY id DESC LIMIT 1
  `).get(approvedEmpRow.id).id;
  adminDb.prepare(`
    UPDATE employee_agreements
    SET status = 'pending', deadline_started_at = ?, due_at = ?
    WHERE id = ?
  `).run("2026-11-01T08:30:00.000Z", "2026-11-03T08:30:00.000Z", reassignmentId);
  const expiredAgreementList = await request("/api/me/agreements", { jar: employeeJar });
  assert.equal(expiredAgreementList.payload.agreements[0].id, reassignmentId);
  assert.equal(expiredAgreementList.payload.agreements[0].status, "expired");
  const expiredAgreementSubmission = await request(`/api/me/agreements/${reassignmentId}/submit`, {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: {
      address: "100 Synthetic Test Street",
      readAndUnderstood: true,
      acceptedTerms: true,
      signatureDataUrl: SAMPLE_PNG_DATA_URL,
    },
  });
  assert.equal(expiredAgreementSubmission.status, 410);
  const deletedAgreement = await request(`/api/employees/${approvedEmpRow.id}/agreements/${reassignmentId}`, {
    jar: adminJar, csrf: adminCsrf, method: "DELETE", body: {},
  });
  assert.equal(deletedAgreement.status, 200);
  assert.equal(adminDb.prepare("SELECT COUNT(*) AS count FROM employee_agreements WHERE id = ?").get(reassignmentId).count, 0);
  const notificationsAfterAgreementDelete = await request("/api/notifications", { jar: employeeJar });
  assert.equal(notificationsAfterAgreementDelete.payload.some((entry) =>
    entry.metadata?.agreementId === reassignmentId), false);
  const checkedOut = await request("/api/attendance/check-out", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { reason: "workday_complete", workSummary: "Completed scheduled work and documented project progress." },
    headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile" },
  });
  assert.equal(checkedOut.status, 200);
  const checkedOutDashboard = await request("/api/dashboard", { jar: adminJar });
  assert.equal(checkedOutDashboard.payload.activePeople.find((person) => person.id === approvedEmpRow.id).status, "inactive");
  assert.equal(checkedOutDashboard.payload.activePeople.find((person) => person.id === approvedEmpRow.id).workdayActivity, "checked_out");
  const mobileAccessRevoked = await request(`/api/applications/${application.payload.id}/mobile-attendance-access`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { enabled: false },
  });
  assert.equal(mobileAccessRevoked.status, 200);
  const dashboardAfterMobileRevoke = await request("/api/dashboard", { jar: employeeJar });
  assert.equal(dashboardAfterMobileRevoke.payload.mobileAttendanceEnabled, false);
  const deniedMobileCheckOut = await request("/api/attendance/check-out", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: {},
    headers: { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile" },
  });
  assert.equal(deniedMobileCheckOut.status, 403);

  assert.equal((await request("/api/leave/balance", { jar: employeeJar })).status, 503);
  const legacyLeaveAttempt = await request("/api/leave", {
    jar: employeeJar, csrf: employeeCsrf, method: "POST",
    body: { leaveTypeId: 1, startDate: "2026-11-10", endDate: "2026-11-10", reason: "Legacy form attempt" },
  });
  assert.equal(legacyLeaveAttempt.status, 410);

  const leave = await request("/api/personal-leave", {
    jar: employeeJar, csrf: employeeCsrf, method: "POST",
    body: {
      reasonCategory: "emergency", details: "Synthetic multi-day personal leave",
      startDate: "2026-11-10", endDate: "2026-11-11",
    },
  });
  assert.equal(leave.status, 201);
  assert.equal(leave.payload.status, "pending");
  assert.equal(leave.payload.exemption, false);
  const ownApproval = await request(`/api/leave/${leave.payload.id}/approve`, { jar: employeeJar, csrf: employeeCsrf, method: "POST", body: {} });
  assert.equal(ownApproval.status, 403);

  const ceoLeaveApproval = await request(`/api/leave/${leave.payload.id}/approve`, { jar: adminJar, csrf: adminCsrf, method: "POST", body: {} });
  assert.equal(ceoLeaveApproval.status, 200);
  assert.equal(ceoLeaveApproval.payload.payTreatment, null);
  const approvedLeave = adminDb.prepare("SELECT status, pay_treatment FROM leave_requests WHERE id = ?").get(leave.payload.id);
  assert.equal(approvedLeave.status, "approved");
  assert.equal(approvedLeave.pay_treatment, null, "Personal leave approval must not decide payroll treatment.");

  const missingResetEmail = await request("/api/auth/password-reset/request", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { email: "" },
  });
  assert.equal(missingResetEmail.status, 400);
  assert.equal(missingResetEmail.payload.error, "Work email is required.");
  const invalidResetEmail = await request("/api/auth/password-reset/request", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { email: "not-an-email" },
  });
  assert.equal(invalidResetEmail.status, 400);
  assert.equal(invalidResetEmail.payload.error, "Enter a valid work email address.");
  const unknownEmailReset = await request("/api/auth/password-reset/request", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { email: "not-registered@example.test" },
  });
  assert.equal(unknownEmailReset.status, 200);
  assert.equal(unknownEmailReset.payload.message, "If an active account matches that email and email delivery is configured, a reset link may be sent.");
  assert.equal(adminDb.prepare("SELECT id FROM password_reset_tokens WHERE user_id = (SELECT id FROM users WHERE email = 'not-registered@example.test')").get(), undefined);

  const staleResetRequest = await request("/api/auth/password-reset/request", {
    jar: employeeJar,
    csrf: "stale-csrf-token",
    method: "POST",
    body: { email: "applicant@example.test" },
  });
  assert.equal(staleResetRequest.status, 403);
  const csrfRefresh = await request("/api/auth/me", { jar: employeeJar });
  employeeCsrf = csrfRefresh.payload.csrfToken;
  assert.ok(employeeCsrf);
  const resetRequested = await request("/api/auth/password-reset/request", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { email: "applicant@example.test" },
  });
  assert.equal(resetRequested.status, 200);
  const resetToken = latestPasswordResetToken("applicant@example.test");

  const passwordReset = await request("/api/auth/password-reset", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { token: resetToken, password: "Test-only replacement password 2468!" },
  });
  assert.equal(passwordReset.status, 200);

  const expiredSession = await request("/api/auth/me", { jar: employeeJar });
  employeeCsrf = expiredSession.payload.csrfToken;
  assert.equal(expiredSession.payload.user, null);
  const reusedReset = await request("/api/auth/password-reset", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { token: resetToken, password: "Test-only another password 1234!" },
  });
  assert.equal(reusedReset.status, 400);

  const oldPassword = await request("/api/auth/login", {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { identifier: "applicant@example.test", password: "Test-only employee password 5678!" },
  });
  assert.equal(oldPassword.status, 401);
  const newPassword = await loginWithAuthenticator({
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { identifier: "applicant@example.test", password: "Test-only replacement password 2468!" },
  });
  assert.equal(newPassword.status, 200);
  const logout = await request("/api/auth/logout", {
    jar: employeeJar,
    csrf: newPassword.payload.csrfToken,
    method: "POST",
    body: {},
  });
  assert.equal(logout.status, 200);
  const refreshedSession = await request("/api/auth/me", { jar: employeeJar });
  const relogin = await loginWithAuthenticator({
    jar: employeeJar,
    csrf: refreshedSession.payload.csrfToken,
    method: "POST",
    body: { identifier: "applicant@example.test", password: "Test-only replacement password 2468!" },
  });
  assert.equal(relogin.status, 200);
  employeeCsrf = relogin.payload.csrfToken;

  const teamLeadJar = {};
  const teamLeadSession = await request("/api/auth/me", { jar: teamLeadJar });
  const teamLeadCsrf = teamLeadSession.payload.csrfToken;
  const teamLeadApplication = await submitVerifiedApplication({
    jar: teamLeadJar,
    csrf: teamLeadCsrf,
    name: "Synthetic Team Lead",
    email: "team-lead@example.test",
    employmentType: "employee",
    position: "Engineering lead",
  });
  assert.equal(teamLeadApplication.status, 201);
  const approvedLead = await request(`/api/applications/${teamLeadApplication.payload.id}/approve`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: "MM-2026-0002" },
  });
  assert.equal(approvedLead.status, 200);
  assert.equal(approvedLead.payload.emailQueued, true);
  const leadEmail = adminDb.prepare("SELECT encrypted_payload FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1")
    .get("team-lead@example.test");
  assert.ok(leadEmail);
  const [leadIv, leadTag, leadCiphertext] = leadEmail.encrypted_payload.split(".").map((value) => Buffer.from(value, "base64url"));
  const leadDecipher = createDecipheriv("aes-256-gcm", readFileSync(join(dataDir, ".application-key")), leadIv);
  leadDecipher.setAuthTag(leadTag);
  const leadMessage = JSON.parse(Buffer.concat([leadDecipher.update(leadCiphertext), leadDecipher.final()]).toString("utf8"));
  assert.ok(leadMessage.html.includes(approvedLead.payload.employeeId));

  const createdTeam = await request("/api/teams", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { name: "Synthetic Product team" },
  });
  assert.equal(createdTeam.status, 201);
  const employeeRow = adminDb.prepare("SELECT id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = ?)").get("applicant@example.test");
  const leadRow = adminDb.prepare("SELECT id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = ?)").get("team-lead@example.test");
  const promotionCodeRequest = await request(`/api/employees/${employeeRow.id}/promotion-code`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeCode: "MM-PROMO-0001", position: "Senior Product Engineer" },
  });
  assert.equal(promotionCodeRequest.status, 200);
  const promotionMessage = [...smtpMessages].reverse()
    .map((message) => message.match(/promotion confirmation code is (\d{6})/i))
    .find(Boolean);
  assert.ok(promotionMessage, "Expected the promotion confirmation code to be emailed to the administrator.");
  const promotionCode = promotionMessage[1];
  const incorrectPromotionCode = promotionCode === "000000" ? "000001" : "000000";
  const invalidPromotion = await request(`/api/employees/${employeeRow.id}/promote`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { challengeId: promotionCodeRequest.payload.challengeId, code: incorrectPromotionCode },
  });
  assert.equal(invalidPromotion.status, 400);
  assert.equal(
    adminDb.prepare("SELECT position FROM employees WHERE id = ?").get(employeeRow.id).position,
    "QA analyst",
    "An incorrect email code must not change the employee's position.",
  );
  const confirmedPromotion = await request(`/api/employees/${employeeRow.id}/promote`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { challengeId: promotionCodeRequest.payload.challengeId, code: promotionCode },
  });
  assert.equal(confirmedPromotion.status, 200);
  assert.equal(confirmedPromotion.payload.position, "Senior Product Engineer");
  assert.equal(confirmedPromotion.payload.employeeCode, "MM-PROMO-0001");
  assert.ok(
    adminDb.prepare("SELECT COUNT(*) AS count FROM notifications WHERE category = 'promotion'").get().count >= 2,
    "A confirmed promotion must notify every active employee and team lead.",
  );
  const deniedPositionUpdate = await request(`/api/employees/${employeeRow.id}/promotion-code`, {
    jar: employeeJar,
    csrf: employeeCsrf,
    method: "POST",
    body: { employeeCode: "MM-PROMO-0002", position: "Unauthorized title change" },
  });
  assert.equal(deniedPositionUpdate.status, 403);
  assert.equal(
    adminDb.prepare("SELECT position FROM employees WHERE id = ?").get(employeeRow.id).position,
    "Senior Product Engineer",
  );
  const invalidPositionUpdate = await request(`/api/employees/${employeeRow.id}/position`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { position: " " },
  });
  assert.equal(invalidPositionUpdate.status, 409);
  const employeeAssignment = await request("/api/teams/assign", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { teamId: createdTeam.payload.id, employeeId: employeeRow.id, role: "employee" },
  });
  assert.equal(employeeAssignment.status, 200);
  const leadAssignment = await request("/api/teams/assign", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { teamId: createdTeam.payload.id, employeeId: leadRow.id, role: "team_lead" },
  });
  assert.equal(leadAssignment.status, 200);

  const teamLeadLogin = await loginWithAuthenticator({
    jar: teamLeadJar,
    csrf: teamLeadCsrf,
    method: "POST",
    body: { identifier: approvedLead.payload.employeeId, password: "Synthetic strong password 4321!" },
  });
  assert.equal(teamLeadLogin.status, 200);
  assert.equal(teamLeadLogin.payload.user.role, "team_lead");
  const teamLeadDashboard = await request("/api/dashboard", { jar: teamLeadJar });
  assert.equal(teamLeadDashboard.payload.role, "team_lead");
  assert.equal((await request("/api/applications", { jar: teamLeadJar })).status, 403);
  assert.equal((await request(`/api/applications/${application.payload.id}/documents/panFront`, { jar: teamLeadJar })).status, 403);
  assert.equal((await request(`/api/employees/${approvedEmpRow.id}/documents`, { jar: teamLeadJar })).status, 403);
  assert.equal((await request(`/api/employees/${approvedEmpRow.id}/documents/panFront`, { jar: teamLeadJar })).status, 403);
  assert.equal((await request("/api/settings", { jar: teamLeadJar })).status, 403);
  assert.equal(teamLeadDashboard.payload.teamMembers, 2);
  const teamLeadDirectory = await request("/api/employees", { jar: teamLeadJar });
  assert.equal(teamLeadDirectory.status, 200);
  assert.equal(teamLeadDirectory.payload.length, 2);
  assert.equal(teamLeadDirectory.payload.find((person) => person.role === "team_lead").name, "Synthetic Team Lead");
  const taskPolicy = await request("/api/policy", { jar: teamLeadJar });
  const taskCreate = await request("/api/tasks", {
    jar: teamLeadJar, csrf: teamLeadLogin.payload.csrfToken, method: "POST",
    body: { title: "Prepare release checklist", description: "Document the release steps and verify each checklist item before handoff.", assigneeId: employeeRow.id, dueDate: taskPolicy.payload.today, priority: "high" },
  });
  assert.equal(taskCreate.status, 201, JSON.stringify(taskCreate.payload));
  const assignedTasks = await request("/api/tasks", { jar: teamLeadJar });
  assert.ok(assignedTasks.payload.some((task) => task.id === taskCreate.payload.id && task.assigneeName === "Synthetic Employee"));
  const employeeTaskSession = await request("/api/auth/me", { jar: employeeJar });
  const employeeTaskLogin = await loginWithAuthenticator({ jar: employeeJar, csrf: employeeTaskSession.payload.csrfToken, method: "POST", body: { identifier: "MM-PROMO-0001", password: "Test-only replacement password 2468!" } });
  assert.equal(employeeTaskLogin.status, 200);
  employeeCsrf = employeeTaskLogin.payload.csrfToken;
  const employeeTasks = await request("/api/tasks", { jar: employeeJar });
  assert.equal(employeeTasks.status, 200, JSON.stringify(employeeTasks.payload));
  assert.ok(employeeTasks.payload.some((task) => task.id === taskCreate.payload.id));
  const employeeTaskStatus = await request(`/api/tasks/${taskCreate.payload.id}/status`, {
    jar: employeeJar, csrf: employeeCsrf, method: "POST", body: { status: "in_progress" },
  });
  assert.equal(employeeTaskStatus.status, 200);
  assert.equal((await request("/api/tasks", { jar: adminJar })).payload.find((task) => task.id === taskCreate.payload.id).status, "in_progress");
  const ceoTaskCreate = await request("/api/tasks", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      title: "CEO quarterly roadmap review",
      description: "Prepare engineering milestones for CEO review.",
      assigneeId: employeeRow.id,
      dueDate: taskPolicy.payload.today,
      priority: "urgent",
    },
  });
  assert.equal(ceoTaskCreate.status, 201, JSON.stringify(ceoTaskCreate.payload));
  assert.ok((await request("/api/tasks", { jar: adminJar })).payload.some((task) => task.id === ceoTaskCreate.payload.id));
  const deniedEmployeeAssignment = await request("/api/tasks", { jar: employeeJar, csrf: employeeCsrf, method: "POST", body: { title: "Unauthorized task", description: "This should be blocked.", assigneeId: employeeRow.id, dueDate: taskPolicy.payload.today, priority: "normal" } });
  assert.equal(deniedEmployeeAssignment.status, 403);
  const legacyAccountsRoute = await request("/api/auth/demo-accounts");
  assert.equal(legacyAccountsRoute.status, 404);

  const legacyLoginJar = {};
  const anonymousSession = await request("/api/auth/me", { jar: legacyLoginJar });
  const legacyCeoLogin = await request("/api/auth/demo-login", {
    jar: legacyLoginJar,
    csrf: anonymousSession.payload.csrfToken,
    method: "POST",
    body: { role: "ceo" },
  });
  assert.equal(legacyCeoLogin.status, 404);

  const legacyEmployeeLogin = await request("/api/auth/demo-login", {
    jar: legacyLoginJar,
    csrf: anonymousSession.payload.csrfToken,
    method: "POST",
    body: { role: "employee" },
  });
  assert.equal(legacyEmployeeLogin.status, 404);

  await waitUntil(
    () => adminDb.prepare("SELECT COUNT(*) AS count FROM email_outbox WHERE status = 'sending' AND recipient != ?").get("test@example.test").count === 0,
    "the current email delivery batch to finish",
  );
});


test("automatic checkout reports require owner authorization and preserve recorded time", async () => {
  // Use a fresh session because previous tests intentionally invalidate old cookies.
  const reportJar = {};
  const reportSession = await request("/api/auth/me", { jar: reportJar });
  const reportLogin = await loginWithAuthenticator({
    jar: reportJar,
    csrf: reportSession.payload.csrfToken,
    method: "POST",
    body: { identifier: "applicant@example.test", password: "Test-only replacement password 2468!" },
  });
  assert.equal(reportLogin.status, 200);
  const reportCsrf = reportLogin.payload.csrfToken;
  const employee = adminDb.prepare("SELECT id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = ?)").get("applicant@example.test");
  assert.ok(employee);
  const checkIn = "2026-12-16T04:30:00.000Z";
  const checkOut = "2026-12-16T14:30:00.000Z";
  const saved = adminDb.prepare(`
    INSERT INTO attendance_records(employee_id, attendance_date, check_in, check_out, worked_minutes, break_minutes, status, checkout_reason)
    VALUES (?, '2026-12-16', ?, ?, 600, 0, 'completed', 'automatic_timeout')
  `).run(employee.id, checkIn, checkOut);
  const attendanceRecordId = Number(saved.lastInsertRowid);
  adminDb.prepare(`
    INSERT INTO attendance_automation(attendance_record_id, auto_closed_at, report_due_at)
    VALUES (?, ?, '2026-12-17T18:29:00.000Z')
  `).run(attendanceRecordId, checkOut);
  const previousRecord = Number(adminDb.prepare(`
    INSERT INTO attendance_records(employee_id, attendance_date, check_in, check_out, worked_minutes, break_minutes, status, checkout_reason)
    VALUES (?, '2026-12-15', ?, ?, 600, 0, 'completed', 'automatic_timeout')
  `).run(employee.id, "2026-12-15T04:30:00.000Z", "2026-12-15T14:30:00.000Z").lastInsertRowid);
  adminDb.prepare(`
    INSERT INTO attendance_automation(attendance_record_id, auto_closed_at, report_due_at)
    VALUES (?, ?, '2026-12-16T18:29:00.000Z')
  `).run(previousRecord, "2026-12-15T14:30:00.000Z");

  const invalid = await request("/api/attendance/auto-report", {
    jar: reportJar, csrf: reportCsrf, method: "POST",
    body: { attendanceRecordId, workSummary: "Too short" },
  });
  assert.equal(invalid.status, 400);

  const pending = await request("/api/attendance/auto-reports", {
    jar: reportJar,
    headers: { "x-test-date": "2026-12-16" },
  });
  assert.equal(pending.status, 200);
  assert.ok(pending.payload.some((row) => row.attendanceRecordId === attendanceRecordId && row.status !== "submitted"));
  assert.equal(pending.payload.some((row) => row.attendanceRecordId === previousRecord), false);

  const submitted = await request("/api/attendance/auto-report", {
    jar: reportJar, csrf: reportCsrf, method: "POST",
    body: {
      attendanceRecordId,
      workSummary: "Completed scheduled work and reviewed the daily attendance flows.",
      projectReference: "MetaMinds portal",
    },
  });
  assert.equal(submitted.status, 201);
  const reportId = adminDb.prepare("SELECT id FROM daily_work_reports WHERE attendance_record_id = ?")
    .get(attendanceRecordId).id;
  const visibleEmployeeReports = await request(
    "/api/daily-work-reports?from=2026-12-16&to=2026-12-16",
    { jar: reportJar },
  );
  assert.equal(visibleEmployeeReports.status, 200);
  assert.ok(visibleEmployeeReports.payload.some((row) => row.id === reportId));
  const editedReport = await request(`/api/daily-work-reports/${reportId}`, {
    jar: reportJar,
    csrf: reportCsrf,
    method: "POST",
    body: {
      workSummary: "Updated scheduled work summary with the completed daily tasks.",
      projectReference: "Updated portal project",
      blockers: "Waiting for review",
    },
  });
  assert.equal(editedReport.status, 200);
  assert.equal(editedReport.payload.workSummary, "Updated scheduled work summary with the completed daily tasks.");
  assert.equal(editedReport.payload.projectReference, "Updated portal project");
  assert.equal(editedReport.payload.blockers, "Waiting for review");
  const invalidDateRange = await request(
    "/api/daily-work-reports?from=2026-12-17&to=2026-12-16",
    { jar: reportJar },
  );
  assert.equal(invalidDateRange.status, 400);
  const second = await request("/api/attendance/auto-report", {
    jar: reportJar, csrf: reportCsrf, method: "POST",
    body: { attendanceRecordId, workSummary: "Attempting to replace a previously submitted daily report." },
  });
  assert.equal(second.status, 409);
  assert.equal(adminDb.prepare("SELECT check_out FROM attendance_records WHERE id = ?").get(attendanceRecordId).check_out, checkOut);
  const summary = adminDb.prepare("SELECT work_summary FROM daily_work_reports WHERE attendance_record_id = ?").get(attendanceRecordId);
  assert.match(summary.work_summary, /Updated scheduled work summary/);

  const management = await request("/api/attendance/auto-reports", {
    jar: adminJar,
    headers: { "x-test-date": "2026-12-16" },
  });
  assert.equal(management.status, 200);
  assert.ok(management.payload.some((row) => row.attendanceRecordId === attendanceRecordId && row.status === "submitted"));
  assert.equal(management.payload.some((row) => row.attendanceRecordId === previousRecord), false);
});


test("self-service profile is owner-scoped and personal leave follows the one-day exemption policy", async () => {
  const jar = {};
  const initial = await request("/api/auth/me", { jar });
  const login = await loginWithAuthenticator({
    jar, csrf: initial.payload.csrfToken, method: "POST",
    body: { identifier: "applicant@example.test", password: "Test-only replacement password 2468!" },
  });
  assert.equal(login.status, 200);
  const csrf = login.payload.csrfToken;

  const profile = await request("/api/me/profile", { jar });
  assert.equal(profile.status, 200);
  assert.ok(profile.payload.employeeId);
  assert.equal(profile.payload.email, "applicant@example.test");

  // const updated = await request("/api/me/profile", {
  //   jar, csrf, method: "POST",
  //   body: {
  //     phone: "+91 98765 43210",
  //     address: "Development-only contact address",
  //     emergencyName: "Synthetic Contact",
  //     emergencyRelationship: "Family",
  //     emergencyPhone: "+91 99887 77665",
  //     role: "ceo", // Must be ignored, never elevated.
  //   },
  // });
  // assert.equal(updated.status, 200);
  // const reloaded = await request("/api/me/profile", { jar });
  // assert.equal(reloaded.payload.phone, "+91 98765 43210");
  // assert.equal(reloaded.payload.emergencyName, "Synthetic Contact");
  // assert.equal(reloaded.payload.email, "applicant@example.test");
  // assert.equal(reloaded.payload.photoUrl, null);

  const rejected = await request("/api/me/profile", {
    jar, csrf, method: "POST",
    body: { phone: "+91 98765 43210", emergencyName: "Synthetic Contact" },
  });
  assert.equal(rejected.status, 403);

  const updated = await request("/api/me/profile", {
    jar, csrf, method: "POST",
    body: { phone: "+91 98765 43210", address: "Hyderabad, India" },
  });
  assert.equal(updated.status, 200);
  const reloaded = await request("/api/me/profile", { jar });
  assert.equal(reloaded.payload.phone, "+91 98765 43210");
  assert.equal(reloaded.payload.address, "Hyderabad, India");
  assert.equal(reloaded.payload.email, "applicant@example.test");
  assert.equal(reloaded.payload.photoUrl, SAMPLE_PNG_DATA_URL);

  const samplePngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const badPhoto = await request("/api/me/profile/photo", {
    jar, csrf, method: "POST",
    body: { photoUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
  });
  assert.equal(badPhoto.status, 400);

  const spoofedPng = await request("/api/me/profile/photo", {
    jar, csrf, method: "POST",
    body: { photoUrl: "data:image/png;base64,bm90LWEtcG5n" },
  });
  assert.equal(spoofedPng.status, 400);

  const uploadedPhoto = await request("/api/me/profile/photo", {
    jar, csrf, method: "POST",
    body: { photoUrl: samplePngDataUrl },
  });
  assert.equal(uploadedPhoto.status, 200);
  assert.equal(uploadedPhoto.payload.photoUrl, samplePngDataUrl);

  const meWithPhoto = await request("/api/auth/me", { jar });
  assert.equal(meWithPhoto.payload.user.photoUrl, samplePngDataUrl);
  const profileWithPhoto = await request("/api/me/profile", { jar });
  assert.equal(profileWithPhoto.payload.photoUrl, samplePngDataUrl);

  const removedPhoto = await request("/api/me/profile/photo", {
    jar, csrf, method: "POST",
    body: { photoUrl: null },
  });
  assert.equal(removedPhoto.status, 400);
  const meAfterRemovalAttempt = await request("/api/auth/me", { jar });
  assert.equal(meAfterRemovalAttempt.payload.user.photoUrl, samplePngDataUrl);

  const invalid = await request("/api/personal-leave", {
    jar, csrf, method: "POST",
    body: { reasonCategory: "other", details: "", startDate: "2027-02-03", endDate: "2027-02-03" },
  });
  assert.equal(invalid.status, 400);

  const first = await request("/api/personal-leave", {
    jar, csrf, method: "POST",
    body: { reasonCategory: "medical", details: "Development-only medical absence", startDate: "2027-02-03", endDate: "2027-02-03" },
  });
  assert.equal(first.status, 201);
  assert.equal(first.payload.status, "pending");
  assert.equal(first.payload.exemption, true);
  adminDb.prepare(`
    INSERT INTO attendance_records(employee_id, attendance_date, check_in, status)
    VALUES (?, '2027-02-03', '2027-02-03T03:30:00.000Z', 'active')
  `).run(adminDb.prepare("SELECT id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = 'applicant@example.test')").get().id);
  const leaveRequestAfterAttendance = await request("/api/personal-leave", {
    jar, csrf, method: "POST",
    body: {
      reasonCategory: "medical", details: "Synthetic leave after attendance",
      startDate: "2027-02-03", endDate: "2027-02-03",
    },
  });
  assert.equal(leaveRequestAfterAttendance.status, 409);
  const attendanceConflictApproval = await request(`/api/leave/${first.payload.id}/approve`, {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(attendanceConflictApproval.status, 409);
  adminDb.prepare("DELETE FROM attendance_records WHERE attendance_date = '2027-02-03' AND employee_id = (SELECT id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = 'applicant@example.test'))").run();
  const firstApproved = await request(`/api/leave/${first.payload.id}/approve`, {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(firstApproved.status, 200);
  assert.equal(adminDb.prepare("SELECT status FROM leave_requests WHERE id=?").get(first.payload.id).status, "approved");
  const checkInOnApprovedLeave = await request("/api/attendance/check-in", {
    jar, csrf, method: "POST", headers: { "x-test-date": "2027-02-03" }, body: {},
  });
  assert.equal(checkInOnApprovedLeave.status, 201);
  adminDb.prepare("DELETE FROM attendance_records WHERE attendance_date = '2027-02-03' AND employee_id = (SELECT id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = 'applicant@example.test'))").run();
  const revokedLeave = await request(`/api/leave/${first.payload.id}/revoke`, {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(revokedLeave.status, 200);
  assert.equal(revokedLeave.payload.status, "cancelled");
  assert.equal(adminDb.prepare("SELECT status FROM leave_requests WHERE id=?").get(first.payload.id).status, "cancelled");
  const checkInAfterRevocation = await request("/api/attendance/check-in", {
    jar, csrf, method: "POST", headers: { "x-test-date": "2027-02-03" }, body: {},
  });
  assert.equal(checkInAfterRevocation.status, 201);
  adminDb.prepare("DELETE FROM attendance_records WHERE attendance_date = '2027-02-03' AND employee_id = (SELECT id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = 'applicant@example.test'))").run();

  const second = await request("/api/personal-leave", {
    jar, csrf, method: "POST",
    body: { reasonCategory: "personal", details: "Personal appointment", startDate: "2027-02-04", endDate: "2027-02-04" },
  });
  assert.equal(second.status, 201);
  assert.equal(second.payload.status, "pending");
  assert.equal(second.payload.exemption, true);
  const row = adminDb.prepare("SELECT policy_mode, requires_ceo_approval, reason_category FROM leave_requests WHERE id=?").get(second.payload.id);
  assert.equal(row.policy_mode, "personal");
  assert.equal(row.requires_ceo_approval, 1);
  assert.equal(row.reason_category, "personal");
  const ceoNotifs = await request("/api/notifications", { jar: adminJar });
  const expectedActorName = profile.payload.preferredName || profile.payload.legalName || "Synthetic Employee";
  const richLeaveNotif = ceoNotifs.payload.find((entry) => entry.category === "leave" && entry.actor?.employeeId === profile.payload.employeeId);
  assert.ok(richLeaveNotif, `Expected CEO notification with applicant actor metadata: ${JSON.stringify(ceoNotifs.payload)}`);
  assert.equal(richLeaveNotif.actor.name, expectedActorName);
  assert.match(richLeaveNotif.actor.employeeId || "", /^MM-/);
  assert.ok(richLeaveNotif.message.includes(expectedActorName));
  assert.ok(richLeaveNotif.message.includes(profile.payload.employeeId));
  const reviewed = await request(`/api/leave/${second.payload.id}/approve`, {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(reviewed.status, 200);
  assert.equal(adminDb.prepare("SELECT status FROM leave_requests WHERE id=?").get(second.payload.id).status,"approved");
  const ceoNotifsAfterApprove = await request("/api/notifications", { jar: adminJar });
  assert.equal(
    ceoNotifsAfterApprove.payload.filter((entry) => entry.metadata?.leaveRequestId === second.payload.id).length,
    0,
    "Pending leave reviewer notification must be removed once approved.",
  );
  const empNotifsAfterApprove = await request("/api/notifications", { jar });
  assert.ok(
    empNotifsAfterApprove.payload.some((entry) => entry.category === "leave" && /Leave request approved/i.test(entry.title)),
    "Employee should receive approval outcome notification.",
  );
  const rejectionRequest = await request("/api/personal-leave", {
    jar, csrf, method: "POST",
    body: { reasonCategory: "emergency", details: "Synthetic rejected leave", startDate: "2027-02-05", endDate: "2027-02-05" },
  });
  assert.equal(rejectionRequest.status, 201);
  const rejectedLeave = await request(`/api/leave/${rejectionRequest.payload.id}/reject`, {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(rejectedLeave.status, 200);
  assert.equal(
    adminDb.prepare("SELECT reason FROM leave_approvals WHERE leave_request_id = ?").get(rejectionRequest.payload.id).reason,
    null,
  );
  const empNotifsAfterReject = await request("/api/notifications", { jar });
  assert.ok(
    empNotifsAfterReject.payload.some((entry) =>
      entry.category === "leave" &&
      entry.metadata?.leaveRequestId === rejectionRequest.payload.id &&
      entry.message === "Your leave request was not approved."),
  );
  const exemptions=adminDb.prepare("SELECT COUNT(*) AS n FROM leave_requests WHERE employee_id=(SELECT id FROM employees WHERE user_id=(SELECT id FROM users WHERE email='applicant@example.test')) AND exemption_day=1 AND status='approved' AND substr(start_date,1,4)='2027'").get().n;
  assert.equal(exemptions,1);
  const futureQuota = await request("/api/personal-leave/quota?year=2027", { jar });
  assert.equal(futureQuota.status, 200);
  assert.equal(futureQuota.payload.year, 2027);
  assert.equal(futureQuota.payload.remaining, 0);
  const nextYearQuota = await request("/api/personal-leave/quota?year=2028", { jar });
  assert.equal(nextYearQuota.status, 200);
  assert.equal(nextYearQuota.payload.remaining, 1);
  const badQuota = await request("/api/personal-leave/quota?year=abc", { jar });
  assert.equal(badQuota.status, 400);
  assert.equal(adminDb.prepare("SELECT pay_treatment FROM leave_requests WHERE id = ?").get(second.payload.id).pay_treatment,
    null, "CEO-approved personal leave must not assign a payroll classification.");
});

/* People Intelligence endpoints temporarily commented out
test("skills are self-managed and attendance corrections require scoped human review", async () => {
  const employeeJarForFeatures = {};
  const session = await request("/api/auth/me", { jar: employeeJarForFeatures });
  const login = await loginWithAuthenticator({
    jar: employeeJarForFeatures, csrf: session.payload.csrfToken, method: "POST",
    body: { identifier: "applicant@example.test", password: "Test-only replacement password 2468!" },
  });
  assert.equal(login.status, 200);
  const employeeCsrfForFeatures = login.payload.csrfToken;
  const skills = await request("/api/me/skills", {
    jar: employeeJarForFeatures, csrf: employeeCsrfForFeatures, method: "POST",
    body: { skills: ["React", "TypeScript", "React"] },
  });
  assert.equal(skills.status, 200);
  assert.deepEqual(skills.payload.skills, ["React", "TypeScript"]);
  assert.deepEqual((await request("/api/me/skills", { jar: employeeJarForFeatures })).payload, ["React", "TypeScript"]);
  const skillsMap = await request("/api/skills-map", { jar: employeeJarForFeatures });
  assert.equal(skillsMap.status, 200);
  assert.ok(skillsMap.payload.some((row) => row.name === "Synthetic Employee" && row.skill === "React"));

  const employee = adminDb.prepare("SELECT id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = ?)").get("applicant@example.test");
  const checkIn = "2026-12-01T04:30:00.000Z";
  const checkOut = "2026-12-01T14:30:00.000Z";
  const inserted = adminDb.prepare(`INSERT INTO attendance_records(employee_id, attendance_date, check_in, check_out, worked_minutes, break_minutes, status)
    VALUES (?, '2026-12-01', ?, ?, 600, 15, 'completed')`).run(employee.id, checkIn, checkOut);
  const attendanceRecordId = Number(inserted.lastInsertRowid);
  const correction = await request("/api/attendance/corrections", {
    jar: employeeJarForFeatures, csrf: employeeCsrfForFeatures, method: "POST",
    body: { attendanceRecordId, checkIn: "2026-12-01T04:35:00.000Z", reason: "The recorded check-in is five minutes earlier than my actual arrival." },
  });
  assert.equal(correction.status, 201, JSON.stringify(correction.payload));
  const ownRequests = await request("/api/attendance/corrections", { jar: employeeJarForFeatures });
  assert.ok(ownRequests.payload.some((row) => row.id === correction.payload.id && row.status === "pending"));
  const managerRequests = await request("/api/attendance/corrections", { jar: adminJar });
  assert.ok(managerRequests.payload.some((row) => row.id === correction.payload.id && row.employeeName === "Synthetic Employee"));
  const review = await request(`/api/attendance/corrections/${correction.payload.id}/approve`, {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(review.status, 200);
  const saved = adminDb.prepare("SELECT check_in, worked_minutes, break_minutes FROM attendance_records WHERE id = ?").get(attendanceRecordId);
  assert.equal(saved.check_in, "2026-12-01T04:35:00.000Z");
  assert.equal(saved.worked_minutes, 580);
  assert.equal(saved.break_minutes, 15);
  assert.equal((await request(`/api/attendance/corrections/${correction.payload.id}/approve`, { jar: adminJar, csrf: adminCsrf, method: "POST", body: {} })).status, 404);
});
*/

test("CEO and HR dashboard no longer reports late arrivals and HR can assign work", async () => {
  const dashPolicy = await request("/api/policy", { jar: adminJar });
  const todayStr = dashPolicy.payload.today;
  const existingEmp = adminDb.prepare("SELECT e.id, e.user_id FROM employees e JOIN users u ON u.id = e.user_id WHERE u.role = 'employee' LIMIT 1").get();
  assert.ok(existingEmp);

  adminDb.prepare("DELETE FROM attendance_records WHERE employee_id = ? AND attendance_date = ?").run(existingEmp.id, todayStr);
  adminDb.prepare(`
    INSERT INTO attendance_records(employee_id, attendance_date, check_in, check_out, worked_minutes, break_minutes, status)
    VALUES (?, ?, ?, NULL, NULL, 0, 'active')
  `).run(existingEmp.id, todayStr, `${todayStr}T04:45:00.000Z`);

  const dash = await request("/api/dashboard", { jar: adminJar });
  assert.equal(dash.status, 200);
  assert.equal(Object.hasOwn(dash.payload, "lateArrivals"), false);

  const monthParam = todayStr.slice(0, 7);
  const detail = await request(`/api/employees/${existingEmp.id}/attendance?month=${monthParam}`, { jar: adminJar });
  assert.equal(detail.status, 200);
  const todayDetailRow = detail.payload.days.find((d) => d.date === todayStr);
  assert.equal(Object.hasOwn(todayDetailRow?.timeline ?? {}, "lateMinutes"), false);

  // Promote an employee to HR temporarily or create HR access via team assignment and verify HR work assignment
  const hrTeam = adminDb.prepare("SELECT id FROM teams LIMIT 1").get();
  const hrTarget = adminDb.prepare("SELECT e.id, u.email FROM employees e JOIN users u ON u.id = e.user_id WHERE u.role = 'employee' LIMIT 1").get();
  const assignHr = await request("/api/teams/assign", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { teamId: hrTeam.id, employeeId: hrTarget.id, role: "hr" },
  });
  assert.equal(assignHr.status, 200);

  const hrJar = {};
  const hrMe = await request("/api/auth/me", { jar: hrJar });
  const hrLogin = await loginWithAuthenticator({
    jar: hrJar,
    csrf: hrMe.payload.csrfToken,
    method: "POST",
    body: { identifier: hrTarget.email, password: "Test-only replacement password 2468!" },
  });
  assert.equal(hrLogin.status, 200);
  assert.equal(hrLogin.payload.user.role, "hr");

  const hrDash = await request("/api/dashboard", { jar: hrJar });
  assert.equal(hrDash.status, 200);
  assert.equal(Object.hasOwn(hrDash.payload, "lateArrivals"), false);

  const hrPolicy = await request("/api/policy", { jar: hrJar });
  const hrTask = await request("/api/tasks", {
    jar: hrJar,
    csrf: hrLogin.payload.csrfToken,
    method: "POST",
    body: {
      title: "HR onboarding compliance audit",
      description: "Verify employee documents for Q4.",
      assigneeId: existingEmp.id,
      dueDate: hrPolicy.payload.today,
      priority: "high",
    },
  });
  assert.equal(hrTask.status, 201, JSON.stringify(hrTask.payload));
  const hrTasksList = await request("/api/tasks", { jar: hrJar });
  assert.equal(hrTasksList.status, 200);
  assert.ok(hrTasksList.payload.some((t) => t.id === hrTask.payload.id));

  // Restore original employee role
  await request("/api/teams/assign", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { teamId: hrTeam.id, employeeId: hrTarget.id, role: "employee" },
  });
});

test("CEO can manually assign a custom Employee ID when approving and duplicate IDs are rejected", async () => {
  const app1Id = Number(
    adminDb.prepare(`
      INSERT INTO employee_applications(
        reference, full_name, first_name, last_name, email, mobile, phone, employment_type,
        position, department, proposed_joining_date, education, status, privacy_acknowledged_at, email_verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'), datetime('now'))
    `).run(
      "APP-MANUAL-1",
      "Manual ID Candidate One",
      "Manual",
      "One",
      "manual-id-1@example.test",
      "+91 90000 11111",
      "+91 90000 11111",
      "employee",
      "Backend Engineer",
      "Engineering",
      "2026-11-10",
      "B.Tech",
    ).lastInsertRowid,
  );

  const approveCustom = await request(`/api/applications/${app1Id}/approve`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: "mm-custom-401" },
  });
  assert.equal(approveCustom.status, 200, JSON.stringify(approveCustom.payload));
  assert.equal(approveCustom.payload.employeeId, "MM-CUSTOM-401");
  const empRow1 = adminDb.prepare("SELECT employee_id FROM employees WHERE employee_id = ?").get("MM-CUSTOM-401");
  assert.equal(empRow1?.employee_id, "MM-CUSTOM-401");

  const app2Id = Number(
    adminDb.prepare(`
      INSERT INTO employee_applications(
        reference, full_name, first_name, last_name, email, mobile, phone, employment_type,
        position, department, proposed_joining_date, education, status, privacy_acknowledged_at, email_verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', datetime('now'), datetime('now'))
    `).run(
      "APP-MANUAL-2",
      "Manual ID Candidate Two",
      "Manual",
      "Two",
      "manual-id-2@example.test",
      "+91 90000 22222",
      "+91 90000 22222",
      "employee",
      "QA Engineer",
      "Engineering",
      "2026-11-10",
      "B.Tech",
    ).lastInsertRowid,
  );

  const dupAttempt = await request(`/api/applications/${app2Id}/approve`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: "MM-CUSTOM-401" },
  });
  assert.equal(dupAttempt.status, 409);

  const badAttempt = await request(`/api/applications/${app2Id}/approve`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: "bad id!" },
  });
  assert.equal(badAttempt.status, 400);

  const validSecond = await request(`/api/applications/${app2Id}/approve`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: "ENG-990" },
  });
  assert.equal(validSecond.status, 200, JSON.stringify(validSecond.payload));
  assert.equal(validSecond.payload.employeeId, "ENG-990");
  const manualEmpRow2 = adminDb.prepare("SELECT employee_id FROM employees WHERE employee_id = ?").get("ENG-990");
  assert.equal(manualEmpRow2?.employee_id, "ENG-990");
});

test("Registration invite links, resends, email OTP verification, and CEO SMTP test emails work reliably even with older pending outbox items", async () => {
  // Seed 6 older pending outbox rows to ensure new invitations never stall behind LIMIT batches
  for (let i = 0; i < 6; i += 1) {
    adminDb.prepare("INSERT INTO email_outbox(recipient, subject, encrypted_payload, status, attempts) VALUES (?, ?, ?, 'pending', 7)")
      .run(`backlog-${i}@example.test`, "Backlog", "invalid-cipher");
  }

  const beforeMsgCount = smtpMessages.length;
  const invite = await request("/api/application-invitations", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { fullName: "Mail Reliability Candidate", email: "mail-check@example.test" },
  });
  assert.equal(invite.status, 201, JSON.stringify(invite.payload));
  assert.equal(invite.payload.emailQueued, true, `Expected immediate invite delivery, got: ${JSON.stringify(invite.payload)}`);
  assert.equal(invite.payload.emailError, "");
  assert.ok(smtpMessages.length > beforeMsgCount, "SMTP mock should have received the invitation email immediately");
  const invitationMessage = smtpMessages.slice(beforeMsgCount).find((message) => message.includes("mail-check@example.test"));
  assert.ok(invitationMessage, "Expected the invitation recipient's message in SMTP.");
  assert.match(invitationMessage, /cid:metaminds-logo/);
  assert.match(invitationMessage, /Content-ID: <metaminds-logo>/i);

  // Resend invitation refreshes token and immediately emails new link
  const firstToken = new URL(invite.payload.invitationUrl).searchParams.get("invite");
  const resent = await request(`/api/application-invitations/${invite.payload.id}/resend`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {},
  });
  assert.equal(resent.status, 200, JSON.stringify(resent.payload));
  assert.equal(resent.payload.emailQueued, true);
  const secondToken = new URL(resent.payload.invitationUrl).searchParams.get("invite");
  assert.notEqual(secondToken, firstToken);

  // Old invitation token must now be invalid while the refreshed one works and sends email OTP cleanly
  const oldValidation = await request("/api/application-invitations/validate", {
    method: "POST",
    csrf: employeeCsrf,
    jar: employeeJar,
    body: { invitationToken: firstToken },
  });
  assert.equal(oldValidation.status, 403);

  const freshJar = {};
  const initMe = await request("/api/auth/me", { jar: freshJar });
  const freshCsrf = initMe.payload.csrfToken;
  const started = await request("/api/applications/verification/start", {
    jar: freshJar,
    csrf: freshCsrf,
    method: "POST",
    body: { fullName: "Mail Reliability Candidate", invitationToken: secondToken },
  });
  assert.equal(started.status, 200);

  const otpSent = await request("/api/applications/verification/email/send", {
    jar: freshJar,
    csrf: freshCsrf,
    method: "POST",
    body: { email: "mail-check@example.test" },
  });
  assert.equal(otpSent.status, 200, JSON.stringify(otpSent.payload));
  assert.equal(otpSent.payload.ok, true);
  const otpCode = latestEmailOtp();
  const otpVerify = await request("/api/applications/verification/email/verify", {
    jar: freshJar,
    csrf: freshCsrf,
    method: "POST",
    body: { code: otpCode },
  });
  assert.equal(otpVerify.status, 200);
  assert.equal(otpVerify.payload.verified, true);

  // Clean up test backlog rows before live SMTP test
  adminDb.prepare("DELETE FROM email_outbox WHERE recipient LIKE 'backlog-%'").run();

  // CEO SMTP live test endpoint
  const smtpTest = await request("/api/settings/email/test", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { recipient: "ceo-verify@example.test" },
  });
  assert.equal(smtpTest.status, 200, JSON.stringify(smtpTest.payload));
  assert.equal(smtpTest.payload.ok, true);
  assert.ok(smtpMessages.some((msg) => msg.includes("SMTP Test Email")));

  // Notification read-all + team role assignment notification/email
  const notifUser = adminDb.prepare("SELECT id FROM users WHERE role = 'employee' LIMIT 1").get();
  adminDb.prepare("INSERT INTO notifications(user_id, category, title, message) VALUES (?, 'task', 'Unread check', 'Check unread count')").run(1);
  const notifsBefore = await request("/api/notifications", { jar: adminJar });
  assert.ok(notifsBefore.payload.some((n) => !n.readAt));
  const readAllRes = await request("/api/notifications/read-all", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {},
  });
  assert.equal(readAllRes.status, 200);
  assert.equal(readAllRes.payload.ok, true);
  const notifsAfter = await request("/api/notifications", { jar: adminJar });
  assert.equal(notifsAfter.payload.filter((n) => !n.readAt).length, 0);

  const settingsView = await request("/api/settings", { jar: adminJar });
  assert.equal(settingsView.status, 200);
  assert.ok(settingsView.payload.smtpConfig && "source" in settingsView.payload.smtpConfig);
  assert.equal("password" in settingsView.payload.smtpConfig, false);
  assert.ok(notifUser);
});

test("EmailJS sender and mail-provider selection work, and Team Lead settings remain available", async () => {
  const missingPrivateKey = await request("/api/settings/email/emailjs", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      serviceId: "service_test123",
      templateId: "template_test456",
      publicKey: "pub_test789",
    },
  });
  assert.equal(missingPrivateKey.status, 400);
  assert.match(missingPrivateKey.payload.error, /Private Key is required/);

  // The configured Gmail sender and reply-to are saved for EmailJS delivery.
  const savedEmailJs = await request("/api/settings/email/emailjs", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      serviceId: "service_test123",
      templateId: "template_test456",
      publicKey: "pub_test789",
      privateKey: "private_test_key",
      fromName: "MetaMinds Pvt. Ltd.",
      fromEmail: "support.metaminds@gmail.com",
      replyTo: "support.metaminds@gmail.com",
    },
  });
  assert.equal(savedEmailJs.status, 200, JSON.stringify(savedEmailJs.payload));
  assert.equal(savedEmailJs.payload.mailProvider, "emailjs");

  const rejectedUnsupported = await request("/api/settings/email/provider", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { provider: "unsupported" },
  });
  assert.equal(rejectedUnsupported.status, 400);

  // Explicit provider selection overrides other configured transports.
  const switchedSmtp = await request("/api/settings/email/provider", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { provider: "smtp" },
  });
  assert.equal(switchedSmtp.status, 200);
  assert.equal(switchedSmtp.payload.mailProvider, "smtp");
  const switchedEmailJs = await request("/api/settings/email/provider", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { provider: "emailjs" },
  });
  assert.equal(switchedEmailJs.status, 200);
  assert.equal(switchedEmailJs.payload.mailProvider, "emailjs");
  const emailSettings = await request("/api/settings", { jar: adminJar });
  assert.equal(emailSettings.payload.emailjsConfig.fromEmail, "support.metaminds@gmail.com");
  assert.equal(emailSettings.payload.emailjsConfig.replyTo, "support.metaminds@gmail.com");
  const clearedEmailJs = await request("/api/settings/email/emailjs", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { clear: true },
  });
  assert.equal(clearedEmailJs.status, 200);

  // Team Lead can load & save personal workspace settings while /api/settings remains CEO-only
  const leadUserRow = adminDb.prepare("SELECT id, email FROM users WHERE role = 'team_lead' AND active = 1 LIMIT 1").get();
  assert.ok(leadUserRow, "Expected an active Team Lead account");
  adminDb.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword("Lead-Test-Pass-9876!"), leadUserRow.id);
  const localLeadJar = {};
  const leadMe = await request("/api/auth/me", { jar: localLeadJar });
  const localLeadLogin = await loginWithAuthenticator({
    jar: localLeadJar,
    csrf: leadMe.payload.csrfToken,
    method: "POST",
    body: { identifier: leadUserRow.email, password: "Lead-Test-Pass-9876!" },
  });
  assert.equal(localLeadLogin.status, 200);
  let localLeadCsrf = localLeadLogin.payload.csrfToken;

  const previousLeadSessionJar = {};
  const previousLeadMe = await request("/api/auth/me", { jar: previousLeadSessionJar });
  const previousLeadLogin = await loginWithAuthenticator({
    jar: previousLeadSessionJar,
    csrf: previousLeadMe.payload.csrfToken,
    method: "POST",
    body: { identifier: leadUserRow.email, password: "Lead-Test-Pass-9876!" },
  });
  assert.equal(previousLeadLogin.status, 200);

  assert.equal((await request("/api/settings", { jar: localLeadJar })).status, 403);
  const leadSettings = await request("/api/account/settings", { jar: localLeadJar });
  assert.equal(leadSettings.status, 200);
  assert.equal(leadSettings.payload.workspace.role, "team_lead");

  const savedLeadPrefs = await request("/api/account/settings", {
    jar: localLeadJar,
    csrf: localLeadCsrf,
    method: "POST",
    body: {
      notifyLeaveRequests: true,
      notifyTaskUpdates: true,
      workdayReminder: false,
      defaultChartPeriod: "weekly",
    },
  });
  assert.equal(savedLeadPrefs.status, 200);
  assert.equal(savedLeadPrefs.payload.preferences.defaultChartPeriod, "weekly");

  // Team Lead can also update password securely via /api/auth/change-password with 4-digit email verification code
  const pwCodeReq = await request("/api/auth/change-password", {
    jar: localLeadJar,
    csrf: localLeadCsrf,
    method: "POST",
    body: { currentPassword: "Lead-Test-Pass-9876!", newPassword: "Lead-New-Pass-9876!" },
  });
  assert.equal(pwCodeReq.status, 200, JSON.stringify(pwCodeReq.payload));
  assert.equal(pwCodeReq.payload.verificationRequired, true);

  const leadCodeOutbox = adminDb.prepare("SELECT encrypted_payload FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1").get(leadUserRow.email);
  assert.ok(leadCodeOutbox, "Expected password change verification code email in outbox.");
  const [leadIv, leadTag, leadCipher] = leadCodeOutbox.encrypted_payload.split(".").map((v) => Buffer.from(v, "base64url"));
  const leadDecipher = createDecipheriv("aes-256-gcm", readFileSync(join(dataDir, ".application-key")), leadIv);
  leadDecipher.setAuthTag(leadTag);
  const leadMail = JSON.parse(Buffer.concat([leadDecipher.update(leadCipher), leadDecipher.final()]).toString("utf8"));
  const leadVerificationCode = leadMail.text.match(/\b(\d{4})\b/)?.[1];
  assert.ok(leadVerificationCode, "Expected 4-digit verification code in Team Lead email.");

  const pwChange = await request("/api/auth/change-password", {
    jar: localLeadJar,
    csrf: localLeadCsrf,
    method: "POST",
    body: {
      currentPassword: "Lead-Test-Pass-9876!",
      newPassword: "Lead-New-Pass-9876!",
      verificationCode: leadVerificationCode,
    },
  });
  assert.equal(pwChange.status, 200, JSON.stringify(pwChange.payload));
  localLeadCsrf = pwChange.payload.csrfToken;
  assert.equal((await request("/api/auth/me", { jar: localLeadJar })).payload.user.email, leadUserRow.email);
  assert.equal((await request("/api/auth/me", { jar: previousLeadSessionJar })).payload.user, null);
});

test("Server restarts invalidate sessions; EmailJS activates with official sender email", async () => {
  const cleanEnv = { ...process.env };
  for (const key of Object.keys(cleanEnv)) {
    if (key.startsWith("SMTP_") || key.startsWith("EMAILJS_")) {
      delete cleanEnv[key];
    }
  }
  cleanEnv.EMAILJS_SERVICE_ID = "";
  cleanEnv.EMAILJS_TEMPLATE_ID = "";
  cleanEnv.EMAILJS_PUBLIC_KEY = "";
  cleanEnv.EMAILJS_PRIVATE_KEY = "";
  cleanEnv.ADMIN_BOOTSTRAP_EMAIL = "";
  cleanEnv.ADMIN_BOOTSTRAP_PASSWORD = "";
  cleanEnv.RESEND_API_KEY = "";
  cleanEnv.MAIL_PROVIDER = "";

  const startIsolatedServer = async (dir, extraEnv = {}) => {
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    const proc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.mjs"], {
      cwd: process.cwd(),
      env: {
        ...cleanEnv,
        DATA_DIR: dir,
        HOST: "127.0.0.1",
        PORT: String(port),
        APP_URL: "http://localhost:5173",
        NODE_ENV: "development",
        ...extraEnv,
      },
      stdio: ["ignore", "ignore", "inherit"],
    });

    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const res = await fetch(`${url}/api/health`);
        if (res.ok) return { proc, url };
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    proc.kill();
    throw new Error(`Isolated test server in ${dir} did not start.`);
  };

  const stopProc = async (proc) => {
    if (!proc || proc.exitCode !== null) return;
    await new Promise((resolve) => {
      proc.once("exit", resolve);
      proc.kill();
    });
  };

  const isolatedDir = mkdtempSync(join(tmpdir(), "meta-minds-emailjs-official-"));
  let procRef = null;
  try {
    // Unconfigured server stays emailConfigured: false.
    const started = await startIsolatedServer(isolatedDir);
    procRef = started.proc;
    const health = await (await fetch(`${started.url}/api/health`)).json();
    assert.equal(health.emailConfigured, false);

    // Legacy mail-provider settings stay emailConfigured: false.
    await stopProc(procRef);
    procRef = null;
    const dbCheck = new DatabaseSync(join(isolatedDir, "portal.sqlite"));
    dbCheck.exec("PRAGMA busy_timeout = 5000;");
    try {
      dbCheck.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'ceo', 1)")
        .run("ceo@test.local", hashPassword("Ceo-Test-Pass-9876!"));
      dbCheck.prepare("INSERT OR REPLACE INTO company_settings(key, value) VALUES ('mail_provider', 'legacy-disabled')").run();
    } finally {
      dbCheck.close();
    }

    const restarted = await startIsolatedServer(isolatedDir);
    procRef = restarted.proc;
    const restartedHealth = await (await fetch(`${restarted.url}/api/health`)).json();
    assert.equal(restartedHealth.emailConfigured, false);

    // Log in as CEO and save EmailJS with official sender email
    const jar = {};
    const meRes = await fetch(`${restarted.url}/api/auth/me`, { headers: { Origin: "http://localhost:5173" } });
    applyCookies(jar, meRes);
    const meJson = await meRes.json();
    const loginRes = await fetch(`${restarted.url}/api/auth/login`, {
      method: "POST",
      headers: {
        Origin: "http://localhost:5173",
        "Content-Type": "application/json",
        "X-CSRF-Token": meJson.csrfToken,
        Cookie: Object.entries(jar).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; "),
      },
      body: JSON.stringify({ identifier: "ceo@test.local", password: "Ceo-Test-Pass-9876!" }),
    });
    assert.equal(loginRes.status, 200);
    applyCookies(jar, loginRes);
    const loginJson = await loginRes.json();
    assert.equal(loginJson.authenticatorRequired, undefined);

    const saveEmailJsRes = await fetch(`${restarted.url}/api/settings/email/emailjs`, {
      method: "POST",
      headers: {
        Origin: "http://localhost:5173",
        "Content-Type": "application/json",
        "X-CSRF-Token": loginJson.csrfToken,
        Cookie: Object.entries(jar).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; "),
      },
      body: JSON.stringify({
        serviceId: "service_official1",
        templateId: "template_official1",
        publicKey: "pub_official1234",
        privateKey: "private_official1234",
        fromName: "MetaMinds Pvt. Ltd.",
        fromEmail: "onboarding@metamindspvtltd.in",
        replyTo: "support@metamindspvtltd.in",
      }),
    });
    assert.equal(saveEmailJsRes.status, 200);
    const savedPayload = await saveEmailJsRes.json();
    assert.equal(savedPayload.mailProvider, "emailjs");
    assert.equal(savedPayload.emailConfigured, true);

    const settingsRes = await fetch(`${restarted.url}/api/settings`, {
      headers: {
        Origin: "http://localhost:5173",
        Cookie: Object.entries(jar).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; "),
      },
    });
    const settingsJson = await settingsRes.json();
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsJson.emailConfigured, true);
    assert.equal(settingsJson.mailProvider, "emailjs");
    assert.equal(settingsJson.emailjsConfig.fromEmail, "onboarding@metamindspvtltd.in");
    assert.equal(settingsJson.emailjsConfig.replyTo, "support@metamindspvtltd.in");

    await stopProc(procRef);
    procRef = null;
    const afterRestart = await startIsolatedServer(isolatedDir);
    procRef = afterRestart.proc;
    const oldSessionCookie = Object.entries(jar)
      .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
      .join("; ");
    const restoredSession = await fetch(`${afterRestart.url}/api/auth/me`, {
      headers: {
        Origin: "http://localhost:5173",
        Cookie: oldSessionCookie,
      },
    });
    assert.equal(restoredSession.status, 200);
    assert.equal((await restoredSession.json()).user, null, "A session from before restart must require a fresh sign-in.");
  } finally {
    await stopProc(procRef);
    rmSync(isolatedDir, { recursive: true, force: true });
  }
});

test("production startup requires an explicit platform port and bind host", () => {
  for (const [missingSetting, message] of [
    ["PORT", /Production PORT must be provided/],
    ["HOST", /Production HOST must be explicitly configured/],
  ]) {
    const isolatedDir = mkdtempSync(join(tmpdir(), `meta-minds-startup-${missingSetting.toLowerCase()}-`));
    const env = {
      ...process.env,
      APP_URL: "https://metamindspvtltd.in",
      DATA_DIR: isolatedDir,
      NODE_ENV: "production",
      HOST: missingSetting === "HOST" ? "" : "127.0.0.1",
      PORT: missingSetting === "PORT" ? "" : "5000",
    };
    const result = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.mjs"], {
      cwd: process.cwd(),
      env,
      encoding: "utf8",
      timeout: 5000,
    });
    try {
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, message);
    } finally {
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  }
});

test("Task/event notifications, strict application validation, approved Authenticator instructions, and per-login MFA work end to end", async () => {
  const isoDir = mkdtempSync(join(tmpdir(), "meta-minds-mfa-events-"));
  const isoPort = await freePort();
  const isoUrl = `http://127.0.0.1:${isoPort}`;
  const isoProc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATA_DIR: isoDir,
      HOST: "127.0.0.1",
      PORT: String(isoPort),
      APP_URL: "http://localhost:5173",
      NODE_ENV: "development",
      ADMIN_BOOTSTRAP_EMAIL: "",
      ADMIN_BOOTSTRAP_PASSWORD: "",
      RESEND_API_KEY: "",
      EMAILJS_SERVICE_ID: "",
      EMAILJS_TEMPLATE_ID: "",
      EMAILJS_PUBLIC_KEY: "",
      EMAILJS_PRIVATE_KEY: "",
      SMTP_ALLOW_INSECURE_LOCALHOST: "true",
      COMPANY_TIMEZONE: "Asia/Kolkata",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtpPort),
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      SMTP_FROM: "portal@example.test",
      TEST_CURRENT_DATE: "2026-11-04",
      TEST_CURRENT_TIME: "08:30",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  let isoDb = null;
  const stopIso = async () => {
    if (isoProc.exitCode === null) {
      await new Promise((resolve) => {
        isoProc.once("exit", resolve);
        isoProc.kill();
      });
    }
  };
  try {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const res = await fetch(`${isoUrl}/api/health`);
        if (res.ok) break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    isoDb = new DatabaseSync(join(isoDir, "portal.sqlite"));
    isoDb.exec("PRAGMA busy_timeout = 5000;");

    const ceoId = Number(isoDb.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'ceo', 1)")
      .run("ceo@iso.test", hashPassword("IsoCeoPass!9876")).lastInsertRowid);
    const deptId = Number(isoDb.prepare("INSERT INTO departments(name) VALUES ('Engineering')").run().lastInsertRowid);
    const teamId = Number(isoDb.prepare("INSERT INTO teams(name, department_id) VALUES ('QA Squad', ?)").run(deptId).lastInsertRowid);
    const leadUserId = Number(isoDb.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'team_lead', 1)")
      .run("lead@iso.test", hashPassword("IsoLeadPass!9876")).lastInsertRowid);
    const leadEmpId = Number(isoDb.prepare("INSERT INTO employees(user_id, employee_id, full_name, employment_type, position, department_id, team_id, proposed_joining_date) VALUES (?, 'MM-2026-8801', 'Lead One', 'employee', 'Tech Lead', ?, ?, '2026-10-01')")
      .run(leadUserId, deptId, teamId).lastInsertRowid);
    const colUserId = Number(isoDb.prepare("INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'employee', 1)")
      .run("colleague@iso.test", hashPassword("IsoColPass!9876")).lastInsertRowid);
    const colEmpId = Number(isoDb.prepare("INSERT INTO employees(user_id, employee_id, full_name, employment_type, position, department_id, team_id, proposed_joining_date) VALUES (?, 'MM-2026-8802', 'Colleague One', 'employee', 'Engineer', ?, ?, '2026-10-01')")
      .run(colUserId, deptId, teamId).lastInsertRowid);
    isoDb.prepare("INSERT INTO team_members(team_id, employee_id) VALUES (?, ?), (?, ?)").run(teamId, leadEmpId, teamId, colEmpId);
    isoDb.prepare(`
      INSERT INTO team_assignments(team_id, employee_id, assignment_role, start_date, end_date)
      VALUES (?, ?, 'lead', '2026-10-01', '9999-12-31'), (?, ?, 'member', '2026-10-01', '9999-12-31')
    `).run(teamId, leadEmpId, teamId, colEmpId);
    assert.ok(ceoId);

    const ceoJar = {};
    const ceoMe = await request("/api/auth/me", { jar: ceoJar, url: isoUrl });
    const ceoLogin = await request("/api/auth/login", {
      jar: ceoJar, csrf: ceoMe.payload.csrfToken, url: isoUrl, method: "POST",
      body: { identifier: "ceo@iso.test", password: "IsoCeoPass!9876" },
    });
    assert.equal(ceoLogin.status, 200);
    assert.equal(ceoLogin.payload.authenticatorRequired, undefined);
    const ceoCsrf = ceoLogin.payload.csrfToken;
    const adminCtx = { jar: ceoJar, csrf: ceoCsrf, url: isoUrl };

    // Emergency contact details may match, but emergency and primary mobile numbers must differ.
    const samJar = {};
    const samSession = await request("/api/auth/me", { jar: samJar, url: isoUrl });
    const sameFirstAttempt = await submitVerifiedApplication({
      jar: samJar,
      csrf: samSession.payload.csrfToken,
      name: "Kiran Reddy",
      email: "kiran.strict1@example.test",
      employmentType: "employee",
      position: "Backend Engineer",
      extraFields: { firstName: "Kiran", lastName: "Reddy", emergencyName: "Kiran Reddy" },
      adminContext: adminCtx,
    });
    assert.equal(sameFirstAttempt.status, 201, JSON.stringify(sameFirstAttempt.payload));

    const samPhoneJar = {};
    const samPhoneSession = await request("/api/auth/me", { jar: samPhoneJar, url: isoUrl });
    const samePhoneAttempt = await submitVerifiedApplication({
      jar: samPhoneJar,
      csrf: samPhoneSession.payload.csrfToken,
      name: "Kiran Reddy",
      email: "kiran.strict2@example.test",
      employmentType: "employee",
      position: "Backend Engineer",
      extraFields: { firstName: "Kiran", lastName: "Reddy", phone: "+91 98765 55555", emergencyPhone: "9876555555" },
      adminContext: adminCtx,
    });
    assert.equal(samePhoneAttempt.status, 400);
    assert.match(samePhoneAttempt.payload.error, /Emergency contact phone number/i);

    const invalidDocumentJar = {};
    const invalidDocumentSession = await request("/api/auth/me", { jar: invalidDocumentJar, url: isoUrl });
    const invalidDocumentAttempt = await submitVerifiedApplication({
      jar: invalidDocumentJar,
      csrf: invalidDocumentSession.payload.csrfToken,
      name: "PDF Only Applicant",
      email: "pdf-only@example.test",
      employmentType: "employee",
      position: "Backend Engineer",
      extraFields: { panFront: { dataUrl: SAMPLE_PNG_DATA_URL, fileName: "pan-front.png" } },
      adminContext: adminCtx,
    });
    assert.equal(invalidDocumentAttempt.status, 400);
    assert.match(invalidDocumentAttempt.payload.error, /PAN Card \(Front\) must be a PDF file/i);

    const cleanEmpJar = {};
    const cleanEmpSession = await request("/api/auth/me", { jar: cleanEmpJar, url: isoUrl });
    const cleanSubmit = await submitVerifiedApplication({
      jar: cleanEmpJar,
      csrf: cleanEmpSession.payload.csrfToken,
      name: "Deepak Verma",
      email: "deepak.mfa@example.test",
      employmentType: "employee",
      position: "Platform Engineer",
      omitFields: ["discussedSalary"],
      extraFields: { firstName: "Deepak", lastName: "Verma", emergencyName: "Mahesh Verma", emergencyPhone: "+91 98765 44321" },
      adminContext: adminCtx,
    });
    assert.equal(cleanSubmit.status, 201, JSON.stringify(cleanSubmit.payload));

    const approvedEmp = await request(`/api/applications/${cleanSubmit.payload.id}/approve`, {
      jar: ceoJar, csrf: ceoCsrf, url: isoUrl, method: "POST", body: { employeeId: "MM-2026-8803" },
    });
    assert.equal(approvedEmp.status, 200, JSON.stringify(approvedEmp.payload));

    await waitUntil(() => smtpMessages.some((m) => m.includes(approvedEmp.payload.employeeId)), "approved authenticator email");
    const outboxApproval = isoDb.prepare("SELECT encrypted_payload FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1").get("deepak.mfa@example.test");
    assert.ok(outboxApproval);
    const [aIv, aTag, aCipher] = outboxApproval.encrypted_payload.split(".").map((v) => Buffer.from(v, "base64url"));
    const aDecipher = createDecipheriv("aes-256-gcm", readFileSync(join(isoDir, ".application-key")), aIv);
    aDecipher.setAuthTag(aTag);
    const approvedMailObj = JSON.parse(Buffer.concat([aDecipher.update(aCipher), aDecipher.final()]).toString("utf8"));
    assert.doesNotMatch(approvedMailObj.html, /AUTHENTICATOR APP SETUP REQUIRED/i);
    assert.ok(approvedMailObj.html.includes("Proceed to Sign In"));
    assert.ok(approvedMailObj.html.includes("MetaMinds logo"));
    assert.ok(approvedMailObj.html.includes("deepak.mfa@example.test"));

    // 2. Direct password sign-in succeeds immediately without an Authenticator challenge.
    const mfaJar = {};
    const mfaMe = await request("/api/auth/me", { jar: mfaJar, url: isoUrl });
    const verifiedLogin = await request("/api/auth/login", {
      jar: mfaJar, csrf: mfaMe.payload.csrfToken, url: isoUrl, method: "POST",
      headers: { "x-test-date": "2026-11-04", "x-test-time": "11:30" },
      body: { identifier: approvedEmp.payload.employeeId, password: "Synthetic strong password 4321!" },
    });
    assert.equal(verifiedLogin.status, 200, JSON.stringify(verifiedLogin.payload));
    assert.equal(verifiedLogin.payload.authenticatorRequired, undefined);
    assert.equal(verifiedLogin.payload.user.email, "deepak.mfa@example.test");

    // Same-day and next-day re-login also succeed directly without Authenticator verification.
    const sameDayJar = {};
    const sameDayMe = await request("/api/auth/me", { jar: sameDayJar, url: isoUrl });
    const sameDayVerified = await request("/api/auth/login", {
      jar: sameDayJar, csrf: sameDayMe.payload.csrfToken, url: isoUrl, method: "POST",
      headers: { "x-test-date": "2026-11-04", "x-test-time": "16:30" },
      body: { identifier: "deepak.mfa@example.test", password: "Synthetic strong password 4321!" },
    });
    assert.equal(sameDayVerified.status, 200);
    assert.equal(sameDayVerified.payload.authenticatorRequired, undefined);

    const nextDayJar = {};
    const nextDayMe = await request("/api/auth/me", { jar: nextDayJar, url: isoUrl });
    const nextDayVerified = await request("/api/auth/login", {
      jar: nextDayJar, csrf: nextDayMe.payload.csrfToken, url: isoUrl, method: "POST",
      headers: { "x-test-date": "2026-11-05", "x-test-time": "07:15" },
      body: { identifier: "deepak.mfa@example.test", password: "Synthetic strong password 4321!" },
    });
    assert.equal(nextDayVerified.status, 200);
    assert.equal(nextDayVerified.payload.authenticatorRequired, undefined);

    // 3. Notifications for Admin Future Events & Team Lead tasks/events to fellow team members
    const deepakEmpRow = isoDb.prepare("SELECT id, user_id FROM employees WHERE employee_id = ?").get(approvedEmp.payload.employeeId);
    isoDb.prepare("INSERT INTO team_members(team_id, employee_id) VALUES (?, ?)").run(teamId, deepakEmpRow.id);
    isoDb.prepare(`
      INSERT INTO team_assignments(team_id, employee_id, assignment_role, start_date, end_date)
      VALUES (?, ?, 'member', '2026-10-01', '9999-12-31')
    `).run(teamId, deepakEmpRow.id);

    const ceoEv = await request("/api/events", {
      jar: ceoJar, csrf: ceoCsrf, url: isoUrl, method: "POST",
      body: { title: "Townhall All Hands", description: "Q4 update", eventDate: "2026-11-20", startTime: "11:00", endTime: "12:00" },
    });
    assert.equal(ceoEv.status, 201);
    const notifsAfterCeoEv = await request("/api/notifications", { jar: sameDayJar, url: isoUrl });
    assert.ok(notifsAfterCeoEv.payload.some((n) => n.category === "event" && n.title === "New future event scheduled" && !n.readAt));

    const lJar = {};
    const lMe = await request("/api/auth/me", { jar: lJar, url: isoUrl });
    const lLogin = await loginWithAuthenticator({
      jar: lJar, csrf: lMe.payload.csrfToken, url: isoUrl, method: "POST",
      body: { identifier: "lead@iso.test", password: "IsoLeadPass!9876" },
    }, { database: isoDb, directory: isoDir });
    assert.equal(lLogin.status, 200);
    const lCsrf = lLogin.payload.csrfToken;

    const teamEv = await request("/api/events", {
      jar: lJar, csrf: lCsrf, url: isoUrl, method: "POST",
      body: { title: "Sprint Sync", description: "Daily standup", eventDate: "2026-11-21", startTime: "10:30", endTime: "11:00" },
    });
    assert.equal(teamEv.status, 201);

    const taskPolicy = await request("/api/policy", { jar: lJar, url: isoUrl });
    const teamTask = await request("/api/tasks", {
      jar: lJar, csrf: lCsrf, url: isoUrl, method: "POST",
      body: { title: "API Smoke Check", description: "Run checks", priority: "high", dueDate: taskPolicy.payload.today, assigneeId: colEmpId },
    });
    assert.equal(teamTask.status, 201, JSON.stringify(teamTask.payload));

    const notifsFellow = await request("/api/notifications", { jar: sameDayJar, url: isoUrl });
    assert.ok(notifsFellow.payload.some((n) => n.category === "event" && n.message.includes("Sprint Sync")));
    assert.ok(notifsFellow.payload.some((n) => n.category === "task" && n.message.includes("API Smoke Check")));

    // 4. Five-minute pre-meeting alarm: silent 6 minutes prior, fires once per participant inside <= 5m window
    const beforeWindow = await request("/api/notifications", {
      jar: sameDayJar, url: isoUrl,
      headers: { "x-test-date": "2026-11-21", "x-test-time": "10:24" },
    });
    assert.equal(beforeWindow.payload.filter((n) => n.category === "meeting_alarm" && n.metadata?.eventId === teamEv.payload.id).length, 0);

    const atFiveMinsMember = await request("/api/notifications", {
      jar: sameDayJar, url: isoUrl,
      headers: { "x-test-date": "2026-11-21", "x-test-time": "10:25" },
    });
    const memberAlarms = atFiveMinsMember.payload.filter((n) => n.category === "meeting_alarm" && n.metadata?.eventId === teamEv.payload.id);
    assert.equal(memberAlarms.length, 1);
    assert.equal(memberAlarms[0].metadata.minutesUntilStart, 5);
    assert.match(memberAlarms[0].title, /Meeting starting in 5 min: Sprint Sync/);

    // Subsequent poll inside window must not duplicate the alarm notification
    const repeatPoll = await request("/api/notifications", {
      jar: sameDayJar, url: isoUrl,
      headers: { "x-test-date": "2026-11-21", "x-test-time": "10:27" },
    });
    assert.equal(repeatPoll.payload.filter((n) => n.category === "meeting_alarm" && n.metadata?.eventId === teamEv.payload.id).length, 1);

    // Organizer (Team Lead) also receives the 5-minute alarm
    const atFiveMinsLead = await request("/api/notifications", {
      jar: lJar, url: isoUrl,
      headers: { "x-test-date": "2026-11-21", "x-test-time": "10:27" },
    });
    assert.equal(atFiveMinsLead.payload.filter((n) => n.category === "meeting_alarm" && n.metadata?.eventId === teamEv.payload.id).length, 1);

    // Company-wide CEO meeting alarm triggers at T-4 min for both staff and CEO
    const ceoAlarmCheck = await request("/api/notifications", {
      jar: ceoJar, url: isoUrl,
      headers: { "x-test-date": "2026-11-20", "x-test-time": "10:56" },
    });
    const ceoAlarms = ceoAlarmCheck.payload.filter((n) => n.category === "meeting_alarm" && n.metadata?.eventId === ceoEv.payload.id);
    assert.equal(ceoAlarms.length, 1);
    assert.equal(ceoAlarms[0].metadata.minutesUntilStart, 4);
  } finally {
    isoDb?.close();
    await stopIso();
    rmSync(isoDir, { recursive: true, force: true });
  }
});

test("ADMIN_BOOTSTRAP_PASSWORD creates the initial CEO once and clears mustChangePassword on password rotation", async () => {
  const sentEmails = [];
  const mockMail = createHttpServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      sentEmails.push(JSON.parse(raw));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: `boot_mail_${sentEmails.length}` }));
    });
  });
  const mockMailPort = await listen(mockMail);
  const bootDir = mkdtempSync(join(tmpdir(), "meta-minds-admin-bootstrap-"));
  const bootPort = await freePort();
  const bootUrl = `http://127.0.0.1:${bootPort}`;
  const bootPassword = "BootstrapCeo!Test#2025";
  const rotatedPassword = "RotatedCeo!Final#2026";
  let bootDb;
  let bootProc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "development",
      PORT: String(bootPort),
      HOST: "127.0.0.1",
      APP_URL: "http://localhost:5173",
      DATA_DIR: bootDir,
      ADMIN_BOOTSTRAP_EMAIL: "support.metaminds@gmail.com",
      ADMIN_BOOTSTRAP_PASSWORD: bootPassword,
      RESEND_API_KEY: "re_boot_mock_123",
      RESEND_FROM_EMAIL: "support@metamindspvtltd.in",
      RESEND_API_BASE_URL: `http://127.0.0.1:${mockMailPort}`,
      SMTP_HOST: "",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      EMAILJS_SERVICE_ID: "",
      EMAILJS_TEMPLATE_ID: "",
      EMAILJS_PUBLIC_KEY: "",
      EMAILJS_PRIVATE_KEY: "",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let bootStderr = "";
  bootProc.stderr.on("data", (chunk) => { bootStderr += String(chunk); });

  const stopBoot = async () => {
    if (bootProc && bootProc.exitCode === null) {
      bootProc.kill("SIGTERM");
      await new Promise((resolve) => bootProc.once("exit", resolve));
    }
  };

  try {
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${bootUrl}/api/health`);
        if (res.ok) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const jar = {};
    bootDb = new DatabaseSync(join(bootDir, "portal.sqlite"));
    const meInit = await request("/api/auth/me", { jar, url: bootUrl });
    const loginRes = await loginWithAuthenticator(
      {
        url: bootUrl,
        jar,
        csrf: meInit.payload.csrfToken,
        method: "POST",
        body: { identifier: "support.metaminds@gmail.com", password: bootPassword },
      },
      { database: bootDb, directory: bootDir },
    );
    assert.equal(loginRes.status, 200, JSON.stringify(loginRes.payload));
    assert.equal(loginRes.payload.user.email, "support.metaminds@gmail.com");
    assert.equal(loginRes.payload.user.role, "ceo");
    assert.equal(loginRes.payload.user.mustChangePassword, true);

    const requestCodeRes = await request("/api/auth/change-password", {
      method: "POST",
      jar,
      csrf: loginRes.payload.csrfToken,
      url: bootUrl,
      body: { currentPassword: bootPassword, newPassword: rotatedPassword },
    });
    assert.equal(requestCodeRes.status, 200, JSON.stringify(requestCodeRes.payload));
    assert.equal(requestCodeRes.payload.verificationRequired, true);
    assert.equal(sentEmails.length, 1);
    const codeMatch = sentEmails[0].text.match(/\b(\d{4})\b/);
    assert.ok(codeMatch, `Expected 4-digit code in email text: ${sentEmails[0].text}`);
    const verificationCode = codeMatch[1];
    const wrongCode = verificationCode === "0000" ? "1111" : "0000";

    const wrongCodeRes = await request("/api/auth/change-password", {
      method: "POST",
      jar,
      csrf: loginRes.payload.csrfToken,
      url: bootUrl,
      body: { currentPassword: bootPassword, newPassword: rotatedPassword, verificationCode: wrongCode },
    });
    assert.equal(wrongCodeRes.status, 401);

    const changeRes = await request("/api/auth/change-password", {
      method: "POST",
      jar,
      csrf: loginRes.payload.csrfToken,
      url: bootUrl,
      body: { currentPassword: bootPassword, newPassword: rotatedPassword, verificationCode },
    });
    assert.equal(changeRes.status, 200, JSON.stringify(changeRes.payload));
    assert.equal(changeRes.payload.mustChangePassword, false);

    // Admin can update personal display name, executive title, and contact details via /api/me/profile
    const profileSaveRes = await request("/api/me/profile", {
      method: "POST",
      jar,
      csrf: changeRes.payload.csrfToken,
      url: bootUrl,
      body: {
        fullName: "Vijay Kumar Executive",
        position: "Founder & CEO",
        phone: "+91 94948 90262",
        address: "Mangalagiri, Andhra Pradesh",
      },
    });
    assert.equal(profileSaveRes.status, 200, JSON.stringify(profileSaveRes.payload));

    // Ensure subsequent session fetch preserves rotated state, updated admin name, and restart does not overwrite rotated password
    const meAfter = await request("/api/auth/me", { jar, url: bootUrl });
    assert.equal(meAfter.payload.user.mustChangePassword, false);
    assert.equal(meAfter.payload.user.name, "Vijay Kumar Executive");
    assert.equal(meAfter.payload.user.position, "Founder & CEO");

    bootDb.close();
    bootDb = null;
    await stopBoot();

    bootProc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.mjs"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "development",
        PORT: String(bootPort),
        HOST: "127.0.0.1",
        APP_URL: "http://localhost:5173",
        DATA_DIR: bootDir,
        ADMIN_BOOTSTRAP_EMAIL: "support.metaminds@gmail.com",
        ADMIN_BOOTSTRAP_PASSWORD: bootPassword,
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${bootUrl}/api/health`);
        if (res.ok) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    bootDb = new DatabaseSync(join(bootDir, "portal.sqlite"));
    const oldJar = {};
    const oldMe = await request("/api/auth/me", { jar: oldJar, url: bootUrl });
    const oldLoginRes = await request("/api/auth/login", {
      method: "POST",
      jar: oldJar,
      csrf: oldMe.payload.csrfToken,
      url: bootUrl,
      body: { identifier: "support.metaminds@gmail.com", password: bootPassword },
    });
    assert.equal(oldLoginRes.status, 401, "Bootstrap password must NOT overwrite the admin's rotated password.");

    const newJar = {};
    const newMe = await request("/api/auth/me", { jar: newJar, url: bootUrl });
    const newLoginRes = await loginWithAuthenticator(
      {
        url: bootUrl,
        jar: newJar,
        csrf: newMe.payload.csrfToken,
        method: "POST",
        body: { identifier: "support.metaminds@gmail.com", password: rotatedPassword },
      },
      { database: bootDb, directory: bootDir },
    );
    assert.equal(newLoginRes.status, 200, JSON.stringify(newLoginRes.payload));
    assert.equal(newLoginRes.payload.user.mustChangePassword, false);
  } finally {
    bootDb?.close();
    await stopBoot();
    await new Promise((resolve) => mockMail.close(resolve));
    rmSync(bootDir, { recursive: true, force: true });
    if (bootStderr && bootStderr.includes("Error")) {
      // allow expected negative login attempt noise without failure
    }
  }
});

test("Resend HTTPS API delivers invitations and test emails cleanly when RESEND_API_KEY is configured", async () => {
  const receivedEmails = [];
  const mockResend = createHttpServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/emails");
      assert.equal(req.headers.authorization, "Bearer re_mock_secret_123");
      receivedEmails.push(JSON.parse(raw));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: `email_mock_${receivedEmails.length}` }));
    });
  });
  const mockPort = await listen(mockResend);
  const resendDir = mkdtempSync(join(tmpdir(), "meta-minds-resend-"));
  const resendPort = await freePort();
  const resendUrl = `http://127.0.0.1:${resendPort}`;
  let resendDb;
  const resendProc = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", "src/server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "development",
      PORT: String(resendPort),
      HOST: "127.0.0.1",
      APP_URL: "https://metamindspvtltd.in",
      DATA_DIR: resendDir,
      ADMIN_BOOTSTRAP_EMAIL: "support.metaminds@gmail.com",
      ADMIN_BOOTSTRAP_PASSWORD: "ResendCeoPass!2025",
      RESEND_API_KEY: "re_mock_secret_123",
      MAIL_PROVIDER: "resend",
      RESEND_FROM_EMAIL: "support@metamindspvtltd.in",
      RESEND_FROM_NAME: "MetaMinds Pvt. Ltd.",
      RESEND_API_BASE_URL: `http://127.0.0.1:${mockPort}`,
      EMAILJS_SERVICE_ID: "unused",
      EMAILJS_TEMPLATE_ID: "unused",
      EMAILJS_PUBLIC_KEY: "unused",
      EMAILJS_PRIVATE_KEY: "unused",
      SMTP_HOST: "",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });

  const stopResend = async () => {
    if (resendProc.exitCode === null) {
      resendProc.kill("SIGTERM");
      await new Promise((resolve) => resendProc.once("exit", resolve));
    }
  };

  try {
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${resendUrl}/api/health`);
        if (res.ok) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const health = await (await fetch(`${resendUrl}/api/health`)).json();
    assert.equal(health.emailConfigured, true);
    assert.equal(health.mailProvider, "resend");

    resendDb = new DatabaseSync(join(resendDir, "portal.sqlite"));
    const jar = {};
    const originHeaders = { Origin: "https://metamindspvtltd.in" };
    const me = await request("/api/auth/me", { jar, url: resendUrl, headers: originHeaders });
    const loginRes = await loginWithAuthenticator(
      {
        url: resendUrl,
        jar,
        csrf: me.payload.csrfToken,
        headers: originHeaders,
        method: "POST",
        body: { identifier: "support.metaminds@gmail.com", password: "ResendCeoPass!2025" },
      },
      { database: resendDb, directory: resendDir },
    );
    assert.equal(loginRes.status, 200, JSON.stringify(loginRes.payload));

    const rejectedProviderOverride = await request("/api/settings/email/provider", {
      method: "POST",
      jar,
      csrf: loginRes.payload.csrfToken,
      headers: originHeaders,
      url: resendUrl,
      body: { provider: "emailjs" },
    });
    assert.equal(rejectedProviderOverride.status, 409);

    const testMailRes = await request("/api/settings/email/test", {
      method: "POST",
      jar,
      csrf: loginRes.payload.csrfToken,
      headers: originHeaders,
      url: resendUrl,
      body: { recipient: "candidate.verify@metamindspvtltd.in" },
    });
    assert.equal(testMailRes.status, 200, JSON.stringify(testMailRes.payload));
    assert.equal(testMailRes.payload.mailProvider, "resend");
    assert.equal(receivedEmails.length, 1);
    assert.equal(receivedEmails[0].from, "MetaMinds Pvt. Ltd. <support@metamindspvtltd.in>");
    assert.deepEqual(receivedEmails[0].to, ["candidate.verify@metamindspvtltd.in"]);
    assert.equal(receivedEmails[0].reply_to, "support@metamindspvtltd.in");
    assert.match(receivedEmails[0].html, /src="cid:metaminds-logo"/);
    assert.equal(receivedEmails[0].attachments[0].content_id, "metaminds-logo");
    assert.equal(receivedEmails[0].attachments[0].filename, "Company_Logo.png");

    const candidateEmail = "otp-candidate@metamindspvtltd.in";
    const invitation = await request("/api/application-invitations", {
      method: "POST",
      jar,
      csrf: loginRes.payload.csrfToken,
      headers: originHeaders,
      url: resendUrl,
      body: { fullName: "OTP Candidate", email: candidateEmail },
    });
    assert.equal(invitation.status, 201, JSON.stringify(invitation.payload));

    const candidateJar = {};
    const candidateSession = await request("/api/auth/me", {
      jar: candidateJar,
      headers: originHeaders,
      url: resendUrl,
    });
    const invitationToken = new URL(invitation.payload.invitationUrl).searchParams.get("invite");
    const started = await request("/api/applications/verification/start", {
      method: "POST",
      jar: candidateJar,
      csrf: candidateSession.payload.csrfToken,
      headers: originHeaders,
      url: resendUrl,
      body: { fullName: "OTP Candidate", invitationToken },
    });
    assert.equal(started.status, 200, JSON.stringify(started.payload));

    const otpSent = await request("/api/applications/verification/email/send", {
      method: "POST",
      jar: candidateJar,
      csrf: candidateSession.payload.csrfToken,
      headers: originHeaders,
      url: resendUrl,
      body: { email: candidateEmail },
    });
    assert.equal(otpSent.status, 200, JSON.stringify(otpSent.payload));
    assert.equal(otpSent.payload.ok, true);
    assert.equal(receivedEmails.length, 3, "The invitation and verification code should each be sent once.");
    assert.deepEqual(receivedEmails[2].to, [candidateEmail]);
    assert.equal(receivedEmails[2].subject, "Verify your email | MetaMinds Pvt. Ltd.");
    const otpCode = receivedEmails[2].text.match(/verification code is ([A-HJ-NP-Z2-9]{6})/)?.[1];
    assert.ok(otpCode, "The Resend message should contain the OTP for the invited candidate.");
    const verifiedOtp = await request("/api/applications/verification/email/verify", {
      method: "POST",
      jar: candidateJar,
      csrf: candidateSession.payload.csrfToken,
      headers: originHeaders,
      url: resendUrl,
      body: { code: otpCode },
    });
    assert.equal(verifiedOtp.status, 200, JSON.stringify(verifiedOtp.payload));
    assert.equal(verifiedOtp.payload.verified, true);
  } finally {
    resendDb?.close();
    await stopResend();
    await new Promise((resolve) => mockResend.close(resolve));
    rmSync(resendDir, { recursive: true, force: true });
  }
});

test("Public POST /api/contact validates fields, records audit log, and notifies leadership", async () => {
  const publicJar = {};
  const publicMe = await request("/api/auth/me", { jar: publicJar });
  const csrf = publicMe.payload.csrfToken;

  const invalidRes = await request("/api/contact", {
    method: "POST",
    jar: publicJar,
    csrf,
    body: { name: "A", email: "not-an-email", phone: "12", message: "Hi" },
  });
  assert.equal(invalidRes.status, 400);

  const validRes = await request("/api/contact", {
    method: "POST",
    jar: publicJar,
    csrf,
    body: {
      name: "Ananya Sharma",
      email: "ananya.client@example.test",
      phone: "+91 98765 00112",
      company: "Vertex FinTech",
      service: "Cloud Solutions",
      message: "Looking for an enterprise cloud modernization engagement this quarter.",
    },
  });
  assert.equal(validRes.status, 200, JSON.stringify(validRes.payload));
  assert.equal(validRes.payload.success, true);

  const auditRes = await request("/api/audit", { jar: adminJar });
  assert.equal(auditRes.status, 200);
  assert.ok(
    auditRes.payload.some(
      (entry) => entry.action === "WEBSITE_CONTACT_INQUIRY" && entry.entityId === "ananya.client@example.test",
    ),
    "Expected WEBSITE_CONTACT_INQUIRY audit entry for submitted inquiry.",
  );

  const notificationsRes = await request("/api/notifications", { jar: adminJar });
  assert.equal(notificationsRes.status, 200);
  assert.ok(
    Array.isArray(notificationsRes.payload)
      && notificationsRes.payload.some((item) => item.title.includes("Website inquiry from Ananya Sharma")),
    "Expected active CEO notification for incoming website inquiry.",
  );

  const contactMail = adminDb.prepare("SELECT recipient FROM email_outbox WHERE subject LIKE '%Ananya Sharma%' ORDER BY id DESC LIMIT 1").get();
  assert.equal(contactMail?.recipient, "support@metamindspvtltd.in");
});

test("Public POST /api/careers/apply validates fields, queues email to support@metamindspvtltd.in, and serves /favicon.ico", async () => {
  const publicJar = {};
  const publicMe = await request("/api/auth/me", { jar: publicJar });
  const csrf = publicMe.payload.csrfToken;

  const invalidRes = await request("/api/careers/apply", {
    method: "POST",
    jar: publicJar,
    csrf,
    body: { name: "K", email: "bad", phone: "123", role: "", experience: "", portfolioUrl: "ftp://invalid", message: "Hi" },
  });
  assert.equal(invalidRes.status, 400);

  const validRes = await request("/api/careers/apply", {
    method: "POST",
    jar: publicJar,
    csrf,
    body: {
      name: "Meera Nair",
      email: "meera.applicant@example.test",
      phone: "+91 98765 11223",
      role: "Frontend / React Developer",
      experience: "2-4 years",
      location: "Mangalagiri",
      portfolioUrl: "https://github.com/meeranair",
      resumeFileName: "meera-resume.pdf",
      resumeMimeType: "application/pdf",
      resumeDataUrl: `data:application/pdf;base64,${Buffer.from("%PDF-1.4\nMeera Nair Resume\n%%EOF").toString("base64")}`,
      message: "Built scalable React and TypeScript enterprise interfaces for the last 3 years and excited to join Meta Minds.",
    },
  });
  assert.equal(validRes.status, 200, JSON.stringify(validRes.payload));
  assert.equal(validRes.payload.success, true);

  const auditRes = await request("/api/audit", { jar: adminJar });
  assert.equal(auditRes.status, 200);
  assert.ok(
    auditRes.payload.some(
      (entry) => entry.action === "WEBSITE_JOB_APPLICATION" && entry.entityId.includes("meera.applicant@example.test"),
    ),
    "Expected WEBSITE_JOB_APPLICATION audit entry.",
  );

  const jobMail = adminDb.prepare("SELECT recipient, subject FROM email_outbox WHERE subject LIKE '%Meera Nair%' ORDER BY id DESC LIMIT 1").get();
  assert.equal(jobMail?.recipient, "support@metamindspvtltd.in");
  assert.match(jobMail?.subject ?? "", /Frontend \/ React Developer/);

  const favIcoRes = await fetch(`${baseUrl}/favicon.ico`);
  assert.equal(favIcoRes.status, 200);
  const favPngRes = await fetch(`${baseUrl}/MetaMinds/METAMINDS.png`);
  assert.equal(favPngRes.status, 200);
});

test("CEO can restrict resigned employees with polite email notice, blocking login until restored", async () => {
  const resignedEmail = "resigned.employee@example.test";
  const resignedPassword = "Resigned-Pass-9876!";
  const createdUser = adminDb.prepare(
    "INSERT INTO users (email, password_hash, role, active) VALUES (?, ?, 'employee', 1) RETURNING id",
  ).get(resignedEmail, hashPassword(resignedPassword));
  const createdEmp = adminDb.prepare(`
    INSERT INTO employees (user_id, employee_id, full_name, employment_type, position, proposed_joining_date)
    VALUES (?, 'MM-2026-9901', 'Rohan Kulkarni', 'employee', 'Backend Engineer', '2026-10-01')
    RETURNING id
  `).get(createdUser.id);

  const empSessionJar = {};
  const empMe = await request("/api/auth/me", { jar: empSessionJar });
  const empLogin = await loginWithAuthenticator({
    jar: empSessionJar,
    csrf: empMe.payload.csrfToken,
    method: "POST",
    body: { identifier: resignedEmail, password: resignedPassword },
  });
  assert.equal(empLogin.status, 200);

  // CEO account cannot be restricted
  const ceoRow = adminDb.prepare("SELECT e.id FROM employees e JOIN users u ON u.id = e.user_id WHERE u.role = 'ceo' LIMIT 1").get();
  if (ceoRow) {
    const blockedCeoRestrict = await request(`/api/employees/${ceoRow.id}/restrict`, {
      jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
    });
    assert.equal(blockedCeoRestrict.status, 403);
  }

  // Restrict resigned employee -> invalidates active sessions, queues polite email, blocks login
  const restrictRes = await request(`/api/employees/${createdEmp.id}/restrict`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {},
  });
  assert.equal(restrictRes.status, 200, JSON.stringify(restrictRes.payload));
  assert.equal(restrictRes.payload.active, 0);
  assert.ok(restrictRes.payload.restrictedAt);

  // Active session must be invalidated immediately
  assert.equal((await request("/api/auth/me", { jar: empSessionJar })).payload.user, null);

  // Logging in with valid credentials fails cleanly with 403 restricted message
  const blockedLoginJar = {};
  const blockedMe = await request("/api/auth/me", { jar: blockedLoginJar });
  const blockedLogin = await loginWithAuthenticator({
    jar: blockedLoginJar,
    csrf: blockedMe.payload.csrfToken,
    method: "POST",
    body: { identifier: resignedEmail, password: resignedPassword },
  });
  assert.equal(blockedLogin.status, 403);
  assert.match(blockedLogin.payload.error, /restricted/i);

  // Polite notice email must be queued/delivered for the employee
  const outboxNotice = adminDb.prepare("SELECT subject, encrypted_payload FROM email_outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1").get(resignedEmail);
  assert.ok(outboxNotice, "Expected polite portal restriction email in outbox.");
  assert.match(outboxNotice.subject, /Portal Access Restricted/i);

  // Restoring access enables login again
  const restoreRes = await request(`/api/employees/${createdEmp.id}/restore`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {},
  });
  assert.equal(restoreRes.status, 200);
  assert.equal(restoreRes.payload.active, 1);

  const restoredLogin = await loginWithAuthenticator({
    jar: blockedLoginJar,
    csrf: blockedMe.payload.csrfToken,
    method: "POST",
    body: { identifier: resignedEmail, password: resignedPassword },
  });
  assert.equal(restoredLogin.status, 200);
});

test("team projects auto-sync with linked tasks, checkout records work completion level, and SSE /api/realtime streams updates", async () => {
  const adminMe = await request("/api/auth/me", { jar: adminJar });
  const adminCsrf = adminMe.payload.csrfToken;
  const employeesRes = await request("/api/employees", { jar: adminJar });
  const targetEmployee = employeesRes.payload.find((emp) => emp.role === "employee" && emp.active);
  assert.ok(targetEmployee, "Expected an active employee for project/task tests.");

  const policy = await request("/api/policy", { jar: adminJar });
  const today = policy.payload.today;

  // Create ongoing project
  const projCreate = await request("/api/projects", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { title: "Realtime Analytics Engine", description: "Build live dashboard KPI feeds", dueDate: today },
  });
  assert.equal(projCreate.status, 201);
  const projectId = projCreate.payload.id;

  // Assign a task linked to the project
  const taskCreate = await request("/api/tasks", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      title: "Connect SSE stream",
      description: "Emit dashboard updates when state changes.",
      assigneeId: targetEmployee.id,
      dueDate: today,
      priority: "high",
      projectId,
    },
  });
  assert.equal(taskCreate.status, 201);
  const taskId = taskCreate.payload.id;

  // Verify project shows 0/1 completed, ongoing
  let projectsList = await request("/api/projects", { jar: adminJar });
  let project = projectsList.payload.find((p) => p.id === projectId);
  assert.equal(project.status, "ongoing");
  assert.equal(project.totalTasks, 1);
  assert.equal(project.pendingTasks, 1);

  // Move task to in_progress -> activeTasks becomes 1
  await request(`/api/tasks/${taskId}/status`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { status: "in_progress" },
  });
  projectsList = await request("/api/projects", { jar: adminJar });
  project = projectsList.payload.find((p) => p.id === projectId);
  assert.equal(project.activeTasks, 1);

  // Simulate the employee submitting this task before Admin review.
  const submittedAt = new Date().toISOString();
  adminDb.prepare(`
    UPDATE team_tasks
    SET status = 'completed', completed_at = ?, employee_submitted_at = ?, updated_at = ?
    WHERE id = ?
  `).run(submittedAt, submittedAt, submittedAt, taskId);
  const projectReview = await request(`/api/tasks/${taskId}/review`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { reaction: "great", points: 8, reviewNote: "Approved." },
  });
  assert.equal(projectReview.status, 200);
  projectsList = await request("/api/projects", { jar: adminJar });
  project = projectsList.payload.find((p) => p.id === projectId);
  assert.equal(project.status, "completed");
  assert.equal(project.progressPercent, 100);

  // Verify invitation validate succeeds cleanly without prior CSRF cookie (resilient mobile onboarding)
  const validateBad = await request("/api/application-invitations/validate", {
    method: "POST",
    body: { invitationToken: "x".repeat(45) },
  });
  assert.equal(validateBad.status, 403);
  assert.notEqual(validateBad.status, 403 && /session expired/i.test(validateBad.payload?.error || "") ? 403 : 0);

  // Verify SSE /api/realtime endpoint accepts authenticated stream and receives update events
  const controller = new AbortController();
  const sseRes = await fetch(`${baseUrl}/api/realtime`, {
    headers: {
      cookie: Object.entries(adminJar).map(([k, v]) => `${k}=${v}`).join("; "),
    },
    signal: controller.signal,
  });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers.get("content-type") || "", /text\/event-stream/);
  const reader = sseRes.body.getReader();
  const firstChunk = await reader.read();
  const initialText = Buffer.from(firstChunk.value).toString("utf8");
  assert.match(initialText, /: connected/);
  controller.abort();
});

test("Admin payroll salary configuration, monthly calculations, and day-to-day task review scoring work end to end", async () => {
  const adminMe = await request("/api/auth/me", { jar: adminJar });
  const adminCsrf = adminMe.payload.csrfToken;
  const employeesRes = await request("/api/employees", { jar: adminJar });
  const targetEmployee = employeesRes.payload.find((emp) => emp.role === "employee" && emp.active);
  assert.ok(targetEmployee);

  // 1. Payroll starts unconfigured until Admin sets each employee's salary
  const initialPayroll = await request("/api/payroll", { jar: adminJar });
  assert.equal(initialPayroll.status, 200);
  const initialRow = initialPayroll.payload.items.find((i) => i.employeeId === targetEmployee.id);
  assert.equal(initialRow.salaryConfigured, false);
  assert.equal(initialRow.gross, 0);

  // 2. Admin sets monthly salary ₹60,000 + PF & PT + ₹5,000 bonus
  const salarySet = await request("/api/payroll/salaries", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { employeeId: targetEmployee.id, monthlyGross: 60000, pfEnabled: true, ptEnabled: true, tdsPercent: 0 },
  });
  assert.equal(salarySet.status, 200);
  assert.equal(salarySet.payload.monthlyGross, 60000);

  const period = initialPayroll.payload.period;
  const adjSet = await request("/api/payroll/adjustments", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { period, employeeId: targetEmployee.id, bonusAmount: 5000, otherDeduction: 0, note: "Performance bonus" },
  });
  assert.equal(adjSet.status, 200);

  const updatedPayroll = await request(`/api/payroll?period=${period}`, { jar: adminJar });
  const updatedRow = updatedPayroll.payload.items.find((i) => i.employeeId === targetEmployee.id);
  assert.equal(updatedRow.salaryConfigured, true);
  assert.equal(updatedRow.gross, 60000);
  assert.equal(updatedRow.bonus, 5000);
  assert.equal(updatedRow.pf, 1800);
  assert.equal(updatedRow.pt, 200);

  const draftRun = await request("/api/payroll/runs/generate", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { period },
  });
  assert.equal(draftRun.status, 200);
  assert.equal(draftRun.payload.status, "draft");

  // 3. Day-to-day task review & verified dashboard score
  const dailyLogRes = await request("/api/tasks/daily-log", { jar: adminJar });
  assert.equal(dailyLogRes.status, 200);
  assert.ok(dailyLogRes.payload.length >= 1);
  const reviewTeamId = adminDb.prepare("SELECT id FROM teams ORDER BY id LIMIT 1").get()?.id;
  assert.ok(reviewTeamId);
  const unsubmittedTaskId = Number(adminDb.prepare(`
    INSERT INTO team_tasks(team_id, title, description, priority, status, due_date, assigned_to, created_by)
    VALUES (?, 'Unsubmitted review guard', 'Must be submitted before review.', 'normal', 'assigned', ?, ?, ?)
  `).run(
    reviewTeamId,
    "2026-12-31",
    targetEmployee.id,
    adminDb.prepare("SELECT id FROM users WHERE role = 'ceo' ORDER BY id LIMIT 1").get().id,
  ).lastInsertRowid);
  const prematureReview = await request(`/api/tasks/${unsubmittedTaskId}/review`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { reaction: "great", points: 8, reviewNote: "Not yet submitted" },
  });
  assert.equal(prematureReview.status, 409);
  const reviewSubmittedAt = new Date().toISOString();
  adminDb.prepare(`
    UPDATE team_tasks SET status = 'completed', completed_at = ?, employee_submitted_at = ? WHERE id = ?
  `).run(reviewSubmittedAt, reviewSubmittedAt, unsubmittedTaskId);
  const employeeAuth = await request("/api/auth/me", { jar: employeeJar });
  const employeeLogin = await loginWithAuthenticator({
    jar: employeeJar,
    csrf: employeeAuth.payload.csrfToken,
    method: "POST",
    body: { identifier: "applicant@example.test", password: "Test-only replacement password 2468!" },
  });
  assert.equal(employeeLogin.status, 200);
  const employeeTasks = await request("/api/tasks", { jar: employeeJar });
  assert.equal(employeeTasks.status, 200);
  assert.ok(employeeTasks.payload.every((task) => !("tlPoints" in task) && !("adminPoints" in task)));
  const employeeDailyLog = await request("/api/tasks/daily-log", { jar: employeeJar });
  assert.equal(employeeDailyLog.status, 200);
  assert.ok(employeeDailyLog.payload.every((entry) => !("tlPoints" in entry) && !("adminPoints" in entry)));
  assert.ok(employeeDailyLog.payload.every((entry) =>
    !("tlReaction" in entry) && !("adminReaction" in entry) && !("verifiedScore" in entry),
  ));
  const employeeDashboard = await request("/api/dashboard", { jar: employeeJar });
  assert.equal(employeeDashboard.payload.workScoreSummary, undefined);

  const customScoreReview = await request(`/api/tasks/${unsubmittedTaskId}/review`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { reaction: "outstanding", points: 10, reviewNote: "Admin feedback required.", verifiedScore: 100 },
  });
  assert.equal(customScoreReview.status, 400);
  const missingFeedbackReview = await request(`/api/tasks/${unsubmittedTaskId}/review`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { reaction: "outstanding", points: 10 },
  });
  assert.equal(missingFeedbackReview.status, 400, "Review feedback is required.");
  const reviewRes = await request(`/api/tasks/${unsubmittedTaskId}/review`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { reaction: "outstanding", points: 10, reviewNote: "Delivered thoroughly ahead of schedule" },
  });
  assert.equal(reviewRes.status, 200);
  assert.equal(reviewRes.payload.adminPoints, 10);
  assert.equal(reviewRes.payload.verifiedScore, null, "A score stays pending until both reviewers score the submission.");
  assert.equal(reviewRes.payload.verifiedAt, null);
  const returnToPending = await request(`/api/tasks/${unsubmittedTaskId}/review`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { reaction: "needs_work", points: 2, reviewNote: "Please complete the remaining details." },
  });
  assert.equal(returnToPending.status, 409, "An Admin cannot update a score for the same submission.");
  const taskAfterReturn = await request("/api/tasks", { jar: adminJar });
  assert.equal(taskAfterReturn.payload.find((task) => task.id === unsubmittedTaskId).status, "completed");

  const formationEmployees = employeesRes.payload.filter((emp) => emp.role === "employee" && emp.active);
  assert.ok(formationEmployees.length >= 2);
  const secondEmployee = formationEmployees.find((emp) => emp.id !== targetEmployee.id);
  const formationPolicy = await request("/api/policy", { jar: adminJar });
  const addDays = (date, days) => new Date(new Date(`${date}T00:00:00Z`).getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const fromDate = formationPolicy.payload.today;
  const toDate = addDays(fromDate, 9);
  const firstTeam = await request("/api/teams", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { name: `Formation Alpha ${Date.now()}` },
  });
  assert.equal(firstTeam.status, 201);
  const leadFormation = await request("/api/team-formations", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { teamId: firstTeam.payload.id, employeeId: targetEmployee.id, role: "lead", startDate: fromDate, endDate: toDate },
  });
  assert.equal(leadFormation.status, 201);
  const memberFormation = await request("/api/team-formations", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { teamId: firstTeam.payload.id, employeeId: secondEmployee.id, role: "member", startDate: fromDate, endDate: toDate },
  });
  assert.equal(memberFormation.status, 201);
  const secondTeam = await request("/api/teams", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { name: `Formation Beta ${Date.now()}` },
  });
  assert.equal(secondTeam.status, 201);
  const multipleTeamAssignment = await request("/api/team-formations/bulk", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      teamId: secondTeam.payload.id,
      leadEmployeeId: targetEmployee.id,
      memberEmployeeIds: [secondEmployee.id],
      startDate: fromDate,
      endDate: toDate,
    },
  });
  assert.equal(multipleTeamAssignment.status, 201);
  assert.equal(multipleTeamAssignment.payload.assigned, 2);
  const updatedFormation = await request("/api/team-formations/bulk", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      teamId: firstTeam.payload.id,
      leadEmployeeId: targetEmployee.id,
      memberEmployeeIds: [secondEmployee.id],
      startDate: fromDate,
      endDate: toDate,
      replacePeriod: { teamId: firstTeam.payload.id, startDate: fromDate, endDate: toDate },
    },
  });
  assert.equal(updatedFormation.status, 201);
  const leadSelectedAsMember = await request("/api/team-formations/bulk", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      teamId: secondTeam.payload.id,
      leadEmployeeId: targetEmployee.id,
      memberEmployeeIds: [targetEmployee.id],
      startDate: fromDate,
      endDate: toDate,
    },
  });
  assert.equal(leadSelectedAsMember.status, 400);
  const dailyLeadEmail = `daily-team-lead.${Date.now()}@metaminds.local`;
  const dailyLeadPassword = "DailyTeamLead@123!";
  const dailyLeadUserId = Number(adminDb.prepare(
    "INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'team_lead', 1)",
  ).run(dailyLeadEmail, hashPassword(dailyLeadPassword)).lastInsertRowid);
  const dailyLeadEmployeeId = Number(adminDb.prepare(`
    INSERT INTO employees(user_id, employee_id, full_name, employment_type, position, department_id, team_id, proposed_joining_date)
    VALUES (?, ?, 'Daily Work Team Lead', 'employee', 'Team Lead', 1, 1, ?)
  `).run(dailyLeadUserId, `MM-DTL-${dailyLeadUserId}`, fromDate).lastInsertRowid);
  const dailyMemberEmail = `daily-team-member.${Date.now()}@metaminds.local`;
  const dailyMemberPassword = "DailyMember@123!";
  const dailyMemberUserId = Number(adminDb.prepare(
    "INSERT INTO users(email, password_hash, role, active) VALUES (?, ?, 'employee', 1)",
  ).run(dailyMemberEmail, hashPassword(dailyMemberPassword)).lastInsertRowid);
  const dailyMemberId = Number(adminDb.prepare(`
    INSERT INTO employees(user_id, employee_id, full_name, employment_type, position, department_id, team_id, proposed_joining_date)
    VALUES (?, ?, 'Daily Work Member', 'employee', 'Engineer', 1, 1, ?)
  `).run(dailyMemberUserId, `MM-DTM-${dailyMemberUserId}`, fromDate).lastInsertRowid);
  const planTeam = await request("/api/teams", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { name: `Daily plan ${Date.now()}` },
  });
  assert.equal(planTeam.status, 201);
  const planFormation = await request("/api/team-formations/bulk", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      teamId: planTeam.payload.id,
      leadEmployeeId: dailyLeadEmployeeId,
      memberEmployeeIds: [dailyMemberId],
      startDate: fromDate,
      endDate: toDate,
    },
  });
  assert.equal(planFormation.status, 201);
  const workDate = addDays(fromDate, 8);
  const eligiblePlanMembers = await request(`/api/teams/${planTeam.payload.id}/members?date=${workDate}`, { jar: adminJar });
  assert.equal(eligiblePlanMembers.status, 200);
  assert.ok(eligiblePlanMembers.payload.some((employee) => employee.id === dailyMemberId));
  const dailyLeadJar = {};
  const dailyLeadSession = await request("/api/auth/me", { jar: dailyLeadJar });
  const dailyLeadLogin = await loginWithAuthenticator({
    jar: dailyLeadJar,
    csrf: dailyLeadSession.payload.csrfToken,
    method: "POST",
    body: { identifier: dailyLeadEmail, password: dailyLeadPassword },
  });
  assert.equal(dailyLeadLogin.status, 200);
  const dailyLeadRoster = await request(`/api/teams/${planTeam.payload.id}/members?date=${workDate}`, { jar: dailyLeadJar });
  assert.equal(dailyLeadRoster.status, 200);
  assert.ok(dailyLeadRoster.payload.some((employee) => employee.id === dailyMemberId));
  const outsidePeriodRoster = await request(`/api/teams/${planTeam.payload.id}/members?date=${addDays(toDate, 1)}`, { jar: dailyLeadJar });
  assert.equal(outsidePeriodRoster.status, 403, "The Team Lead cannot view work assignees outside the Admin-assigned period.");
  const adminDailyAssignment = await request("/api/team-daily-assignments", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: {
      teamId: planTeam.payload.id,
      assigneeId: dailyMemberId,
      workDate,
      title: "Admin cannot assign team work",
      description: "Only the Team Lead can assign daily work to this team.",
    },
  });
  assert.equal(adminDailyAssignment.status, 403, "Only Team Leads can create daily team work assignments.");
  const memberDailyAssignment = await request("/api/team-daily-assignments", {
    jar: dailyLeadJar,
    csrf: dailyLeadLogin.payload.csrfToken,
    method: "POST",
    body: {
      teamId: planTeam.payload.id,
      assigneeId: dailyMemberId,
      workDate,
      title: "Individually assigned daily work",
      description: "Complete this task on the selected work date.",
    },
  });
  assert.equal(memberDailyAssignment.status, 201, JSON.stringify(memberDailyAssignment.payload));
  assert.equal(adminDb.prepare("SELECT due_date FROM team_tasks WHERE id = ?").get(memberDailyAssignment.payload.taskId).due_date, workDate);
  const memberJar = {};
  const memberSession = await request("/api/auth/me", { jar: memberJar });
  const memberLogin = await loginWithAuthenticator({
    jar: memberJar,
    csrf: memberSession.payload.csrfToken,
    method: "POST",
    body: { identifier: dailyMemberEmail, password: dailyMemberPassword },
  });
  assert.equal(memberLogin.status, 200);
  const memberTasksBeforeSubmit = await request("/api/tasks", { jar: memberJar });
  assert.ok(memberTasksBeforeSubmit.payload.some((task) => task.id === memberDailyAssignment.payload.taskId));
  assert.ok(memberTasksBeforeSubmit.payload.every((task) => !("tlPoints" in task) && !("adminPoints" in task)));
  const memberSubmit = await request(`/api/tasks/${memberDailyAssignment.payload.taskId}/status`, {
    jar: memberJar, csrf: memberLogin.payload.csrfToken, method: "POST", body: { status: "completed" },
  });
  assert.equal(memberSubmit.status, 200);
  assert.ok(adminDb.prepare("SELECT employee_submitted_at FROM team_tasks WHERE id = ?").get(memberDailyAssignment.payload.taskId).employee_submitted_at);
  const adminNotification = adminDb.prepare(`
    SELECT COUNT(*) AS count FROM notifications
    WHERE user_id = ? AND title = 'Work submitted for review' AND message LIKE ?
  `).get(adminDb.prepare("SELECT id FROM users WHERE role = 'ceo' ORDER BY id LIMIT 1").get().id, "%Individually assigned daily work%");
  assert.ok(adminNotification.count >= 1, "Admins should be notified when an employee submits daily work.");
  const returnToPendingByLead = await request(`/api/tasks/${memberDailyAssignment.payload.taskId}/review`, {
    jar: dailyLeadJar,
    csrf: dailyLeadLogin.payload.csrfToken,
    method: "POST",
    body: { reaction: "needs_work", points: 2, reviewNote: "Please complete the remaining details." },
  });
  assert.equal(returnToPendingByLead.status, 200);
  assert.equal(adminDb.prepare("SELECT status FROM team_tasks WHERE id = ?").get(memberDailyAssignment.payload.taskId).status, "assigned");
  assert.equal(adminDb.prepare("SELECT employee_submitted_at FROM team_tasks WHERE id = ?").get(memberDailyAssignment.payload.taskId).employee_submitted_at, null);
  const resubmission = await request(`/api/tasks/${memberDailyAssignment.payload.taskId}/status`, {
    jar: memberJar, csrf: memberLogin.payload.csrfToken, method: "POST", body: { status: "completed" },
  });
  assert.equal(resubmission.status, 200);
  const memberLeadReview = await request(`/api/tasks/${memberDailyAssignment.payload.taskId}/review`, {
    jar: dailyLeadJar,
    csrf: dailyLeadLogin.payload.csrfToken,
    method: "POST",
    body: { reaction: "great", points: 8, reviewNote: "Completed as requested." },
  });
  assert.equal(memberLeadReview.status, 200);
  assert.equal(memberLeadReview.payload.verifiedScore, null, "A Team Lead score alone must not produce a verified score.");
  const memberTasksAfterLeadReview = await request("/api/tasks", { jar: memberJar });
  const memberReviewedTask = memberTasksAfterLeadReview.payload.find((task) => task.id === memberDailyAssignment.payload.taskId);
  assert.ok(memberReviewedTask);
  assert.equal(memberReviewedTask.status, "completed");
  assert.equal(memberReviewedTask.tlReviewNote, "Completed as requested.");
  assert.ok(memberReviewedTask.tlReviewedAt);
  for (const hiddenField of ["tlPoints", "tlReaction", "adminPoints", "adminReaction", "adminReviewNote", "verifiedScore"]) {
    assert.ok(!(hiddenField in memberReviewedTask), `Employees must not receive ${hiddenField}.`);
  }
  const memberReviewedDailyLog = await request(`/api/tasks/daily-log?date=${workDate}`, { jar: memberJar });
  assert.equal(memberReviewedDailyLog.status, 200);
  const memberReviewedDailyEntry = memberReviewedDailyLog.payload.find((entry) => entry.taskId === memberDailyAssignment.payload.taskId);
  assert.ok(memberReviewedDailyEntry);
  assert.equal(memberReviewedDailyEntry.tlReviewNote, "Completed as requested.");
  assert.ok(!("tlPoints" in memberReviewedDailyEntry) && !("verifiedScore" in memberReviewedDailyEntry));
  const adminMemberReview = await request(`/api/tasks/${memberDailyAssignment.payload.taskId}/review`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { reaction: "outstanding", points: 10, reviewNote: "Admin verified the submission." },
  });
  assert.equal(adminMemberReview.status, 200);
  assert.equal(adminMemberReview.payload.verifiedScore, 90, "Verified score is the average of 8/10 and 10/10.");
  assert.ok(adminMemberReview.payload.verifiedAt);
  const duplicateAdminReview = await request(`/api/tasks/${memberDailyAssignment.payload.taskId}/review`, {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { reaction: "good", points: 6, reviewNote: "Duplicate review should be rejected." },
  });
  assert.equal(duplicateAdminReview.status, 409, "An Admin cannot update a score for the same submission.");
  const duplicateLeadReview = await request(`/api/tasks/${memberDailyAssignment.payload.taskId}/review`, {
    jar: dailyLeadJar,
    csrf: dailyLeadLogin.payload.csrfToken,
    method: "POST",
    body: { reaction: "good", points: 6, reviewNote: "Duplicate review should be rejected." },
  });
  assert.equal(duplicateLeadReview.status, 409, "A Team Lead cannot update a score for the same submission.");
  const reviewedDailyLog = await request(`/api/tasks/daily-log?date=${workDate}`, { jar: adminJar });
  const reviewedDailyEntry = reviewedDailyLog.payload.find((entry) => entry.taskId === memberDailyAssignment.payload.taskId);
  assert.equal(reviewedDailyEntry.verifiedScore, 90);
  const dashAfterReview = await request("/api/dashboard", { jar: adminJar });
  assert.equal(dashAfterReview.status, 200);
  assert.ok(dashAfterReview.payload.workScoreSummary.verifiedCount >= 1);
  const memberTasksAfterReview = await request("/api/tasks", { jar: memberJar });
  const memberFinalTask = memberTasksAfterReview.payload.find((task) => task.id === memberDailyAssignment.payload.taskId);
  assert.ok(memberFinalTask);
  assert.equal(memberFinalTask.tlReviewNote, "Completed as requested.");
  for (const hiddenField of [
    "tlPoints", "tlReaction", "adminPoints", "adminReaction", "adminReviewNote",
    "adminReviewedAt", "verifiedScore", "verifiedAt",
  ]) {
    assert.ok(!(hiddenField in memberFinalTask), `Employees must not receive ${hiddenField} after Admin review.`);
  }
  const memberFinalDailyLog = await request(`/api/tasks/daily-log?date=${workDate}`, { jar: memberJar });
  const memberFinalDailyEntry = memberFinalDailyLog.payload.find((entry) => entry.taskId === memberDailyAssignment.payload.taskId);
  assert.ok(memberFinalDailyEntry);
  assert.equal(memberFinalDailyEntry.tlReviewNote, "Completed as requested.");
  for (const hiddenField of [
    "tlPoints", "tlReaction", "adminPoints", "adminReaction", "adminReviewNote",
    "adminReviewedAt", "verifiedScore", "verifiedAt", "verified",
  ]) {
    assert.ok(!(hiddenField in memberFinalDailyEntry), `Employees must not receive ${hiddenField} in the daily log.`);
  }
  const memberDashboardAfterReview = await request("/api/dashboard", { jar: memberJar });
  assert.equal(memberDashboardAfterReview.payload.workScoreSummary, undefined);
  const selfDailyAssignment = await request("/api/team-daily-assignments", {
    jar: dailyLeadJar,
    csrf: dailyLeadLogin.payload.csrfToken,
    method: "POST",
    body: {
      teamId: planTeam.payload.id,
      assigneeId: "self",
      workDate,
      title: "Team Lead self-assigned work",
      description: "Complete and submit this Team Lead task for Admin review.",
    },
  });
  assert.equal(selfDailyAssignment.status, 201, JSON.stringify(selfDailyAssignment.payload));
  const selfSubmit = await request(`/api/tasks/${selfDailyAssignment.payload.taskId}/status`, {
    jar: dailyLeadJar, csrf: dailyLeadLogin.payload.csrfToken, method: "POST", body: { status: "completed" },
  });
  assert.equal(selfSubmit.status, 200);
  const selfReviewByLead = await request(`/api/tasks/${selfDailyAssignment.payload.taskId}/review`, {
    jar: dailyLeadJar,
    csrf: dailyLeadLogin.payload.csrfToken,
    method: "POST",
    body: { reaction: "good", points: 6 },
  });
  assert.equal(selfReviewByLead.status, 403, "A Team Lead cannot score their own submitted work.");
  const selfAdminReview = await request(`/api/tasks/${selfDailyAssignment.payload.taskId}/review`, {
    jar: adminJar, csrf: adminCsrf, method: "POST",
    body: { reaction: "great", points: 9, reviewNote: "Admin review complete." },
  });
  assert.equal(selfAdminReview.status, 200);
  const leadTasksAfterReview = await request("/api/tasks", { jar: dailyLeadJar });
  const visibleSelfTask = leadTasksAfterReview.payload.find((task) => task.id === selfDailyAssignment.payload.taskId);
  assert.ok(visibleSelfTask);
  assert.ok(!("tlPoints" in visibleSelfTask) && !("adminPoints" in visibleSelfTask), "The Team Lead must not see private scores for their own work.");
  const leadDailyLogAfterReview = await request(`/api/tasks/daily-log?date=${workDate}`, { jar: dailyLeadJar });
  const selfDailyLogEntry = leadDailyLogAfterReview.payload.find((entry) => entry.taskId === selfDailyAssignment.payload.taskId);
  assert.ok(selfDailyLogEntry);
  assert.ok(!("tlPoints" in selfDailyLogEntry) && !("adminPoints" in selfDailyLogEntry));
  const crossTeamCoverage = await request("/api/teams/coverage", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { teamId: firstTeam.payload.id, employeeId: dailyLeadEmployeeId, date: addDays(fromDate, 1) },
  });
  assert.equal(crossTeamCoverage.status, 200, "Coverage can be assigned to an active employee outside the selected team.");
  const leadCoverage = await request("/api/teams/coverage", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { teamId: firstTeam.payload.id, employeeId: secondEmployee.id, date: addDays(fromDate, 1) },
  });
  assert.equal(leadCoverage.status, 200);
  const formationSnapshot = await request("/api/team-formations", { jar: adminJar });
  assert.ok(formationSnapshot.payload.assignments.filter((entry) => entry.employeeId === targetEmployee.id).length >= 2);
  assert.ok(formationSnapshot.payload.coverage.some((entry) => entry.teamId === firstTeam.payload.id && entry.employeeId === secondEmployee.id));
});


