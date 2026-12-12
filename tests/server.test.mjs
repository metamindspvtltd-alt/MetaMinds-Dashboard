import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer as createTcpServer } from "node:net";
import { spawn } from "node:child_process";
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

async function request(path, { jar, csrf, method = "GET", body, headers: customHeaders } = {}) {
  const headers = { Origin: "http://localhost:5173", ...(customHeaders || {}) };
  if (jar && Object.keys(jar).length) headers.Cookie = Object.entries(jar).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("; ");
  if (method !== "GET") {
    headers["Content-Type"] = "application/json";
    headers["X-CSRF-Token"] = csrf;
  }
  const response = await fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (jar) applyCookies(jar, response);
  const payload = await response.json();
  return { status: response.status, payload, response };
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
    panFront: { dataUrl: SAMPLE_PNG_DATA_URL, fileName: "pan-front.png" },
    panBack: { dataUrl: SAMPLE_PNG_DATA_URL, fileName: "pan-back.png" },
    aadharFront: { dataUrl: SAMPLE_PNG_DATA_URL, fileName: "aadhaar-front.png" },
    aadharBack: { dataUrl: SAMPLE_PNG_DATA_URL, fileName: "aadhaar-back.png" },
  };
}

async function createCandidateInvitation(name, email) {
  const response = await request("/api/application-invitations", {
    jar: adminJar,
    csrf: adminCsrf,
    method: "POST",
    body: { fullName: name, email },
  });
  assert.equal(response.status, 201, JSON.stringify(response.payload));
  const token = new URL(response.payload.invitationUrl).searchParams.get("invite");
  assert.ok(token, "Expected the newly created invitation URL to contain its token.");
  return { ...response.payload, token };
}

async function submitVerifiedApplication({ jar, csrf, name, email, employmentType, position, extraFields = {}, omitFields = [] }) {
  const invitation = await createCandidateInvitation(name, email);
  const started = await request("/api/applications/verification/start", {
    jar,
    csrf,
    method: "POST",
    body: { fullName: name, invitationToken: invitation.token },
  });
  assert.equal(started.status, 200, JSON.stringify(started.payload));
  const removedPhoneVerification = await request("/api/applications/verification/phone/send", {
    jar,
    csrf,
    method: "POST",
    body: { mobile: "9000000000" },
  });
  assert.equal(removedPhoneVerification.status, 404);
  const emailSent = await request("/api/applications/verification/email/send", {
    jar,
    csrf,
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
    method: "POST",
    body: { code: emailCode },
  });
  assert.equal(emailVerified.status, 200, JSON.stringify(emailVerified.payload));
  const payloadBody = {
    phone: "+91 98765 43210",
    address: "123 Innovation Park, Hyderabad, Telangana 500081",
    emergencyName: "Suresh Kumar",
    emergencyRelationship: "Father",
    emergencyPhone: "+91 98765 43211",
    discussedSalary: "60000",
    employmentType,
    position,
    department: "Quality",
    proposedJoiningDate: "2026-11-01",
    education: "Synthetic test qualification",
    privacyAcknowledged: true,
    password: "Synthetic strong password 4321!",
    ...buildSyntheticDocuments(),
    ...extraFields,
  };
  for (const field of omitFields) delete payloadBody[field];
  return request("/api/applications", {
    jar,
    csrf,
    method: "POST",
    body: payloadBody,
  });
}

before(async () => {
  smtpMessages = [];
  const smtpPort = await startMockSmtp();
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
      SMTP_ALLOW_INSECURE_LOCALHOST: "true",
      COMPANY_TIMEZONE: "Asia/Kolkata",
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(smtpPort),
      SMTP_FROM: "portal@example.test",
      TEST_CURRENT_DATE: "2026-11-04",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  await waitForServer();
  const homeResponse = await fetch(baseUrl);
  assert.equal(homeResponse.status, 200, "The server should serve the SPA at /.");
  assert.match(homeResponse.headers.get("content-type") ?? "", /text\/html/i);
  const spaRouteResponse = await fetch(`${baseUrl}/applications`, { headers: { Accept: "text/html" } });
  assert.equal(spaRouteResponse.status, 200, "Client-side application routes should receive the SPA entry point.");
  assert.match(spaRouteResponse.headers.get("content-type") ?? "", /text\/html/i);
  const missingAssetResponse = await fetch(`${baseUrl}/assets/missing-chunk.js`, { headers: { Accept: "text/javascript" } });
  assert.equal(missingAssetResponse.status, 404, "Missing static assets must not receive index.html.");

  adminDb = new DatabaseSync(join(dataDir, "portal.sqlite"));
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
[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 29,30,31]);  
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

  const login = await request("/api/auth/login", {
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
  const loopbackAliasLogin = await request("/api/auth/login", {
    jar: loopbackAliasJar,
    csrf: loopbackAliasSession.payload.csrfToken,
    method: "POST",
    headers: { Origin: "http://127.0.0.1:5173" },
    body: { identifier: "ceo@example.test", password: "Test-only CEO password 9876!" },
  });
  assert.equal(loopbackAliasLogin.status, 200, JSON.stringify(loopbackAliasLogin.payload));

  const localDevPortAliasJar = {};
  const localDevPortAliasSession = await request("/api/auth/me", { jar: localDevPortAliasJar });
  const localDevPortAliasLogin = await request("/api/auth/login", {
    jar: localDevPortAliasJar,
    csrf: localDevPortAliasSession.payload.csrfToken,
    method: "POST",
    headers: { Origin: "http://localhost:5174" },
    body: { identifier: "ceo@example.test", password: "Test-only CEO password 9876!" },
  });
  assert.equal(localDevPortAliasLogin.status, 200, JSON.stringify(localDevPortAliasLogin.payload));

  const ceoDashboard = await request("/api/dashboard", { jar: adminJar });
  assert.equal(ceoDashboard.payload.role, "ceo");
  assert.equal(ceoDashboard.payload.settings.scheduled_start, "10:00");
  assert.equal(ceoDashboard.payload.settings.scheduled_end, "18:00");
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
  const cancelledInvite = await createCandidateInvitation("Cancelled Candidate", "cancelled@example.test");
  const revokeInvite = await request(`/api/application-invitations/${cancelledInvite.id}/revoke`, {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(revokeInvite.status, 200);
  const revokedInviteValidation = await request("/api/application-invitations/validate", {
    jar: publicJar, csrf: publicCsrf, method: "POST", body: { invitationToken: cancelledInvite.token },
  });
  assert.equal(revokedInviteValidation.status, 403);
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
      scheduled_start: "10:00",
      scheduled_end: "17:00",
      expected_working_minutes: "",
      absence_warning_hours: "3",
    },
  });
  assert.equal(settings.status, 200);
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
    name: "Synthetic Applicant Missing Document",
    email: "missing-doc@example.test",
    employmentType: "employee",
    position: "QA analyst",
    omitFields: ["aadharBack"],
  });
  assert.equal(missingDocumentAttempt.status, 400);
  assert.match(missingDocumentAttempt.payload.error, /Aadhaar Card \(Back\) is required/i);

  const application = await submitVerifiedApplication({
    jar: employeeJar,
    csrf: employeeCsrf,
    name: "Synthetic Employee",
    email: "applicant@example.test",
    employmentType: "employee",
    position: "QA analyst",
  });
  assert.equal(application.status, 201);
  assert.match(application.payload.reference, /^MM-APP-[A-F0-9]{32}$/);
  const storedDocs = adminDb.prepare("SELECT doc_type, encrypted_content FROM application_documents WHERE application_id = ?").all(application.payload.id);
  assert.equal(storedDocs.length, 7);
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
  const applicationRow = adminDb.prepare("SELECT status, mobile, password_hash, email_verified_at, phone_verified_at FROM employee_applications WHERE id = ?").get(application.payload.id);
  assert.equal(applicationRow.status, "pending");
assert.equal(applicationRow.mobile, "+91 98765 43210");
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
  assert.ok(confirmationMessage.html.includes("Awaiting CEO Review"));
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
  assert.equal("panFront" in approvedApplications.payload[0], false);
  assert.equal("aadharFront" in approvedApplications.payload[0], false);
  assert.equal(approvedApplications.payload[0].documents.length, 7);
  assert.equal("dataUrl" in approvedApplications.payload[0].documents[0], false);

  const ceoViewedDoc = await request(`/api/applications/${application.payload.id}/documents/panFront`, { jar: adminJar });
  assert.equal(ceoViewedDoc.status, 200);
  assert.equal(ceoViewedDoc.payload.dataUrl, SAMPLE_PNG_DATA_URL);
  const docAudit = adminDb.prepare("SELECT action FROM audit_logs WHERE action = 'application.document_viewed'").get();
  assert.ok(docAudit);
  const provisioned = adminDb.prepare("SELECT id, active FROM users WHERE email = ?").get("applicant@example.test");
  assert.equal(provisioned.active, 1);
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

  const employeeLogin = await request("/api/auth/login", {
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

  const privilegedData = await request("/api/applications", { jar: employeeJar });
  assert.equal(privilegedData.status, 403);

  const invalidJsonShape = await request("/api/attendance/check-in", { jar: employeeJar, csrf: employeeCsrf, method: "POST", body: [] });
  assert.equal(invalidJsonShape.status, 400);
  const checkedIn = await request("/api/attendance/check-in", { jar: employeeJar, csrf: employeeCsrf, method: "POST", body: {} });
  assert.equal(checkedIn.status, 201);
  const duplicateCheckIn = await request("/api/attendance/check-in", { jar: employeeJar, csrf: employeeCsrf, method: "POST", body: {} });
  assert.equal(duplicateCheckIn.status, 409);
  const checkedOut = await request("/api/attendance/check-out", { jar: employeeJar, csrf: employeeCsrf, method: "POST", body: { reason: "workday_complete", workSummary: "Completed scheduled work and documented project progress." } });
  assert.equal(checkedOut.status, 200);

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
  const newPassword = await request("/api/auth/login", {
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
  const relogin = await request("/api/auth/login", {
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

  const teamLeadLogin = await request("/api/auth/login", {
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
  const employeeTaskLogin = await request("/api/auth/login", { jar: employeeJar, csrf: employeeTaskSession.payload.csrfToken, method: "POST", body: { identifier: approved.payload.employeeId, password: "Test-only replacement password 2468!" } });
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
  const demoAccountsResponse = await request("/api/auth/demo-accounts");
  assert.equal(demoAccountsResponse.status, 404);

  const demoCeoJar = {};
  const meCeo = await request("/api/auth/me", { jar: demoCeoJar });
  const demoCeoLogin = await request("/api/auth/demo-login", {
    jar: demoCeoJar,
    csrf: meCeo.payload.csrfToken,
    method: "POST",
    body: { role: "ceo" },
  });
  assert.equal(demoCeoLogin.status, 404);

  const demoEmployeeLogin = await request("/api/auth/demo-login", {
    jar: demoCeoJar,
    csrf: meCeo.payload.csrfToken,
    method: "POST",
    body: { role: "employee" },
  });
  assert.equal(demoEmployeeLogin.status, 404);

  await waitUntil(
    () => adminDb.prepare("SELECT COUNT(*) AS count FROM email_outbox WHERE status = 'sending' AND recipient != ?").get("test@example.test").count === 0,
    "the current email delivery batch to finish",
  );
});


test("automatic checkout reports require owner authorization and preserve recorded time", async () => {
  // Use a fresh session because previous tests intentionally invalidate old cookies.
  const reportJar = {};
  const reportSession = await request("/api/auth/me", { jar: reportJar });
  const reportLogin = await request("/api/auth/login", {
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

  const invalid = await request("/api/attendance/auto-report", {
    jar: reportJar, csrf: reportCsrf, method: "POST",
    body: { attendanceRecordId, workSummary: "Too short" },
  });
  assert.equal(invalid.status, 400);

  const pending = await request("/api/attendance/auto-reports", { jar: reportJar });
  assert.equal(pending.status, 200);
  assert.ok(pending.payload.some((row) => row.attendanceRecordId === attendanceRecordId && row.status !== "submitted"));

  const submitted = await request("/api/attendance/auto-report", {
    jar: reportJar, csrf: reportCsrf, method: "POST",
    body: {
      attendanceRecordId,
      workSummary: "Completed scheduled work and reviewed the daily attendance flows.",
      projectReference: "MetaMinds portal",
    },
  });
  assert.equal(submitted.status, 201);
  const second = await request("/api/attendance/auto-report", {
    jar: reportJar, csrf: reportCsrf, method: "POST",
    body: { attendanceRecordId, workSummary: "Attempting to replace a previously submitted daily report." },
  });
  assert.equal(second.status, 409);
  assert.equal(adminDb.prepare("SELECT check_out FROM attendance_records WHERE id = ?").get(attendanceRecordId).check_out, checkOut);
  const summary = adminDb.prepare("SELECT work_summary FROM daily_work_reports WHERE attendance_record_id = ?").get(attendanceRecordId);
  assert.match(summary.work_summary, /Completed scheduled work/);

  const management = await request("/api/attendance/auto-reports", { jar: adminJar });
  assert.equal(management.status, 200);
  assert.ok(management.payload.some((row) => row.attendanceRecordId === attendanceRecordId && row.status === "submitted"));
});


test("self-service profile is owner-scoped and personal leave follows the one-day exemption policy", async () => {
  const jar = {};
  const initial = await request("/api/auth/me", { jar });
  const login = await request("/api/auth/login", {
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
  assert.equal(reloaded.payload.photoUrl, null);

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
  assert.equal(removedPhoto.status, 200);
  assert.equal(removedPhoto.payload.photoUrl, null);
  const meWithoutPhoto = await request("/api/auth/me", { jar });
  assert.equal(meWithoutPhoto.payload.user.photoUrl, null);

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
  assert.equal(first.payload.status, "approved");
  assert.equal(first.payload.exemption, true);

  const second = await request("/api/personal-leave", {
    jar, csrf, method: "POST",
    body: { reasonCategory: "personal", details: "Personal appointment", startDate: "2027-02-04", endDate: "2027-02-04" },
  });
  assert.equal(second.status, 201);
  assert.equal(second.payload.status, "pending");
  assert.equal(second.payload.exemption, false);
  const row = adminDb.prepare("SELECT policy_mode, requires_ceo_approval, reason_category FROM leave_requests WHERE id=?").get(second.payload.id);
  assert.equal(row.policy_mode, "personal");
  assert.equal(row.requires_ceo_approval, 1);
  assert.equal(row.reason_category, "personal");
  const reviewed = await request(`/api/leave/${second.payload.id}/approve`, {
    jar: adminJar, csrf: adminCsrf, method: "POST", body: {},
  });
  assert.equal(reviewed.status, 200);
  assert.equal(adminDb.prepare("SELECT status FROM leave_requests WHERE id=?").get(second.payload.id).status,"approved");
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
  const login = await request("/api/auth/login", {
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

test("CEO and HR dashboard reports late arrivals and HR can assign work", async () => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const existingEmp = adminDb.prepare("SELECT e.id, e.user_id FROM employees e JOIN users u ON u.id = e.user_id WHERE u.role = 'employee' LIMIT 1").get();
  assert.ok(existingEmp);
  // Ensure a late check-in (10:25 IST = 04:55 UTC) exists for today
  adminDb.prepare("DELETE FROM attendance_records WHERE employee_id = ? AND attendance_date = ?").run(existingEmp.id, todayStr);
  adminDb.prepare(`
    INSERT INTO attendance_records(employee_id, attendance_date, check_in, check_out, worked_minutes, break_minutes, status)
    VALUES (?, ?, ?, NULL, NULL, 0, 'active')
  `).run(existingEmp.id, todayStr, `${todayStr}T04:55:00.000Z`);

  const dash = await request("/api/dashboard", { jar: adminJar });
  assert.equal(dash.status, 200);
  assert.ok(Array.isArray(dash.payload.lateArrivals));
  assert.ok(dash.payload.lateArrivals.some((row) => row.id === existingEmp.id && row.lateMinutes >= 25));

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
  const hrLogin = await request("/api/auth/login", {
    jar: hrJar,
    csrf: hrMe.payload.csrfToken,
    method: "POST",
    body: { identifier: hrTarget.email, password: "Test-only replacement password 2468!" },
  });
  assert.equal(hrLogin.status, 200);
  assert.equal(hrLogin.payload.user.role, "hr");

  const hrDash = await request("/api/dashboard", { jar: hrJar });
  assert.equal(hrDash.status, 200);
  assert.ok(Array.isArray(hrDash.payload.lateArrivals));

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
