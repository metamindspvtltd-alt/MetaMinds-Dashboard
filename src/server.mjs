import { appUrl, host, isProduction, port } from "./runtime-config.mjs";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";
import { createHash, randomBytes, randomInt, createCipheriv, createDecipheriv, timingSafeEqual } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import nodemailer from "nodemailer";
import { COMPANY_SUPPORT_EMAIL, WEBSITE_SUPPORT_EMAIL, getEmailJsConfiguration, getResendConfiguration, getSmtpConfiguration } from "./smtp-config.mjs";
import {
  buildEmailJsTemplateParams,
  emailJsTemplateParamsByteLength,
  EMAILJS_TEMPLATE_PARAMS_MAX_BYTES,
} from "./emailjs-template-params.mjs";
import { db, dataDir, encryptionKey } from "./database.mjs";
import {
  loadEmployeeProfileSnapshot,
  saveEmployeeProfileSnapshot,
} from "./employee-profile-archive.mjs";
import {
  attendanceProgress,
  countWorkingDays,
  createApplicationOtp,
  evaluateAttendanceDayPolicy,
  hashPassword,
  isSecondSaturday,
  makeAvailableCompanyEmployeeId,
  localDateTimeToUtc,
  validateUploadedDataUrl,
  verifyPassword,
  workedMinutes,
} from "./domain.mjs";
import {
  applicationApprovedEmail,
  applicationInviteEmail,
  applicationOtpEmail,
  applicationSubmittedEmail,
  COMPANY_LOGO_BUFFER,
  COMPANY_LOGO_CID,
  COMPANY_LOGO_DATA_URI,
  loginRestrictedEmail,
  passwordChangeCodeEmail,
  portalNoticeEmail,
  resolveEmailLogoSrc,
} from "./email-templates.mjs";
import { ATTENDANCE_TARGET_MINUTES } from "./attendance-automation.mjs";
import { employeeSelfService } from "./hr-self-service.mjs";
import { companyAgreementService } from "./company-agreements.mjs";
import { clearBootstrapPasswordPending, ensureBootstrapAdminAccount } from "./admin-bootstrap.mjs";

const employeePortalUrl = new URL("/employee/", appUrl).href;
const maxBodyBytes = 5 * 1024 * 1024;
const maxApplicationBodyBytes = 25 * 1024 * 1024;
const MAX_APPLICATION_DOCUMENT_BYTES = 2 * 1024 * 1024;
const EDUCATION_DOCUMENTS_BY_LEVEL = {
  "10th / SSC": ["education10thDoc"],
  "Intermediate / 12th": ["education10thDoc", "educationInterDoc"],
  "Undergraduate (UG)": ["education10thDoc", "educationInterDoc", "educationHigherDoc"],
  "Postgraduate (PG)": ["education10thDoc", "educationInterDoc", "educationHigherDoc", "educationPgDoc"],
};
const APPLICATION_DOCUMENTS = [
  { key: "education10thDoc", label: "10th / SSC Certificate", defaultFileName: "10th-certificate" },
  { key: "educationInterDoc", label: "Intermediate / 12th Certificate", defaultFileName: "inter-certificate" },
  { key: "educationHigherDoc", label: "Undergraduate (UG) Certificate", defaultFileName: "ug-certificate" },
  { key: "educationPgDoc", label: "Postgraduate (PG) Certificate", defaultFileName: "pg-certificate" },
  { key: "panFront", label: "PAN Card (Front)", defaultFileName: "pan-front" },
  { key: "panBack", label: "PAN Card (Back)", defaultFileName: "pan-back" },
  { key: "aadharFront", label: "Aadhaar Card (Front)", defaultFileName: "aadhaar-front" },
  { key: "aadharBack", label: "Aadhaar Card (Back)", defaultFileName: "aadhaar-back" },
];
const INTERN_EXPERIENCE_DOCUMENTS = [
  { key: "experienceLetter", label: "Experience Letter", defaultFileName: "experience-letter" },
  { key: "paySlip", label: "Pay Slip", defaultFileName: "pay-slip" },
  { key: "offerLetter", label: "Offer Letter", defaultFileName: "offer-letter" },
];
const EMPLOYEE_EXPERIENCE_DOCUMENTS = INTERN_EXPERIENCE_DOCUMENTS.filter(
  (document) => document.key === "experienceLetter" || document.key === "paySlip",
);
const BLOOD_GROUPS = new Set(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]);
const ALL_APPLICATION_DOCUMENTS = [...APPLICATION_DOCUMENTS, ...INTERN_EXPERIENCE_DOCUMENTS];
const sessions = db.prepare(`
  SELECT s.token_hash, s.csrf_hash, s.expires_at, u.id AS user_id, u.email, u.role, u.active,
         e.id AS employee_row_id, e.employee_id, e.full_name, e.employment_type, e.position,
         e.department_id, d.name AS department, e.team_id, t.name AS team, e.photo_url
  FROM sessions s
  JOIN users u ON u.id = s.user_id
  LEFT JOIN employees e ON e.user_id = u.id
  LEFT JOIN departments d ON d.id = e.department_id
  LEFT JOIN teams t ON t.id = e.team_id
  WHERE s.token_hash = ? AND s.expires_at > ?
`);
const attempts = new Map();
let drainingOutbox = false;

function readDbSmtpSettings() {
  try {
    const rows = db.prepare(`
      SELECT key, value FROM company_settings
      WHERE key IN ('smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_from', 'smtp_password_enc', 'ceo_notification_email')
    `).all();
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    let decryptedPassword = "";
    if (map.smtp_password_enc) {
      try {
        decryptedPassword = decryptPayload(map.smtp_password_enc)?.password || "";
      } catch {
        decryptedPassword = "";
      }
    }
    return {
      host: (map.smtp_host || "").trim(),
      port: (map.smtp_port || "587").trim(),
      secure: map.smtp_secure === "true",
      user: (map.smtp_user || "").trim(),
      from: (map.smtp_from || "").trim(),
      password: decryptedPassword,
      hasPassword: Boolean(decryptedPassword),
      ceoNotificationEmail: (map.ceo_notification_email || "").trim(),
    };
  } catch {
    return {
      host: "",
      port: "587",
      secure: false,
      user: "",
      from: "",
      password: "",
      hasPassword: false,
      ceoNotificationEmail: "",
    };
  }
}

function readDbEmailJsSettings() {
  try {
    const rows = db.prepare(`
      SELECT key, value FROM company_settings
      WHERE key IN ('emailjs_service_id', 'emailjs_template_id', 'emailjs_public_key', 'emailjs_private_key_enc', 'emailjs_from_name', 'emailjs_from_email', 'emailjs_reply_to', 'emailjs_logo_url')
    `).all();
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    let decryptedPrivateKey = "";
    if (map.emailjs_private_key_enc) {
      try {
        decryptedPrivateKey = decryptPayload(map.emailjs_private_key_enc)?.privateKey || "";
      } catch {
        decryptedPrivateKey = "";
      }
    }
    return {
      serviceId: (map.emailjs_service_id || "").trim(),
      templateId: (map.emailjs_template_id || "").trim(),
      publicKey: (map.emailjs_public_key || "").trim(),
      privateKey: decryptedPrivateKey,
      hasPrivateKey: Boolean(decryptedPrivateKey),
      fromName: (map.emailjs_from_name || "MetaMinds Pvt. Ltd.").trim(),
      fromEmail: (map.emailjs_from_email || WEBSITE_SUPPORT_EMAIL).trim(),
      replyTo: (map.emailjs_reply_to || map.emailjs_from_email || WEBSITE_SUPPORT_EMAIL).trim(),
      logoUrl: (map.emailjs_logo_url || "").trim(),
    };
  } catch {
    return {
      serviceId: "",
      templateId: "",
      publicKey: "",
      privateKey: "",
      hasPrivateKey: false,
      fromName: "MetaMinds Pvt. Ltd.",
      fromEmail: WEBSITE_SUPPORT_EMAIL,
      replyTo: WEBSITE_SUPPORT_EMAIL,
      logoUrl: "",
    };
  }
}

function ceoNotificationEmailAddress() {
  return COMPANY_SUPPORT_EMAIL;
}

function resolvedCompanyLogoUrl() {
  const envUrl = process.env.COMPANY_LOGO_URL?.trim() || process.env.EMAILJS_LOGO_URL?.trim() || "";
  if (/^https:\/\//i.test(envUrl)) return envUrl;
  const dbLogo = (getSetting("emailjs_logo_url") || "").trim();
  return /^https:\/\//i.test(dbLogo) ? dbLogo : "";
}

function smtpConfiguration() {
  const envConfig = getSmtpConfiguration(process.env);
  if (envConfig.configured) {
    return { ...envConfig, source: "env" };
  }
  const dbSettings = readDbSmtpSettings();
  if (dbSettings.host || dbSettings.from || dbSettings.user) {
    const dbConfig = getSmtpConfiguration({
      ...process.env,
      SMTP_HOST: dbSettings.host,
      SMTP_PORT: dbSettings.port || "587",
      SMTP_SECURE: dbSettings.secure ? "true" : "false",
      SMTP_USER: dbSettings.user,
      SMTP_PASSWORD: dbSettings.password,
      SMTP_FROM: dbSettings.from,
    });
    return { ...dbConfig, source: dbConfig.configured ? "database" : "none" };
  }
  return { ...envConfig, source: "none" };
}

function emailJsConfiguration() {
  const envConfig = getEmailJsConfiguration(process.env);
  if (envConfig.configured) {
    return { ...envConfig, logoUrl: envConfig.logoUrl || resolvedCompanyLogoUrl(), source: "env" };
  }
  const dbSettings = readDbEmailJsSettings();
  if (dbSettings.serviceId || dbSettings.templateId || dbSettings.publicKey) {
    const dbConfig = getEmailJsConfiguration({
      EMAILJS_SERVICE_ID: dbSettings.serviceId,
      EMAILJS_TEMPLATE_ID: dbSettings.templateId,
      EMAILJS_PUBLIC_KEY: dbSettings.publicKey,
      EMAILJS_PRIVATE_KEY: dbSettings.privateKey,
      EMAILJS_FROM_NAME: dbSettings.fromName,
      EMAILJS_FROM_EMAIL: dbSettings.fromEmail,
      EMAILJS_REPLY_TO: dbSettings.replyTo,
      EMAILJS_LOGO_URL: dbSettings.logoUrl,
    });
    return { ...dbConfig, source: dbConfig.configured ? "database" : "none" };
  }
  return { ...envConfig, logoUrl: envConfig.logoUrl || resolvedCompanyLogoUrl(), source: "none" };
}

function resendConfiguration() {
  const envConfig = getResendConfiguration(process.env);
  return { ...envConfig, source: envConfig.configured ? "env" : "none" };
}

function mailProviderConfiguration() {
  const resend = resendConfiguration();
  const smtp = smtpConfiguration();
  const emailjs = emailJsConfiguration();
  const environmentPreference = (process.env.MAIL_PROVIDER || "").trim().toLowerCase();
  const preference = environmentPreference || (getSetting("mail_provider") || "").trim().toLowerCase();

  if (environmentPreference && !["resend", "emailjs", "smtp", "auto"].includes(environmentPreference)) {
    return {
      provider: "resend",
      configured: false,
      source: "none",
      message: "MAIL_PROVIDER must be resend, emailjs, smtp, or auto.",
      from: resend.fromEmail,
      resend,
      smtp,
      emailjs,
    };
  }

  const localSmtpTest = !isProduction
    && process.env.SMTP_ALLOW_INSECURE_LOCALHOST === "true"
    && ["localhost", "127.0.0.1", "::1"].includes(smtp.transport.host.toLowerCase());
  const authenticatedTlsSmtp = smtp.configured
    && Boolean(smtp.transport.auth?.user)
    && preference !== "legacy-disabled";
  const smtpReady = smtp.configured && (localSmtpTest || authenticatedTlsSmtp);

  const providerConfiguration = (provider) => {
    if (provider === "resend") {
      return {
        provider,
        configured: resend.configured,
        source: resend.source,
        message: resend.configured ? "" : resend.message,
        from: resend.fromEmail,
        resend,
        smtp,
        emailjs,
      };
    }
    if (provider === "emailjs") {
      return {
        provider,
        configured: emailjs.configured,
        source: emailjs.source,
        message: emailjs.configured ? "" : emailjs.message,
        from: emailjs.fromEmail,
        resend,
        smtp,
        emailjs,
      };
    }
    return {
      provider: "smtp",
      configured: smtpReady,
      source: smtpReady ? smtp.source : "none",
      message: smtpReady ? "" : (smtp.message || "SMTP is not ready for delivery."),
      from: smtp.from || COMPANY_SUPPORT_EMAIL,
      resend,
      smtp,
      emailjs,
    };
  };

  if (["resend", "emailjs", "smtp"].includes(preference)) {
    return providerConfiguration(preference);
  }

  if (resend.configured) {
    return {
      provider: "resend",
      configured: true,
      source: resend.source,
      message: "",
      from: resend.fromEmail,
      resend,
      smtp,
      emailjs,
    };
  }
  if (emailjs.configured) {
    return {
      provider: "emailjs",
      configured: true,
      source: emailjs.source,
      message: "",
      from: emailjs.fromEmail,
      resend,
      smtp,
      emailjs,
    };
  }
  if (smtpReady) {
    return { provider: "smtp", configured: true, source: smtp.source, message: "", from: smtp.from, resend, smtp, emailjs };
  }
  return {
    provider: "resend",
    configured: false,
    source: "none",
    message: `${resend.message} ${emailjs.message}`.trim(),
    from: COMPANY_SUPPORT_EMAIL,
    resend,
    smtp,
    emailjs,
  };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new HttpError(status, message);
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function timingSafeStringEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function timingSafeHashEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

function timestamp() {
  return new Date().toISOString();
}

function getSetting(key) {
  return db.prepare("SELECT value FROM company_settings WHERE key = ?").get(key)?.value ?? "";
}

function setSetting(key, value) {
  db.prepare("INSERT INTO company_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value));
}

function withTransaction(operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function settingsObject() {
  return Object.fromEntries(db.prepare("SELECT key, value FROM company_settings").all().map(({ key, value }) => [key, value]));
}

function getCompanyHolidaysMap() {
  const rows = db.prepare("SELECT holiday_date, name FROM company_holidays").all();
  const map = new Map();
  for (const row of rows) {
    map.set(row.holiday_date, row.name);
  }
  return map;
}

function currentDateInZone(zone = getSetting("timezone") || "Asia/Kolkata", date = new Date(), context) {
  if (process.env.NODE_ENV !== "production") {
    const testHeader = context?.headers?.["x-test-date"] || context?.req?.headers?.["x-test-date"];
    if (testHeader && /^\d{4}-\d{2}-\d{2}$/.test(testHeader)) {
      return testHeader;
    }
    if (process.env.TEST_CURRENT_DATE && /^\d{4}-\d{2}-\d{2}$/.test(process.env.TEST_CURRENT_DATE)) {
      return process.env.TEST_CURRENT_DATE;
    }
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function currentTimeInZone(zone = getSetting("timezone") || "Asia/Kolkata", date = new Date(), context) {
  if (process.env.NODE_ENV !== "production") {
    const testHeader = context?.headers?.["x-test-time"] || context?.req?.headers?.["x-test-time"];
    if (testHeader && /^([01]\d|2[0-3]):[0-5]\d$/.test(testHeader)) {
      return testHeader;
    }
    if (process.env.TEST_CURRENT_TIME && /^([01]\d|2[0-3]):[0-5]\d$/.test(process.env.TEST_CURRENT_TIME)) {
      return process.env.TEST_CURRENT_TIME;
    }
  }
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hh = parts.find((p) => p.type === "hour")?.value || "00";
  const mm = parts.find((p) => p.type === "minute")?.value || "00";
  return `${hh === "24" ? "00" : hh}:${mm}`;
}

const MEETING_ALARM_LEAD_MS = 5 * 60_000;

/**
 * Resolve the current instant in UTC, honoring dev/test date and time overrides when active.
 */
function effectiveClockInstant(zone = getSetting("timezone") || "Asia/Kolkata", context = null) {
  const now = new Date();
  if (process.env.NODE_ENV !== "production") {
    const headerDate = context?.headers?.["x-test-date"] || context?.req?.headers?.["x-test-date"];
    const headerTime = context?.headers?.["x-test-time"] || context?.req?.headers?.["x-test-time"];
    const envDate = process.env.TEST_CURRENT_DATE;
    const envTime = process.env.TEST_CURRENT_TIME;
    const dateOverride = headerDate && /^\d{4}-\d{2}-\d{2}$/.test(headerDate)
      ? headerDate
      : (envDate && /^\d{4}-\d{2}-\d{2}$/.test(envDate) ? envDate : null);
    const timeOverride = headerTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(headerTime)
      ? headerTime
      : (envTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(envTime) ? envTime : null);
    if (dateOverride || timeOverride) {
      const targetDate = dateOverride || currentDateInZone(zone, now, context);
      const targetTime = timeOverride || currentTimeInZone(zone, now, context);
      return localDateTimeToUtc(targetDate, targetTime, zone);
    }
  }
  return now;
}

/**
 * Convert an event date + local HH:MM string in the company timezone into a UTC ISO string.
 */
function safeEventStartIso(eventDate, startTime, zone) {
  try {
    return localDateTimeToUtc(eventDate, startTime, zone).toISOString();
  } catch {
    return null;
  }
}

/**
 * Collect active user IDs who should receive the pre-meeting alarm for a scheduled event.
 */
function resolveEventAlarmRecipients(audience, createdBy) {
  const userIds = new Set();
  if (typeof audience === "string" && audience.startsWith("team:")) {
    const teamId = Number(audience.slice(5));
    if (Number.isInteger(teamId) && teamId > 0) {
      const rows = db.prepare(`
        SELECT DISTINCT u.id
        FROM team_members tm
        JOIN employees e ON e.id = tm.employee_id
        JOIN users u ON u.id = e.user_id AND u.active = 1
        WHERE tm.team_id = ?
      `).all(teamId);
      for (const row of rows) userIds.add(row.id);
    }
    if (createdBy) {
      const creator = db.prepare("SELECT id FROM users WHERE id = ? AND active = 1").get(createdBy);
      if (creator) userIds.add(creator.id);
    }
    return [...userIds];
  }
  const activeUsers = db.prepare("SELECT id FROM users WHERE active = 1").all();
  for (const row of activeUsers) userIds.add(row.id);
  return [...userIds];
}

/**
 * Dispatch a one-time 5-minute pre-meeting alarm notification for any upcoming event entering its lead window.
 */
function processUpcomingMeetingAlarms(context = null) {
  const timezone = getSetting("timezone") || "Asia/Kolkata";
  const nowInstant = effectiveClockInstant(timezone, context);
  const nowMs = nowInstant.valueOf();
  const today = currentDateInZone(timezone, nowInstant, context);
  const candidates = db.prepare(`
    SELECT ce.id, ce.title, ce.description, ce.event_date AS eventDate,
           ce.start_time AS startTime, ce.end_time AS endTime,
           ce.audience, ce.created_by AS createdBy,
           creator_emp.id AS creatorEmployeeId
    FROM company_events ce
    LEFT JOIN employees creator_emp ON creator_emp.user_id = ce.created_by
    WHERE ce.event_date IN (?, date(?, '+1 day'))
    ORDER BY ce.event_date ASC, ce.start_time ASC
  `).all(today, today);

  if (!candidates.length) return [];

  const triggeredEventIds = [];
  const markAlert = db.prepare(`
    INSERT OR IGNORE INTO event_reminder_alerts (event_id, user_id, reminder_type)
    VALUES (?, ?, '5m_before')
  `);

  withTransaction(() => {
    for (const ev of candidates) {
      const startIso = safeEventStartIso(ev.eventDate, ev.startTime, timezone);
      if (!startIso) continue;
      const diffMs = Date.parse(startIso) - nowMs;
      if (diffMs < 0 || diffMs > MEETING_ALARM_LEAD_MS) continue;

      const minsLeft = diffMs === 0 ? 0 : Math.max(1, Math.ceil(diffMs / 60_000));
      const alarmTitle = minsLeft === 0
        ? `Meeting starting now: ${ev.title}`
        : `Meeting starting in ${minsLeft} min: ${ev.title}`;
      const alarmMessage = `${ev.title} runs ${ev.startTime}–${ev.endTime} (${ev.eventDate})${ev.description ? ` · ${ev.description}` : ""}.`;
      const recipients = resolveEventAlarmRecipients(ev.audience, ev.createdBy);
      for (const recipientId of recipients) {
        const res = markAlert.run(ev.id, recipientId);
        if (res.changes !== 1) continue;
        notifyUser(recipientId, "meeting_alarm", alarmTitle, alarmMessage, ev.creatorEmployeeId ?? null, {
          kind: "meeting_alarm",
          eventId: ev.id,
          eventDate: ev.eventDate,
          startTime: ev.startTime,
          endTime: ev.endTime,
          minutesUntilStart: minsLeft,
        });
      }
      triggeredEventIds.push(ev.id);
    }
  });
  return triggeredEventIds;
}

function normalizeIdentityText(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizePhoneDigits(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function isTeamLeadForDate(employeeId, date) {
  return Boolean(db.prepare(`
    SELECT 1 FROM team_assignments
    WHERE employee_id = ? AND assignment_role = 'lead' AND start_date <= ? AND end_date >= ?
    UNION
    SELECT 1 FROM team_lead_coverage WHERE employee_id = ? AND coverage_date = ?
    LIMIT 1
  `).get(employeeId, date, date, employeeId, date));
}

function safeUser(user) {
  if (!user) return null;
  const effectiveRole = user.role === "employee" && user.employee_row_id &&
    isTeamLeadForDate(user.employee_row_id, currentDateInZone())
    ? "team_lead"
    : user.role;
  let branch = "Head Office";
  try {
    branch = getSetting("company_branch")?.trim() || "Head Office";
  } catch {}
  return {
    id: user.user_id,
    email: user.email,
    role: effectiveRole,
    employeeId: user.employee_id ?? null,
    name: user.full_name ?? user.email.split("@")[0],
    employmentType: user.employment_type ?? null,
    position: user.position ?? null,
    department: user.department ?? null,
    teamId: user.team_id ?? null,
    team: user.team ?? null,
    branch,
    photoUrl: user.photo_url ?? null,
    mustChangePassword:
      user.role === "ceo" &&
      (() => {
        try {
          return getSetting("admin_bootstrap_password_pending") === "true";
        } catch {
          return false;
        }

      })(),
  };
}

function cookies(header = "") {
  return Object.fromEntries(header.split(";").map((item) => {
    const separator = item.indexOf("=");
    if (separator < 0) return ["", ""];
    return [item.slice(0, separator).trim(), decodeURIComponent(item.slice(separator + 1).trim())];
  }).filter(([key]) => key));
}

function cookieHeader(name, value, maxAge, httpOnly) {
  const parts = [`${name}=${encodeURIComponent(value)}`, "Path=/", "SameSite=Lax"];
  if (typeof maxAge === "number") parts.push(`Max-Age=${maxAge}`);
  if (httpOnly) parts.push("HttpOnly");
  if (isProduction) parts.push("Secure");
  return parts.join("; ");
}

function setCookies(res, values) {
  res.setHeader("Set-Cookie", values);
}

const SESSION_TTL_SECONDS = 16 * 60 * 60;
const SESSION_RENEW_THRESHOLD_MS = 12 * 60 * 60 * 1000;

function csrfToken(res, cookieJar, session, renewedSession = false) {
  if (cookieJar.mm_csrf && (!session || timingSafeHashEqual(hash(cookieJar.mm_csrf), session.csrf_hash))) {
    if (renewedSession && session) {
      setCookies(res, [
        cookieHeader("mm_session", cookieJar.mm_session, null, true),
        cookieHeader("mm_csrf", cookieJar.mm_csrf, SESSION_TTL_SECONDS, false),
      ]);
    }
    return cookieJar.mm_csrf;
  }
  const value = randomBytes(32).toString("base64url");
  if (session) db.prepare("UPDATE sessions SET csrf_hash = ? WHERE token_hash = ?").run(hash(value), session.token_hash);
  setCookies(res, [
    ...(session ? [cookieHeader("mm_session", cookieJar.mm_session, null, true)] : []),
    cookieHeader("mm_csrf", value, SESSION_TTL_SECONDS, false),
  ]);
  return value;
}

function getSession(req, res) {
  const jar = cookies(req.headers.cookie);
  if (!jar.mm_session) return { user: null, csrf: csrfToken(res, jar, null), jar };
  const session = sessions.get(hash(jar.mm_session), timestamp());
  if (!session || !session.active) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(jar.mm_session));
    const csrf = jar.mm_csrf || randomBytes(32).toString("base64url");
    setCookies(res, [cookieHeader("mm_session", "", 0, true), cookieHeader("mm_csrf", csrf, SESSION_TTL_SECONDS, false)]);
    return { user: null, csrf, jar: { ...jar, mm_csrf: csrf } };
  }
  let renewedSession = false;
  const remainingMs = Date.parse(session.expires_at) - Date.now();
  if (!Number.isFinite(remainingMs) || remainingMs < SESSION_RENEW_THRESHOLD_MS) {
    const nextExpiry = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
    db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").run(nextExpiry, session.token_hash);
    session.expires_at = nextExpiry;
    renewedSession = true;
  }
  if (session.role === "employee" && session.employee_row_id && isTeamLeadForDate(session.employee_row_id, currentDateInZone())) {
    session.role = "team_lead";
  }
  return { user: session, csrf: csrfToken(res, jar, session, renewedSession), jar };
}

function requireUser(context) {
  if (!context.user) fail(401, "Please sign in to continue.");
  return context.user;
}

function requireRole(user, ...roles) {
  if (!roles.includes(user.role)) fail(403, "You do not have permission to perform this action.");
}

function requireMobileAttendanceAccess(employee, req) {
  const userAgent = String(req?.headers?.["user-agent"] || "");
  if (!/(android|iphone|ipad|ipod|mobile|windows phone)/i.test(userAgent)) return;
  if (!employee.mobile_attendance_enabled) {
    fail(403, "Mobile check-in and check-out access has not been granted by an admin.");
  }
}

function isPrivateLanHost(hostname) {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    /^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(hostname)
  );
}

function isAllowedRequestOrigin(requestOrigin, req) {
  if (requestOrigin.origin === appUrl.origin) return true;
  if (
    !isProduction &&
    requestOrigin.protocol === "http:" &&
    appUrl.protocol === "http:" &&
    isPrivateLanHost(requestOrigin.hostname) &&
    isPrivateLanHost(appUrl.hostname)
  ) {
    return true;
  }
  if (isProduction && requestOrigin.protocol === "https:") {
    const bareAppHost = appUrl.hostname.replace(/^www\./i, "").toLowerCase();
    const originHostname = requestOrigin.hostname.toLowerCase();
    if (
      originHostname === bareAppHost ||
      originHostname === `www.${bareAppHost}`
    ) {
      return true;
    }
    const incomingHost = String(req.headers["x-forwarded-host"] || req.headers.host || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    const originHost = requestOrigin.host.toLowerCase();
    if (incomingHost && originHost === incomingHost && originHostname.endsWith(".hostingersite.com")) {
      return true;
    }
  }
  return false;
}

function checkRequestOrigin(req) {
  const origin = req.headers.origin;
  if (origin) {
    try {
      const requestOrigin = new URL(origin);
      if (!isAllowedRequestOrigin(requestOrigin, req)) {
        fail(403, "Request origin is not allowed.");
      }
    } catch {
      fail(403, "Request origin is not allowed.");
    }
  } else if (isProduction) {
    fail(403, "A valid request origin is required.");
  }
}

function checkCsrf(req, context) {
  checkRequestOrigin(req);
  const headerToken = req.headers["x-csrf-token"];
  if (typeof headerToken !== "string" || !context.jar.mm_csrf || !timingSafeStringEqual(headerToken, context.jar.mm_csrf)) {
    fail(403, "Your session expired. Refresh the page and try again.");
  }
  if (context.user && !timingSafeHashEqual(hash(headerToken), context.user.csrf_hash)) {
    fail(403, "Your session expired. Refresh the page and try again.");
  }
}
function clientAddress(req) {
  const remote = req.socket?.remoteAddress ?? "unknown";
  const isLoopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
  if (isLoopback) {
    const forwarded = String(req.headers?.["x-real-ip"] || req.headers?.["x-forwarded-for"] || "")
      .split(",")[0]
      ?.trim();
    if (forwarded && /^[0-9a-fA-F:.]{3,45}$/.test(forwarded)) return forwarded;
  }
  return remote;
}

function rateLimit(req, key, limit, windowMs) {
  const address = clientAddress(req);
  const now = Date.now();
  if (attempts.size > 10_000) {
    for (const [entryId, entryValue] of attempts) {
      if (entryValue.until <= now) attempts.delete(entryId);
    }
  }
  const id = `${address}:${key}`;
  const entry = attempts.get(id);
  if (!entry || entry.until <= now) {
    attempts.set(id, { count: 1, until: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > limit) fail(429, "Too many attempts. Please wait before trying again.");
}

async function readBody(req, limitBytes = maxBodyBytes) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limitBytes) fail(413, "Request body is too large.");
    chunks.push(chunk);
  }
  if (!length) return {};
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    fail(400, "Request body must be valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    fail(400, "Request body must be a JSON object.");
  }
  return parsed;
}

function requiredString(value, field, maxLength, minLength = 1) {
  if (typeof value !== "string") fail(400, `${field} is required.`);
  const result = value.trim();
  if (result.length < minLength || result.length > maxLength) fail(400, `${field} must be ${minLength}-${maxLength} characters.`);
  return result;
}

function validateInternProfile(value, employmentType, application) {
  if (employmentType !== "intern") return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(400, "Intern agreement details are required.");
  }
  const experienceLevel = value.experienceLevel;
  if (!["fresher", "experienced"].includes(experienceLevel)) {
    fail(400, "Choose Fresher or Experienced.");
  }
  const designation = requiredString(value.designation, "Intern designation", 120, 2);
  const reportingManager = requiredString(value.reportingManager, "Reporting manager", 120, 2);
  const companyName = typeof value.companyName === "string" ? value.companyName.trim().slice(0, 120) : "";
  const companyContact = typeof value.companyContact === "string" ? value.companyContact.trim().slice(0, 25) : "";
  if (experienceLevel === "experienced") {
    requiredString(companyName, "Previous company name", 120, 2);
    requiredString(companyContact, "Previous company contact number", 25, 10);
  }

  const agreement = value.agreement;
  if (!agreement || typeof agreement !== "object" || Array.isArray(agreement)) {
    fail(400, "Intern agreement acceptance is required.");
  }
  const legalName = requiredString(agreement.legalName, "Typed legal name", 120, 2);
  if (normalizeIdentityText(legalName) !== normalizeIdentityText(application.fullName)) {
    fail(400, "Typed legal name must match your full legal name.");
  }
  if (
    agreement.readComplete !== true
    || agreement.agreeTerms !== true
    || agreement.trueInformation !== true
  ) {
    fail(400, "Complete all three intern agreement acknowledgements.");
  }

  const signatureDataUrl = requiredString(value.signatureDataUrl, "Intern signature", 3 * 1024 * 1024, 20);
  let signature;
  try {
    signature = validateUploadedDataUrl(signatureDataUrl, {
      allowPdf: false,
      maxBytes: 2 * 1024 * 1024,
      fieldLabel: "Intern signature",
    }).dataUrl;
  } catch (error) {
    fail(400, error instanceof Error ? error.message : "Intern signature is invalid.");
  }

  return {
    profile: {
      experienceLevel,
      designation,
      reportingManager,
      ...(experienceLevel === "experienced" ? { companyName, companyContact } : {}),
      agreement: {
        fullName: application.fullName,
        email: application.email,
        mobile: application.phone,
        position: application.position,
        department: application.department,
        startDate: application.proposedJoiningDate,
        reportingManager,
        workMode: application.workMode,
        legalName,
        readComplete: true,
        agreeTerms: true,
        trueInformation: true,
      },
    },
    signature,
  };
}

function requiredPositiveInteger(value, field) {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 1) fail(400, `${field} is invalid.`);
  return result;
}

function validDate(value, field) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(400, `${field} must be a valid date.`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) fail(400, `${field} must be a valid date.`);
  return value;
}

function audit(actor, action, entityType, entityId) {
  db.prepare("INSERT INTO audit_logs(actor_user_id, action, entity_type, entity_id) VALUES (?, ?, ?, ?)").run(actor ?? null, action, entityType, String(entityId));
}

const realtimeClients = new Set();

function publishRealtimeUpdate(topics = ["dashboard"]) {
  if (realtimeClients.size === 0) return;
  const payload = `event: update\ndata: ${JSON.stringify({ topics, at: Date.now() })}\n\n`;
  for (const client of realtimeClients) {
    try {
      if (client.res.writableEnded || client.res.destroyed) {
        realtimeClients.delete(client);
        continue;
      }
      client.res.write(payload);
    } catch {
      realtimeClients.delete(client);
    }
  }
}

function syncProjectStatus(projectId) {
  const id = Number(projectId);
  if (!Number.isSafeInteger(id) || id <= 0) return;
  const stats = db.prepare(`
    SELECT COUNT(*) AS total,
           SUM(CASE WHEN status = 'completed'
                     AND (employee_submitted_at IS NULL OR tl_reviewed_at IS NOT NULL OR admin_reviewed_at IS NOT NULL)
                    THEN 1 ELSE 0 END) AS completed
    FROM team_tasks
    WHERE project_id = ?
  `).get(id);
  const total = Number(stats?.total ?? 0);
  const completed = Number(stats?.completed ?? 0);
  if (total === 0) return;
  const now = timestamp();
  if (completed === total) {
    db.prepare(`
      UPDATE team_projects
      SET status = 'completed',
          completed_at = COALESCE(completed_at, ?),
          updated_at = ?
      WHERE id = ?
    `).run(now, now, id);
  } else {
    db.prepare(`
      UPDATE team_projects
      SET status = 'ongoing',
          completed_at = NULL,
          updated_at = ?
      WHERE id = ?
    `).run(now, id);
  }
}

function notifyUser(userId, category, title, message, actorEmployeeId = null, metadata = null) {
  const metadataJson = metadata ? JSON.stringify(metadata) : null;
  db.prepare(
    "INSERT INTO notifications(user_id, category, title, message, actor_employee_id, metadata_json) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(userId, category, title, message, actorEmployeeId ?? null, metadataJson);
  publishRealtimeUpdate(["dashboard", "notifications"]);
}

function encryptPayload(payload) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

function decryptPayload(value) {
  const [iv, tag, encrypted] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8"));
}

function deleteApplicationCommunications(email, references, removeRecipientMessages = false) {
  const applicationReferences = [...new Set(references.filter(Boolean))];
  if (removeRecipientMessages && email) {
    db.prepare("DELETE FROM email_outbox WHERE recipient = ? COLLATE NOCASE").run(email);
  }
  const reviewMessages = db.prepare(`
    SELECT id, encrypted_payload AS encryptedPayload
    FROM email_outbox
    WHERE subject = 'Registration application requires review'
  `).all();
  for (const message of reviewMessages) {
    const payload = decryptPayload(message.encryptedPayload);
    if (typeof payload.text === "string" && applicationReferences.some((reference) => payload.text.includes(reference))) {
      db.prepare("DELETE FROM email_outbox WHERE id = ?").run(message.id);
    }
  }
  for (const reference of applicationReferences) {
    db.prepare("DELETE FROM notifications WHERE instr(message, ?) > 0").run(reference);
  }
}

function queueEmailMessage(recipient, subject, text, html, meta = null) {
  const mailConfig = mailProviderConfiguration();
  if (!recipient || !mailConfig.configured) return null;
  const result = db.prepare("INSERT INTO email_outbox(recipient, subject, encrypted_payload) VALUES (?, ?, ?)").run(
    recipient,
    subject,
    encryptPayload({ text, ...(html ? { html } : {}), ...(meta ? { meta } : {}) }),
  );
  return Number(result.lastInsertRowid);
}

function queueEmail(recipient, subject, text, html, meta = null) {
  return queueEmailMessage(recipient, subject, text, html, meta) !== null;
}

function classifySmtpFailure(error) {
  const rawCode = error && typeof error === "object" && typeof error.code === "string"
    ? error.code
    : "SMTP_DELIVERY_FAILED";
  const safeCode = /^[A-Z0-9_]+$/.test(rawCode) ? rawCode : "SMTP_DELIVERY_FAILED";
  const responseCode = error && typeof error === "object" && typeof error.responseCode === "number"
    ? error.responseCode
    : null;
  if (safeCode === "EAUTH" || responseCode === 535) {
    return {
      safeCode,
      userMessage: "SMTP authentication failed (EAUTH). For Gmail/Workspace, use a 16-character Google App Password in SMTP Password, and ensure SMTP Username matches the Gmail account.",
    };
  }
  if (responseCode === 550 || responseCode === 553) {
    return {
      safeCode,
      userMessage: `Sender address rejected (${responseCode}). Ensure From Email matches your authenticated SMTP Username or verified domain alias.`,
    };
  }
  if (["ECONNECTION", "ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "ESOCKET"].includes(safeCode)) {
    return {
      safeCode,
      userMessage: `Could not connect to the local SMTP test server (${safeCode}). Check the server's EmailJS configuration for company email delivery.`,
    };
  }
  return {
    safeCode,
    userMessage: `SMTP delivery failed (${safeCode}).`,
  };
}

function prepareSmtpMailOptions({ from, to, subject, text, html, extraAttachments = [] }) {
  const safeExtras = Array.isArray(extraAttachments) ? extraAttachments : [];
  if (!html) {
    return {
      from,
      to,
      subject,
      text,
      ...(safeExtras.length ? { attachments: safeExtras } : {}),
    };
  }
  const normalizedHtml = html.replace(
    /(<img\b(?=[^>]*\bdata-company-logo=["']true["'])[^>]*\bsrc=["'])[^"']+(["'][^>]*>)/i,
    `$1cid:${COMPANY_LOGO_CID}$2`,
  );
  const needsCidLogo = normalizedHtml.includes(`cid:${COMPANY_LOGO_CID}`);
  const attachments = [
    ...(needsCidLogo
      ? [
          {
            filename: "Company_Logo.png",
            content: COMPANY_LOGO_BUFFER,
            cid: COMPANY_LOGO_CID,
            contentType: "image/png",
            contentDisposition: "inline",
          },
        ]
      : []),
    ...safeExtras,
  ];
  return {
    from,
    to,
    subject,
    text,
    html: normalizedHtml,
    ...(attachments.length ? { attachments } : {}),
  };
}

/**
 * Dispatches an email through EmailJS REST API, flagging browser-only restrictions when no private access token is accepted.
 */
async function sendViaEmailJs(emailjsConfig, { to, toName, subject, text, html, meta }) {
  const templateParams = buildEmailJsTemplateParams(emailjsConfig, {
    to,
    toName,
    subject,
    text,
    html,
    meta,
    logoUrl: resolveEmailLogoSrc(appUrl.origin, emailjsConfig.logoUrl || resolvedCompanyLogoUrl()),
  });
  if (emailJsTemplateParamsByteLength(templateParams) > EMAILJS_TEMPLATE_PARAMS_MAX_BYTES) {
    return {
      ok: false,
      browserRequired: false,
      templateParams,
      userMessage: "Email content exceeds the safe 48 KiB EmailJS template-variable limit. Shorten the message or remove embedded assets.",
    };
  }
  const requestBody = {
    service_id: emailjsConfig.serviceId,
    template_id: emailjsConfig.templateId,
    user_id: emailjsConfig.publicKey,
    ...(emailjsConfig.privateKey ? { accessToken: emailjsConfig.privateKey } : {}),
    template_params: templateParams,
  };
  try {
    const response = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) {
      return { ok: true, templateParams };
    }
    const bodyText = (await response.text().catch(() => "")).trim().slice(0, 240);
    const nonBrowserBlocked = response.status === 403 && (
      !emailjsConfig.privateKey ||
      /non-browser|server-side|client-side|browser|strict|private key|access|disabled/i.test(bodyText)
    );
    return {
      ok: false,
      browserRequired: nonBrowserBlocked,
      templateParams,
      userMessage: nonBrowserBlocked
        ? "Enable Hybrid/Server-side requests in EmailJS and configure EMAILJS_PRIVATE_KEY on the server."
        : `EmailJS rejected delivery (${response.status}): ${bodyText || "Verify Service ID, Template ID, and Public Key."}`,
    };
  } catch (error) {
    return {
      ok: false,
      browserRequired: false,
      templateParams,
      userMessage: `Could not reach EmailJS API (${error instanceof Error ? error.message : "network error"}).`,
    };
  }
}

/**
 * Dispatches full HTML & plain-text transactional email via Resend HTTPS API.
 */
async function sendViaResend(resendConfig, { to, subject, text, html, extraAttachments = [] }) {
  const normalizedHtml = html?.replace(
    /(<img\b(?=[^>]*\bdata-company-logo=["']true["'])[^>]*\bsrc=["'])[^"']+(["'][^>]*>)/i,
    `$1cid:${COMPANY_LOGO_CID}$2`,
  );
  const resendAttachments = Array.isArray(extraAttachments)
    ? extraAttachments
      .filter((att) => att?.filename && Buffer.isBuffer(att.content))
      .map((att) => ({ filename: att.filename, content: att.content.toString("base64") }))
    : [];
  if (normalizedHtml?.includes(`cid:${COMPANY_LOGO_CID}`)) {
    resendAttachments.unshift({
      filename: "Company_Logo.png",
      content: COMPANY_LOGO_BUFFER.toString("base64"),
      content_id: COMPANY_LOGO_CID,
    });
  }
  try {
    const response = await fetch(`${resendConfig.apiBaseUrl}/emails`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendConfig.apiKey}`,
      },
      body: JSON.stringify({
        from: resendConfig.fromHeader,
        to: [to],
        reply_to: resendConfig.replyTo,
        subject,
        ...(normalizedHtml ? { html: normalizedHtml } : {}),
        ...(text ? { text } : {}),
        ...(resendAttachments.length ? { attachments: resendAttachments } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) {
      const payload = await response.json().catch(() => ({}));
      return { ok: true, id: payload.id || null };
    }
    const bodyText = (await response.text().catch(() => "")).trim().slice(0, 240);
    return {
      ok: false,
      userMessage: `Resend rejected delivery (${response.status}): ${bodyText || "Verify RESEND_API_KEY and sender domain."}`,
    };
  } catch (error) {
    return {
      ok: false,
      userMessage: `Could not reach Resend API (${error instanceof Error ? error.message : "network error"}).`,
    };
  }
}

function companionSmtpTransportConfig(baseTransport) {
  if (!baseTransport.requireTLS) return null;
  if (Number(baseTransport.port) === 465) {
    return { ...baseTransport, port: 587, secure: false, requireTLS: true };
  }
  if (Number(baseTransport.port) === 587) {
    return { ...baseTransport, port: 465, secure: true, requireTLS: true };
  }
  return null;
}

/**
 * Verifies or delivers over SMTP, automatically trying companion TLS port (465 <-> 587) on connection/socket failures.
 */
async function executeSmtpOperation(smtpConfig, callback) {
  const primary = nodemailer.createTransport(smtpConfig.transport);
  try {
    return await callback(primary);
  } catch (primaryError) {
    const safeCode = typeof primaryError?.code === "string" ? primaryError.code : "";
    const fallbackTransport = ["ECONNECTION", "ECONNREFUSED", "ETIMEDOUT", "ESOCKET"].includes(safeCode)
      ? companionSmtpTransportConfig(smtpConfig.transport)
      : null;
    if (!fallbackTransport) throw primaryError;
    const secondary = nodemailer.createTransport(fallbackTransport);
    try {
      return await callback(secondary);
    } finally {
      try {
        secondary.close?.();
      } catch {}
    }
  } finally {
    try {
      primary.close?.();
    } catch (closeError) {
      console.error("SMTP transport close failed", { error: closeError?.code ?? "SMTP_CLOSE_FAILED" });
    }
  }
}

function smtpTransport() {
  const configuration = smtpConfiguration();
  return configuration.configured ? nodemailer.createTransport(configuration.transport) : null;
}

async function deliverOutboxMessage(message, transport, mailConfig) {
  const claimed = db.prepare("UPDATE email_outbox SET status = 'sending', attempts = attempts + 1 WHERE id = ? AND status = 'pending'").run(message.id);
  if (claimed.changes !== 1) return { sent: false, browserRequired: false };
  let payload;
  try {
    payload = decryptPayload(message.encrypted_payload);
  } catch (error) {
    db.prepare("UPDATE email_outbox SET status = 'pending', last_error = ? WHERE id = ?")
      .run(`Outbox payload could not be decrypted (${error.code ?? "DECRYPTION_FAILED"})`, message.id);
    return { sent: false, browserRequired: false };
  }

  const extraAttachments = payload.meta?.resumeAttachment?.contentBase64
    ? [
        {
          filename: String(payload.meta.resumeAttachment.filename || "resume.pdf"),
          content: Buffer.from(payload.meta.resumeAttachment.contentBase64, "base64"),
          contentType: String(payload.meta.resumeAttachment.contentType || "application/pdf"),
        },
      ]
    : [];

  if (mailConfig.provider === "resend") {
    const res = await sendViaResend(mailConfig.resend, {
      to: message.recipient,
      subject: message.subject,
      text: payload.text,
      html: payload.html,
      extraAttachments,
    });
    if (res.ok) {
      db.prepare("UPDATE email_outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE id = ?").run(timestamp(), message.id);
      return { sent: true, browserRequired: false };
    }
    db.prepare("UPDATE email_outbox SET status = CASE WHEN attempts >= 8 THEN 'failed' ELSE 'pending' END, last_error = ? WHERE id = ?")
      .run(res.userMessage, message.id);
    return { sent: false, browserRequired: false };
  }

  if (mailConfig.provider === "emailjs") {
    const safeMeta = payload.meta ? { ...payload.meta } : undefined;
    if (safeMeta) delete safeMeta.resumeAttachment;
    const res = await sendViaEmailJs(mailConfig.emailjs, {
      to: message.recipient,
      toName: payload.meta?.fullName,
      subject: message.subject,
      text: payload.text,
      html: payload.html,
      meta: safeMeta,
    });
    if (res.ok) {
      db.prepare("UPDATE email_outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE id = ?").run(timestamp(), message.id);
      return { sent: true, browserRequired: false };
    }
    if (res.browserRequired) {
      db.prepare("UPDATE email_outbox SET status = 'pending', attempts = MAX(0, attempts - 1), last_error = ? WHERE id = ?")
        .run("EMAILJS_BROWSER_REQUIRED", message.id);
      return { sent: false, browserRequired: true, templateParams: res.templateParams };
    }
    db.prepare("UPDATE email_outbox SET status = CASE WHEN attempts >= 8 THEN 'failed' ELSE 'pending' END, last_error = ? WHERE id = ?")
      .run(res.userMessage, message.id);
    return { sent: false, browserRequired: false };
  }

  try {
    const mailOptions = prepareSmtpMailOptions({
      from: mailConfig.from,
      to: message.recipient,
      subject: message.subject,
      text: payload.text,
      html: payload.html,
      extraAttachments,
    });
    if (transport) {
      await transport.sendMail(mailOptions);
    } else {
      await executeSmtpOperation(mailConfig.smtp, async (activeTransport) => {
        await activeTransport.sendMail(mailOptions);
      });
    }
    db.prepare("UPDATE email_outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE id = ?").run(timestamp(), message.id);
    return { sent: true, browserRequired: false };
  } catch (error) {
    const { userMessage } = classifySmtpFailure(error);
    db.prepare("UPDATE email_outbox SET status = CASE WHEN attempts >= 8 THEN 'failed' ELSE 'pending' END, last_error = ? WHERE id = ?")
      .run(userMessage, message.id);
    return { sent: false, browserRequired: false };
  }
}

async function deliverOutboxMessageDetailed(messageId) {
  if (!messageId) return { sent: false, browserRelay: null };
  const mailConfig = mailProviderConfiguration();
  if (!mailConfig.configured) return { sent: false, browserRelay: null };
  const message = db.prepare("SELECT * FROM email_outbox WHERE id = ? AND status = 'pending' AND attempts < 8").get(messageId);
  if (!message) return { sent: false, browserRelay: null };
  const result = await deliverOutboxMessage(message, null, mailConfig);
  if (result.sent) return { sent: true, browserRelay: null };
  if (result.browserRequired && mailConfig.provider === "emailjs") {
    return {
      sent: false,
      browserRelay: {
        provider: "emailjs",
        outboxId: message.id,
        serviceId: mailConfig.emailjs.serviceId,
        templateId: mailConfig.emailjs.templateId,
        publicKey: mailConfig.emailjs.publicKey,
        templateParams: result.templateParams,
      },
    };
  }
  return { sent: false, browserRelay: null };
}

async function deliverOutboxMessageById(messageId) {
  const result = await deliverOutboxMessageDetailed(messageId);
  return result.sent;
}

async function drainOutbox() {
  if (drainingOutbox) return;
  drainingOutbox = true;
  let transport = null;
  try {
    const mailConfig = mailProviderConfiguration();
    if (!mailConfig.configured) return;
    if (mailConfig.provider === "smtp") {
      transport = nodemailer.createTransport(mailConfig.smtp.transport);
    }
    for (let pass = 0; pass < 10; pass += 1) {
      const messages = db.prepare("SELECT * FROM email_outbox WHERE status = 'pending' AND attempts < 8 ORDER BY id LIMIT 10").all();
      if (!messages.length) break;
      for (const message of messages) {
        await deliverOutboxMessage(message, transport, mailConfig);
      }
    }
  } catch (error) {
    console.error("Email outbox drain failed", { error: error.code ?? "OUTBOX_ERROR" });
  } finally {
    try {
      transport?.close?.();
    } catch (error) {
      console.error("SMTP transport close failed", { error: error.code ?? "SMTP_CLOSE_FAILED" });
    }
    drainingOutbox = false;
  }
}

function getEmployeeForUser(user) {
  const employee = db.prepare("SELECT * FROM employees WHERE user_id = ?").get(user.user_id);
  if (!employee) fail(403, "An active employee profile is required for this action.");
  return employee;
}

function getEmployeeTeamIds(employeeId, date = currentDateInZone()) {
  return db.prepare(`
    SELECT team_id AS teamId
    FROM team_assignments
    WHERE employee_id = ? AND start_date <= ? AND end_date >= ?
    ORDER BY team_id
  `).all(employeeId, date, date).map((row) => Number(row.teamId));
}

function getLeadTeamIds(employeeId, date = currentDateInZone()) {
  const rows = db.prepare(`
    SELECT team_id AS teamId
    FROM team_assignments
    WHERE employee_id = ? AND assignment_role = 'lead' AND start_date <= ? AND end_date >= ?
    UNION
    SELECT team_id AS teamId
    FROM team_lead_coverage
    WHERE employee_id = ? AND coverage_date = ?
  `).all(employeeId, date, date, employeeId, date);
  return rows.map((row) => Number(row.teamId));
}

function hideOwnTeamLeadReviewData(rows, user, employeeIdField) {
  if (user.role !== "team_lead") return rows;
  const privateFields = new Set([
    "tlReaction", "tlPoints", "tlReviewNote", "tlReviewedAt", "reviewedByName",
    "adminPoints", "adminReaction", "adminReviewNote", "adminReviewedAt",
    "adminReviewedByName", "verifiedScore", "verifiedAt", "verified",
  ]);
  return rows.map((row) => {
    if (Number(row[employeeIdField]) !== user.employee_row_id) return row;
    return Object.fromEntries(Object.entries(row).filter(([key]) => !privateFields.has(key)));
  });
}

function canAccessEmployee(user, employeeId) {
  if (user.role === "ceo" || user.role === "hr") return true;
  if (user.role !== "team_lead" || user.employee_row_id === employeeId) return user.employee_row_id === employeeId;
  const teamIds = getLeadTeamIds(user.employee_row_id);
  return teamIds.some((teamId) => db.prepare(`
    SELECT 1 FROM team_assignments
    WHERE team_id = ? AND employee_id = ? AND start_date <= ? AND end_date >= ?
  `).get(teamId, employeeId, currentDateInZone(), currentDateInZone()));
}

function listVisibleEmployees(user) {
  const select = `
    SELECT e.id, e.employee_id AS employeeId, e.full_name AS name, u.role, e.employment_type AS employmentType,
           e.position, d.name AS department,
           COALESCE((SELECT group_concat(team_names.name, ', ')
             FROM (SELECT DISTINCT assigned_team.name
                   FROM team_assignments assignment
                   JOIN teams assigned_team ON assigned_team.id = assignment.team_id
                   WHERE assignment.employee_id = e.id
                     AND assignment.start_date <= ? AND assignment.end_date >= ?
                   ORDER BY assigned_team.name) team_names), t.name) AS team,
           u.active, u.restricted_at AS restrictedAt,
           e.archived_at AS archivedAt, e.photo_url AS photoUrl
    FROM employees e
    JOIN users u ON u.id = e.user_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN teams t ON t.id = e.team_id
  `;
  const today = currentDateInZone();
  if (user.role === "ceo" || user.role === "hr") return db.prepare(`${select} ORDER BY e.full_name`).all(today, today);
  const teamIds = getEmployeeTeamIds(user.employee_row_id, today);
  if (teamIds.length) {
    const placeholders = teamIds.map(() => "?").join(", ");
    return db.prepare(`${select}
      JOIN team_assignments visible_assignment ON visible_assignment.employee_id = e.id
      WHERE visible_assignment.team_id IN (${placeholders})
        AND visible_assignment.start_date <= ? AND visible_assignment.end_date >= ?
        AND u.restricted_at IS NULL AND e.archived_at IS NULL
      GROUP BY e.id ORDER BY e.full_name
    `).all(today, today, ...teamIds, today, today);
  }
  return db.prepare(`${select} WHERE e.id = ? AND u.restricted_at IS NULL AND e.archived_at IS NULL`).all(today, today, user.employee_row_id);
}

function makeSession(res, userId) {
  const rawSession = randomBytes(32).toString("base64url");
  const csrf = randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions(token_hash, csrf_hash, user_id, expires_at) VALUES (?, ?, ?, ?)").run(
    hash(rawSession),
    hash(csrf),
    userId,
    new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString(),
  );
  setCookies(res, [
    cookieHeader("mm_session", rawSession, null, true),
    cookieHeader("mm_csrf", csrf, SESSION_TTL_SECONDS, false),
  ]);
  return { rawSession, csrf };
}

function activePeopleSummary(today, employeeIds = null) {
  if (Array.isArray(employeeIds) && employeeIds.length === 0) return [];
  const scope = Array.isArray(employeeIds)
    ? `AND e.id IN (${employeeIds.map(() => "?").join(",")})`
    : "";
  const params = Array.isArray(employeeIds)
    ? [today, today, today, ...employeeIds]
    : [today, today, today];
  return db.prepare(`
    SELECT e.id, e.full_name AS name, e.employee_id AS employeeId, u.email AS email, u.role,
           e.position AS position,
           e.employment_type AS employmentType, e.photo_url AS photoUrl,
           e.team_id AS teamId, t.name AS team,
           u.active AS accountActive,
           CASE
             WHEN leave.id IS NOT NULL THEN 'on_leave'
             WHEN attendance.id IS NOT NULL AND attendance.check_out IS NULL AND attendance.status IN ('active', 'working') THEN 'active'
             WHEN attendance.id IS NOT NULL AND attendance.check_out IS NULL AND attendance.status = 'on_break' THEN 'on_break'
             WHEN attendance.id IS NOT NULL AND attendance.check_out IS NOT NULL THEN 'checked_out'
             ELSE 'not_checked_in'
           END AS workdayActivity,
           CASE
             WHEN leave.id IS NOT NULL THEN
               CASE LOWER(leave_type.name)
                 WHEN 'sick leave' THEN CASE leave.status WHEN 'pending' THEN 'sick_leave_pending' ELSE 'sick_leave' END
                 WHEN 'casual leave' THEN CASE leave.status WHEN 'pending' THEN 'casual_leave_pending' ELSE 'casual_leave' END
                 WHEN 'personal leave request' THEN CASE leave.status WHEN 'pending' THEN 'personal_leave_pending' ELSE 'personal_leave' END
                 WHEN 'annual leave' THEN CASE leave.status WHEN 'pending' THEN 'annual_leave_pending' ELSE 'annual_leave' END
                 WHEN 'unpaid leave' THEN CASE leave.status WHEN 'pending' THEN 'unpaid_leave_pending' ELSE 'unpaid_leave' END
                 ELSE CASE leave.status WHEN 'pending' THEN 'leave_pending' ELSE 'leave' END
               END
             WHEN attendance.id IS NOT NULL AND attendance.check_out IS NULL AND attendance.status IN ('active', 'working') THEN 'active'
             ELSE 'inactive'
           END AS status,
           CASE
             WHEN leave.id IS NOT NULL THEN
               CASE WHEN leave.status = 'pending' THEN 'Pending ' ELSE '' END || leave_type.name
             WHEN attendance.id IS NOT NULL AND attendance.check_out IS NULL AND attendance.status IN ('active', 'working') THEN 'Active'
             ELSE 'Inactive'
           END AS statusLabel,
           leave_type.name AS leaveType,
           leave.status AS leaveStatus,
           attendance.check_in AS todayCheckIn,
           attendance.check_out AS todayCheckOut,
           attendance.checkout_reason AS todayCheckoutReason,
           attendance.worked_minutes AS todayWorkedMinutes,
           attendance.break_minutes AS todayBreakMinutes
    FROM employees e
    JOIN users u ON u.id = e.user_id
    LEFT JOIN leave_requests leave ON leave.id = (
      SELECT candidate.id FROM leave_requests candidate
      WHERE candidate.employee_id = e.id
        AND candidate.status IN ('pending', 'approved')
        AND candidate.start_date <= ? AND candidate.end_date >= ?
      ORDER BY CASE candidate.status WHEN 'approved' THEN 0 ELSE 1 END, candidate.id DESC
      LIMIT 1
    )
    LEFT JOIN leave_types leave_type ON leave_type.id = leave.leave_type_id
    LEFT JOIN teams t ON t.id = e.team_id
    LEFT JOIN attendance_records attendance ON attendance.employee_id = e.id
      AND attendance.attendance_date = ?
    WHERE u.restricted_at IS NULL AND e.archived_at IS NULL
    ${scope}
    ORDER BY e.full_name
  `).all(...params);
}

function buildPersonalAttendanceSnapshot(employee, today, settings, holidaysMap, expectedMinutes) {
  let attendance = db.prepare(`
    SELECT id, employee_id AS employeeId, attendance_date AS date, attendance_date,
           check_in AS checkIn, check_out AS checkOut, worked_minutes AS workedMinutes,
           check_in, check_out, worked_minutes,
           break_minutes AS breakMinutes, break_minutes,
           status, checkout_reason AS checkoutReason, checkout_reason,
           checkout_note AS checkoutNote, checkout_note
    FROM attendance_records WHERE employee_id = ? AND attendance_date = ?
  `).get(employee.id, today);

  if (!attendance) {
    attendance = db.prepare(`
      SELECT id, employee_id AS employeeId, attendance_date AS date, attendance_date,
             check_in AS checkIn, check_out AS checkOut, worked_minutes AS workedMinutes,
             check_in, check_out, worked_minutes,
             break_minutes AS breakMinutes, break_minutes,
             status, checkout_reason AS checkoutReason, checkout_reason,
             checkout_note AS checkoutNote, checkout_note
      FROM attendance_records WHERE employee_id = ? AND check_out IS NULL
      ORDER BY attendance_date DESC, check_in DESC LIMIT 1
    `).get(employee.id);
  }

  let activeBreak = null;
  let totalBreakMinutes = attendance?.break_minutes ?? 0;
  if (attendance && !attendance.check_out) {
    activeBreak = db.prepare(`
      SELECT * FROM attendance_breaks WHERE attendance_record_id = ? AND break_end IS NULL ORDER BY break_start DESC LIMIT 1
    `).get(attendance.id);
    const breakSumRow = db.prepare(`
      SELECT SUM(MAX(0, CAST((julianday(COALESCE(break_end, 'now')) - julianday(break_start)) * 1440 AS INTEGER))) AS total
      FROM attendance_breaks WHERE attendance_record_id = ?
    `).get(attendance.id);
    totalBreakMinutes = breakSumRow?.total || 0;
  }

  const elapsedSessionMinutes = attendance
    ? Math.max(0, Math.floor(((attendance.check_out ? Date.parse(attendance.check_out) : Date.now()) - Date.parse(attendance.check_in)) / 60000))
    : null;
  const liveWorkedMinutes = attendance
    ? (attendance.check_out
        ? (attendance.worked_minutes ?? 0)
        : Math.max(0, elapsedSessionMinutes - totalBreakMinutes))
    : null;
  const sessionStatus = attendance
    ? (attendance.check_out ? "completed" : (activeBreak ? "on_break" : "active"))
    : null;

  const progress = liveWorkedMinutes !== null
    ? attendanceProgress(liveWorkedMinutes, expectedMinutes)
    : null;

  const liveAttendance = attendance
    ? {
        ...attendance,
        status: sessionStatus,
        workedMinutes: liveWorkedMinutes,
        worked_minutes: liveWorkedMinutes,
        breakMinutes: totalBreakMinutes,
        break_minutes: totalBreakMinutes,
        activeBreakStart: activeBreak?.break_start ?? null,
        activeWorkMinutes: liveWorkedMinutes,
        elapsedSessionMinutes,
        progress,
      }
    : null;

  const attendanceTrend = db.prepare(`
    SELECT attendance_date AS date, 1 AS present,
      CASE
        WHEN worked_minutes IS NOT NULL THEN worked_minutes
        WHEN check_out IS NULL THEN MAX(0, CAST((julianday('now') - julianday(check_in)) * 1440 AS INTEGER) - COALESCE(break_minutes, 0))
        ELSE 0
      END AS averageMinutes,
      status,
      check_in AS checkIn,
      check_out AS checkOut,
      break_minutes AS breakMinutes
    FROM attendance_records
    WHERE employee_id = ? AND attendance_date >= date(?, '-365 days') AND attendance_date <= ?
    ORDER BY attendance_date
  `).all(employee.id, today, today);

  if (liveAttendance) {
    const recordDate = liveAttendance.date || liveAttendance.attendance_date || today;
    const existingTrend = attendanceTrend.find((item) => item.date === recordDate);
    if (existingTrend) {
      existingTrend.averageMinutes = liveWorkedMinutes;
      existingTrend.status = liveAttendance.status;
      existingTrend.breakMinutes = totalBreakMinutes;
      existingTrend.checkIn = liveAttendance.checkIn;
      existingTrend.checkOut = liveAttendance.checkOut;
    } else {
      attendanceTrend.push({
        date: recordDate,
        present: 1,
        averageMinutes: liveWorkedMinutes,
        status: liveAttendance.status,
        checkIn: liveAttendance.checkIn,
        checkOut: liveAttendance.checkOut,
        breakMinutes: totalBreakMinutes,
      });
    }
  }

  const rawEmployeeRecords = db.prepare(`
    SELECT attendance_date AS date, check_in AS checkIn, check_out AS checkOut,
           worked_minutes AS workedMinutes, break_minutes AS breakMinutes, status
    FROM attendance_records
    WHERE employee_id = ? AND attendance_date >= date(?, '-30 days') AND attendance_date <= ?
  `).all(employee.id, today, today);
  const employeeRecordsMap = new Map(rawEmployeeRecords.map((r) => [r.date, r]));

  const employeeApprovedLeaves = db.prepare(`
    SELECT start_date, end_date FROM leave_requests
    WHERE employee_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= date(?, '-30 days')
  `).all(employee.id, today, today);

  const employeeExceptions = new Set(db.prepare(`
    SELECT attendance_date FROM attendance_exceptions
    WHERE employee_id = ? AND status != 'resolved' AND attendance_date >= date(?, '-30 days') AND attendance_date <= ?
  `).all(employee.id, today, today).map((r) => r.attendance_date));

  const attendanceReport = [];
  const startDay = new Date(`${today}T00:00:00Z`);
  for (let offset = 29; offset >= 0; offset -= 1) {
    const d = new Date(startDay);
    d.setUTCDate(d.getUTCDate() - offset);
    const dayStr = d.toISOString().slice(0, 10);
    const isToday = dayStr === today;
    const dayPolicy = evaluateAttendanceDayPolicy(dayStr, holidaysMap);
    const rec = isToday && liveAttendance && liveAttendance.attendance_date === dayStr ? liveAttendance : employeeRecordsMap.get(dayStr);
    const hasApprovedLeave = employeeApprovedLeaves.some((l) => l.start_date <= dayStr && l.end_date >= dayStr);
    const hasException = employeeExceptions.has(dayStr);

    let status = "not_recorded";
    let workedMins = null;
    let pct = null;

    if (rec) {
      workedMins = rec.workedMinutes ?? rec.worked_minutes ?? null;
      if (rec.check_out || rec.checkOut) {
        status = "completed";
      } else if (rec.status === "on_break") {
        status = "on_break";
      } else {
        status = "working";
      }
      if (expectedMinutes && expectedMinutes > 0 && workedMins !== null) {
        pct = Math.min(100, Math.round((workedMins / expectedMinutes) * 100));
      }
    } else if (hasApprovedLeave) {
      status = "approved_leave";
      pct = expectedMinutes ? 100 : null;
    } else if (hasException) {
      status = "exception";
      pct = 0;
    } else if (!dayPolicy.isWorkingDay) {
      if (dayPolicy.reason === "sunday" || dayPolicy.reason === "second_saturday") {
        status = "weekly_off";
      } else {
        status = "company_holiday";
      }
    } else {
      status = "not_recorded";
      pct = expectedMinutes ? 0 : null;
    }

    attendanceReport.push({
      date: dayStr,
      present: rec ? 1 : 0,
      expected: dayPolicy.isWorkingDay && !hasApprovedLeave ? 1 : 0,
      approvedLeave: hasApprovedLeave ? 1 : 0,
      reviewRequired: hasException ? 1 : 0,
      attendancePercent: pct,
      status,
      workedMinutes: workedMins,
      holidayName: dayPolicy.holidayName || null,
      breakMinutes: rec?.break_minutes ?? rec?.breakMinutes ?? 0,
    });
  }

  return {
    attendance,
    liveAttendance,
    liveWorkedMinutes,
    elapsedSessionMinutes,
    attendanceTrend,
    attendanceReport,
    attendanceAutomation: {
      standardWorkMinutes: ATTENDANCE_TARGET_MINUTES,
      activeWorkMinutes: liveWorkedMinutes,
      elapsedSessionMinutes,
    },
    pendingAutoReports: db.prepare(`
      SELECT r.id AS attendanceRecordId, r.attendance_date AS workDate,
             r.check_in AS checkIn, r.check_out AS checkOut,
             a.report_due_at AS dueAt,
             CASE WHEN a.report_due_at < ? THEN 'overdue' ELSE 'pending' END AS status
      FROM attendance_records r
      JOIN attendance_automation a ON a.attendance_record_id = r.id
      WHERE r.employee_id = ? AND a.auto_closed_at IS NOT NULL AND a.report_submitted_at IS NULL
      ORDER BY r.attendance_date DESC LIMIT 10
    `).all(timestamp(), employee.id),
    todayWorkReport: attendance?.id ? db.prepare(`
      SELECT id, work_summary AS workSummary, project_reference AS projectReference,
             blockers, submitted_at AS submittedAt
      FROM daily_work_reports WHERE attendance_record_id = ?
    `).get(attendance.id) || null : null,
    recentAttendance: db.prepare("SELECT attendance_date AS date, check_in AS checkIn, check_out AS checkOut, worked_minutes AS workedMinutes, break_minutes AS breakMinutes, checkout_reason AS checkoutReason, checkout_note AS checkoutNote, work_completion_level AS workCompletionLevel, status FROM attendance_records WHERE employee_id = ? ORDER BY attendance_date DESC, check_in DESC LIMIT 7").all(employee.id),
  };
}

function buildWorkScoreSummary(employeeIds = null) {
  if (Array.isArray(employeeIds) && employeeIds.length === 0) {
    return {
      verifiedCount: 0,
      totalReviewed: 0,
      verifiedAverageScore: null,
      averagePoints: null,
      averageCompletionPercent: null,
    };
  }
  const taskScope = Array.isArray(employeeIds)
    ? `WHERE task.assigned_to IN (${employeeIds.map(() => "?").join(",")})`
    : "";
  const taskStats = db.prepare(`
    SELECT COUNT(task.verified_at) AS verifiedCount,
           COUNT(task.tl_points) AS totalReviewed,
           ROUND(AVG(task.verified_score), 1) AS verifiedAverageScore,
           ROUND(AVG(task.tl_points), 1) AS averagePoints,
           ROUND(AVG(CASE task.status WHEN 'completed' THEN 100 WHEN 'in_progress' THEN 50 WHEN 'blocked' THEN 25 ELSE 0 END), 1) AS averageCompletionPercent
    FROM team_tasks task
    ${taskScope}
  `).get(...(Array.isArray(employeeIds) ? employeeIds : []));
  return {
    verifiedCount: Number(taskStats?.verifiedCount ?? 0),
    totalReviewed: Number(taskStats?.totalReviewed ?? 0),
    verifiedAverageScore: taskStats?.verifiedAverageScore ?? null,
    averagePoints: taskStats?.averagePoints ?? null,
    averageCompletionPercent: taskStats?.averageCompletionPercent ?? null,
  };
}

function buildDashboard(user, context) {
  const settings = settingsObject();
  const today = currentDateInZone(settings.timezone, undefined, context);
  const holidaysMap = getCompanyHolidaysMap();
  const attendanceDayPolicy = evaluateAttendanceDayPolicy(today, holidaysMap);
  const expectedMinutes = ATTENDANCE_TARGET_MINUTES;
  const attendancePercentMinutes = expectedMinutes ?? 0;
  if (user.role === "ceo" || user.role === "hr") {
    return {
      role: user.role,
      today,
      attendanceDayPolicy,
      settings,
      emailConfigured: mailProviderConfiguration().configured,
      employees: db.prepare("SELECT COUNT(*) AS value FROM employees e JOIN users u ON u.id = e.user_id WHERE u.active = 1 AND u.restricted_at IS NULL AND e.archived_at IS NULL").get().value,
      totalPeople: db.prepare("SELECT COUNT(*) AS value FROM employees e JOIN users u ON u.id = e.user_id WHERE u.restricted_at IS NULL AND e.archived_at IS NULL").get().value,
      interns: db.prepare("SELECT COUNT(*) AS value FROM employees e JOIN users u ON u.id = e.user_id WHERE e.employment_type = 'intern' AND u.active = 1 AND u.restricted_at IS NULL AND e.archived_at IS NULL").get().value,
      activePeople: activePeopleSummary(today),
      present: db.prepare(`
        SELECT COUNT(DISTINCT a.employee_id) AS value FROM attendance_records a
        JOIN employees e ON e.id = a.employee_id
        JOIN users u ON u.id = e.user_id
        WHERE a.attendance_date = ? AND u.active = 1 AND u.restricted_at IS NULL AND e.archived_at IS NULL
      `).get(today).value,
      pendingApplications: db.prepare("SELECT COUNT(*) AS value FROM employee_applications WHERE status = 'pending'").get().value,
      pendingLeaves: db.prepare(`
        SELECT COUNT(*) AS value
        FROM leave_requests lr
        JOIN employees e ON e.id = lr.employee_id
        JOIN users u ON u.id = e.user_id
        WHERE lr.status = 'pending' AND u.active = 1 AND u.restricted_at IS NULL AND e.archived_at IS NULL
      `).get().value,
      workScoreSummary: buildWorkScoreSummary(null),
      attendanceExceptions: db.prepare("SELECT COUNT(*) AS value FROM attendance_exceptions WHERE attendance_date = ? AND status != 'resolved'").get(today).value,
      emailQueue: db.prepare("SELECT status, COUNT(*) AS count FROM email_outbox GROUP BY status").all(),
      attendanceTrend: db.prepare(`
        SELECT a.attendance_date AS date, COUNT(*) AS present,
          ROUND(AVG(CASE
            WHEN a.worked_minutes IS NOT NULL THEN a.worked_minutes
            WHEN a.check_out IS NULL THEN MAX(0, CAST((julianday('now') - julianday(a.check_in)) * 1440 AS INTEGER))
            ELSE 0
          END), 0) AS averageMinutes
        FROM attendance_records a
        JOIN employees e ON e.id = a.employee_id
        JOIN users u ON u.id = e.user_id
        WHERE a.attendance_date >= date(?, '-365 days') AND a.attendance_date <= ?
          AND u.restricted_at IS NULL AND e.archived_at IS NULL
        GROUP BY a.attendance_date ORDER BY a.attendance_date
      `).all(today, today),
      attendanceReport: db.prepare(`
        WITH RECURSIVE calendar(day) AS (
          SELECT date(?, '-365 days')
          UNION ALL
          SELECT date(day, '+1 day') FROM calendar WHERE day < ?
        )
        SELECT calendar.day AS date,
          (SELECT COUNT(*) FROM attendance_records a
           JOIN employees e ON e.id = a.employee_id
           JOIN users u ON u.id = e.user_id AND u.active = 1
           WHERE a.attendance_date = calendar.day AND e.proposed_joining_date <= calendar.day
             AND u.restricted_at IS NULL AND e.archived_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM leave_requests lr
               WHERE lr.employee_id = e.id AND lr.status = 'approved'
                 AND lr.start_date <= calendar.day AND lr.end_date >= calendar.day
             )) AS present,
          (SELECT COUNT(*) FROM employees e JOIN users u ON u.id = e.user_id AND u.active = 1
           WHERE e.proposed_joining_date <= calendar.day
             AND u.restricted_at IS NULL AND e.archived_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM leave_requests lr
               WHERE lr.employee_id = e.id AND lr.status = 'approved'
                 AND lr.start_date <= calendar.day AND lr.end_date >= calendar.day
             )) AS expected,
          (SELECT COUNT(DISTINCT lr.employee_id) FROM leave_requests lr
           JOIN employees e ON e.id = lr.employee_id
           JOIN users u ON u.id = e.user_id AND u.active = 1
           WHERE lr.status = 'approved' AND lr.start_date <= calendar.day AND lr.end_date >= calendar.day
             AND u.restricted_at IS NULL AND e.archived_at IS NULL
             AND e.proposed_joining_date <= calendar.day) AS approvedLeave,
          (SELECT COUNT(*) FROM attendance_exceptions x
           WHERE x.attendance_date = calendar.day AND x.status = 'review_required') AS reviewRequired,
          CASE WHEN (
            SELECT COUNT(*) FROM employees e JOIN users u ON u.id = e.user_id AND u.active = 1
            WHERE e.proposed_joining_date <= calendar.day
              AND u.restricted_at IS NULL AND e.archived_at IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM leave_requests lr
                WHERE lr.employee_id = e.id AND lr.status = 'approved'
                  AND lr.start_date <= calendar.day AND lr.end_date >= calendar.day
              )
          ) > 0 THEN ROUND(100.0 * COALESCE((
            SELECT SUM(CASE
              WHEN a.worked_minutes IS NOT NULL THEN MIN(a.worked_minutes, ?)
              WHEN a.check_out IS NULL THEN MIN(MAX(0, CAST((julianday('now') - julianday(a.check_in)) * 1440 AS INTEGER)), ?)
              ELSE 0
            END) FROM attendance_records a
            JOIN employees e ON e.id = a.employee_id
            JOIN users u ON u.id = e.user_id AND u.active = 1
            WHERE a.attendance_date = calendar.day AND e.proposed_joining_date <= calendar.day
              AND u.restricted_at IS NULL AND e.archived_at IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM leave_requests lr
                WHERE lr.employee_id = e.id AND lr.status = 'approved'
                  AND lr.start_date <= calendar.day AND lr.end_date >= calendar.day
              )
          ), 0) / NULLIF((
            SELECT COUNT(*) * ? FROM employees e JOIN users u ON u.id = e.user_id AND u.active = 1
            WHERE e.proposed_joining_date <= calendar.day
              AND u.restricted_at IS NULL AND e.archived_at IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM leave_requests lr
                WHERE lr.employee_id = e.id AND lr.status = 'approved'
                  AND lr.start_date <= calendar.day AND lr.end_date >= calendar.day
              )
          ), 0), 0) ELSE 0 END AS attendancePercent
        FROM calendar
        WHERE strftime('%w', calendar.day) != '0'
          AND NOT (strftime('%w', calendar.day) = '6' AND CAST(strftime('%d', calendar.day) AS INTEGER) BETWEEN 8 AND 14)
          AND NOT EXISTS (SELECT 1 FROM company_holidays h WHERE h.holiday_date = calendar.day)
        ORDER BY calendar.day
      `).all(today, today, attendancePercentMinutes, attendancePercentMinutes, attendancePercentMinutes),
      departmentDistribution: db.prepare(`
        SELECT COALESCE(d.name, 'Unassigned') AS name, COUNT(*) AS count
        FROM employees e JOIN users u ON u.id = e.user_id
        LEFT JOIN departments d ON d.id = e.department_id
        WHERE u.active = 1 AND u.restricted_at IS NULL AND e.archived_at IS NULL
        GROUP BY d.name ORDER BY count DESC, name
      `).all(),
      recentApplications: db.prepare("SELECT reference, full_name AS name, employment_type AS employmentType, status, created_at AS createdAt FROM employee_applications ORDER BY id DESC LIMIT 5").all(),
      attendance: db.prepare(`
        SELECT e.id AS employeeRowId, e.full_name AS name, e.employee_id AS employeeId,
               e.position AS position, u.role AS role, u.email AS email,
               a.attendance_date AS date, e.photo_url AS photoUrl, a.check_in AS checkIn, a.check_out AS checkOut,
               a.worked_minutes AS workedMinutes, a.break_minutes AS breakMinutes
        FROM attendance_records a JOIN employees e ON e.id = a.employee_id JOIN users u ON u.id = e.user_id
        WHERE a.attendance_date = ? AND u.restricted_at IS NULL AND e.archived_at IS NULL
        ORDER BY a.check_in DESC LIMIT 8
      `).all(today),
    };
  }
  if (user.role === "team_lead") {
    const visible = listVisibleEmployees(user);
    const employeeIds = visible.map((employee) => employee.id);
    const placeholders = employeeIds.map(() => "?").join(",");
    const teamAttendance = employeeIds.length ? db.prepare(`
      SELECT e.id AS employeeRowId, e.full_name AS name, e.employee_id AS employeeId,
             e.position AS position, u.role AS role, u.email AS email,
             a.attendance_date AS date, e.photo_url AS photoUrl, a.check_in AS checkIn, a.check_out AS checkOut,
             a.worked_minutes AS workedMinutes, a.break_minutes AS breakMinutes
      FROM attendance_records a JOIN employees e ON e.id = a.employee_id JOIN users u ON u.id = e.user_id
      WHERE a.attendance_date = ? AND e.id IN (${placeholders}) ORDER BY a.check_in DESC
    `).all(today, ...employeeIds) : [];
    const trend = employeeIds.length ? db.prepare(`
      SELECT attendance_date AS date, COUNT(*) AS present, ROUND(AVG(worked_minutes), 0) AS averageMinutes
      FROM attendance_records
      WHERE attendance_date >= date(?, '-365 days') AND attendance_date <= ? AND employee_id IN (${placeholders})
      GROUP BY attendance_date ORDER BY attendance_date
    `).all(today, today, ...employeeIds) : [];
    const exceptions = employeeIds.length ? db.prepare(`
      SELECT x.attendance_date AS date, x.deadline_at AS deadlineAt, x.status, e.full_name AS name
      FROM attendance_exceptions x JOIN employees e ON e.id = x.employee_id
      WHERE x.status != 'resolved' AND x.employee_id IN (${placeholders}) ORDER BY x.attendance_date DESC
    `).all(...employeeIds) : [];
    const pendingTeamLeaves = employeeIds.length ? db.prepare(`
      SELECT COUNT(*) AS value FROM leave_requests
      WHERE status = 'pending' AND employee_id IN (${placeholders})
    `).get(...employeeIds).value : 0;
    const leadEmployee = db.prepare("SELECT * FROM employees WHERE user_id = ?").get(user.user_id);
    const personal = leadEmployee
      ? buildPersonalAttendanceSnapshot(leadEmployee, today, settings, holidaysMap, expectedMinutes)
      : null;
    return {
      role: user.role,
      today,
      attendanceDayPolicy,
      mobileAttendanceEnabled: Boolean(leadEmployee?.mobile_attendance_enabled),
      approvedLeaveToday: Boolean(leadEmployee && db.prepare(`
        SELECT id FROM leave_requests
        WHERE employee_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?
        LIMIT 1
      `).get(leadEmployee.id, today, today)),
      settings,
      teamMembers: visible.filter((employee) => employee.active).length,
      activePeople: activePeopleSummary(today, employeeIds),
      present: teamAttendance.length,
      pendingLeaves: pendingTeamLeaves,
      attendanceExceptions: exceptions.length,
      workScoreSummary: buildWorkScoreSummary(employeeIds),
      attendanceTrend: trend,
      attendance: teamAttendance,
      personalAttendance: personal?.liveAttendance ?? null,
      personalAttendanceTrend: personal?.attendanceTrend ?? [],
      personalAttendanceReport: personal?.attendanceReport ?? [],
      attendanceAutomation: personal?.attendanceAutomation,
      pendingAutoReports: personal?.pendingAutoReports ?? [],
      exceptions,
    };
  }
  const employee = getEmployeeForUser(user);
  const personal = buildPersonalAttendanceSnapshot(employee, today, settings, holidaysMap, expectedMinutes);

  const leaves = db.prepare(`
    SELECT lr.id, lr.start_date AS startDate, lr.end_date AS endDate, lr.status, lt.name AS leaveType,
           lr.working_days_count AS workingDays, lr.pay_treatment AS payTreatment,
           lr.requires_ceo_approval AS requiresCeoApproval
    FROM leave_requests lr JOIN leave_types lt ON lt.id = lr.leave_type_id
    WHERE lr.employee_id = ? ORDER BY lr.id DESC LIMIT 5
  `).all(employee.id);

  // Calculate 25 Paid Leaves Entitlement & Balance
  const yearStr = today.slice(0, 4);
  const approvedPaidRow = db.prepare(`
    SELECT COALESCE(SUM(working_days_count), 0) AS used
    FROM leave_requests lr
    JOIN leave_types lt ON lt.id = lr.leave_type_id
    WHERE lr.employee_id = ? AND lr.status = 'approved' AND lt.paid = 1
      AND strftime('%Y', lr.start_date) = ?
  `).get(employee.id, yearStr);
  const usedPaidDays = approvedPaidRow?.used ?? 0;
  const entitledPaidDays = 25;
  const remainingPaidDays = Math.max(0, entitledPaidDays - usedPaidDays);
  const leaveBalance = {
    entitled: entitledPaidDays,
    used: usedPaidDays,
    remaining: remainingPaidDays,
  };

  return {
    role: user.role,
    today,
    attendanceDayPolicy,
    mobileAttendanceEnabled: Boolean(employee.mobile_attendance_enabled),
    approvedLeaveToday: Boolean(db.prepare(`
      SELECT id FROM leave_requests
      WHERE employee_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?
      LIMIT 1
    `).get(employee.id, today, today)),
    settings,
    attendance: personal.liveAttendance,
    pendingLeaves: db.prepare("SELECT COUNT(*) AS value FROM leave_requests WHERE employee_id = ? AND status = 'pending'").get(employee.id).value,
    leaveTypes: db.prepare("SELECT id, name, paid FROM leave_types WHERE active = 1 ORDER BY name").all(),
    leaves,
    leaveBalance,
    attendanceAutomation: personal.attendanceAutomation,
    pendingAutoReports: personal.pendingAutoReports,
    todayWorkReport: personal.todayWorkReport,
    exceptions: db.prepare("SELECT attendance_date AS date, deadline_at AS deadlineAt, status FROM attendance_exceptions WHERE employee_id = ? ORDER BY id DESC LIMIT 5").all(employee.id),
    recentAttendance: personal.recentAttendance,
    attendanceTrend: personal.attendanceTrend,
    attendanceReport: personal.attendanceReport,
  };
}

function getApplicationVerification(context) {
  const rawToken = context.jar.mm_application;
  if (!rawToken) fail(401, "Your application session expired. Start your application again.");
  const sessionHash = hash(rawToken);
  const verification = db.prepare("SELECT * FROM application_verifications WHERE session_hash = ?").get(sessionHash);
  if (!verification || Date.now() - Date.parse(verification.created_at) > 30 * 60 * 1000) {
    if (verification) db.prepare("DELETE FROM application_verifications WHERE session_hash = ?").run(sessionHash);
    fail(401, "Your application session expired. Start your application again.");
  }
  return { sessionHash, verification };
}

function startApplicationVerification(body, context, res) {
  rateLimit(context.req, "application-session", 10, 60 * 60 * 1000);
  const invitation = getValidInvitationByToken(body.invitationToken);
  const firstName = typeof body.firstName === "string" ? body.firstName.trim().slice(0, 60) : "";
  const lastName = typeof body.lastName === "string" ? body.lastName.trim().slice(0, 60) : "";
  const fullName = (firstName && lastName ? `${firstName} ${lastName}` : body.fullName) || invitation.fullName;
  if (fullName.length < 2 || fullName.length > 120) fail(400, "Full legal name must be 2-120 characters.");
  if (context.jar.mm_application) {
    db.prepare("DELETE FROM application_verifications WHERE session_hash = ?").run(hash(context.jar.mm_application));
  }
  const rawToken = randomBytes(32).toString("base64url");
  const sessionHash = hash(rawToken);
  db.prepare("DELETE FROM application_verifications WHERE created_at < ?").run(new Date(Date.now() - 30 * 60 * 1000).toISOString());
  db.prepare("INSERT INTO application_verifications(session_hash, full_name, invitation_id) VALUES (?, ?, ?)")
    .run(sessionHash, fullName, invitation.id);
  setCookies(res, [cookieHeader("mm_application", rawToken, 30 * 60, true)]);
  return { status: 200, body: { ok: true, expiresInMinutes: 30 } };
}

function getVerifiedEmail(value) {
  const email = requiredString(value, "Personal email", 254, 5).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "Enter a valid email address.");
  return email;
}

function normalizeInvitationToken(value) {
  if (typeof value !== "string") return "";
  let token = value.replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  if (token.includes("%")) {
    try {
      token = decodeURIComponent(token);
    } catch {
      // Keep raw trimmed token if percent-decoding fails.
    }
  }
  return token.replace(/[.,;)>\]'"]+$/, "").trim();
}

function getValidInvitationByToken(value) {
  const token = normalizeInvitationToken(value);
  if (token.length < 40 || token.length > 120) {
    fail(403, "This registration invitation is invalid, expired, or already used. Contact HR for a new link.");
  }
  const invitation = db.prepare(`
    SELECT id, email, full_name AS fullName, expires_at AS expiresAt
    FROM application_invitations
    WHERE token_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?
  `).get(hash(token), timestamp());
  if (!invitation) fail(403, "This registration invitation is invalid, expired, revoked, or removed. Contact HR for a new link.");
  return invitation;
}

function getActiveInvitationById(id) {
  if (!Number.isSafeInteger(id)) {
    fail(403, "This registration invitation is invalid, expired, or already used. Contact HR for a new link.");
  }
  const invitation = db.prepare(`
    SELECT id, email, full_name AS fullName, expires_at AS expiresAt
    FROM application_invitations
    WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?
  `).get(id, timestamp());
  if (!invitation) fail(403, "This registration invitation is invalid, expired, or already used. Contact HR for a new link.");
  return invitation;
}

async function createApplicationInvitation(body, context) {
  const user = requireUser(context);
  requireRole(user, "ceo");
  rateLimit(context.req, `application-invites:${user.user_id}`, 30, 60 * 60 * 1000);
  const fullName = requiredString(body.fullName, "Candidate name", 120, 2);
  const email = getVerifiedEmail(body.email);
  const rawToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const inviteUrl = `${employeePortalUrl}?invite=${encodeURIComponent(rawToken)}`;
  const expiryLabel = new Intl.DateTimeFormat("en", {
    dateStyle: "medium", timeStyle: "short", timeZone: process.env.COMPANY_TIMEZONE || "Asia/Kolkata",
  }).format(new Date(expiresAt));
  const emailContent = applicationInviteEmail({
    name: fullName,
    inviteUrl,
    expiresAt: expiryLabel,
    appUrl: appUrl.origin,
    logoUrl: resolvedCompanyLogoUrl(),
  });
  const created = withTransaction(() => {
    const existing = db.prepare(`
      SELECT 1 FROM users WHERE email = ? COLLATE NOCASE
      UNION ALL SELECT 1 FROM employee_applications WHERE email = ? COLLATE NOCASE AND status = 'pending'
      UNION ALL SELECT 1 FROM application_invitations
        WHERE email = ? COLLATE NOCASE AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?
      LIMIT 1
    `).get(email, email, email, timestamp());
    if (existing) fail(409, "An account, pending application, or active invitation already exists for this email.");
    const result = db.prepare(`
      INSERT INTO application_invitations(email, full_name, token_hash, invited_by, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(email, fullName, hash(rawToken), user.user_id, expiresAt);
    const emailMessageId = queueEmailMessage(email, emailContent.subject, emailContent.text, emailContent.html, {
      fullName,
      inviteUrl,
      kind: "invitation",
    });
    audit(user.user_id, "application.invitation_created", "application_invitation", Number(result.lastInsertRowid));
    return { id: Number(result.lastInsertRowid), email, fullName, expiresAt, emailMessageId, invitationUrl: inviteUrl };
  });
  let emailQueued = false;
  let emailError = "";
  let browserRelay = null;
  const activeMail = mailProviderConfiguration();
  if (created.emailMessageId) {
    const delivered = await deliverOutboxMessageDetailed(created.emailMessageId);
    const message = db.prepare("SELECT status, last_error FROM email_outbox WHERE id = ?").get(created.emailMessageId);
    emailQueued = delivered.sent || message?.status === "sent";
    browserRelay = delivered.browserRelay;
    if (!emailQueued && !browserRelay) {
      emailError = message?.last_error
        || (message?.status === "pending" ? "Email is queued but delivery is still pending." : "Email delivery failed.");
    }
  } else {
    emailError = activeMail.message;
  }
  const { emailMessageId, ...response } = created;
  return {
    status: 201,
    body: {
      ...response,
      emailQueued,
      emailError,
      mailProvider: activeMail.provider,
      ...(browserRelay ? { browserRelay } : {}),
    },
  };
}

async function resendApplicationInvitation(invitationId, context) {
  const user = requireUser(context);
  requireRole(user, "ceo");
  rateLimit(context.req, `application-invites:${user.user_id}`, 30, 60 * 60 * 1000);
  const rawToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const inviteUrl = `${employeePortalUrl}?invite=${encodeURIComponent(rawToken)}`;
  const expiryLabel = new Intl.DateTimeFormat("en", {
    dateStyle: "medium", timeStyle: "short", timeZone: process.env.COMPANY_TIMEZONE || "Asia/Kolkata",
  }).format(new Date(expiresAt));

  const updated = withTransaction(() => {
    const existing = db.prepare(`
      SELECT id, email, full_name AS fullName
      FROM application_invitations
      WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL
    `).get(invitationId);
    if (!existing) fail(404, "Active invitation not found or it has already been used or revoked.");
    db.prepare(`
      UPDATE application_invitations SET token_hash = ?, expires_at = ?
      WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL
    `).run(hash(rawToken), expiresAt, invitationId);
    const emailContent = applicationInviteEmail({
      name: existing.fullName,
      inviteUrl,
      expiresAt: expiryLabel,
      appUrl: appUrl.origin,
      logoUrl: resolvedCompanyLogoUrl(),
    });
    const emailMessageId = queueEmailMessage(existing.email, emailContent.subject, emailContent.text, emailContent.html, {
      fullName: existing.fullName,
      inviteUrl,
      kind: "invitation",
    });
    audit(user.user_id, "application.invitation_resent", "application_invitation", invitationId);
    return { id: existing.id, email: existing.email, fullName: existing.fullName, expiresAt, emailMessageId, invitationUrl: inviteUrl };
  });

  let emailQueued = false;
  let emailError = "";
  let browserRelay = null;
  const activeMail = mailProviderConfiguration();
  if (updated.emailMessageId) {
    const delivered = await deliverOutboxMessageDetailed(updated.emailMessageId);
    const message = db.prepare("SELECT status, last_error FROM email_outbox WHERE id = ?").get(updated.emailMessageId);
    emailQueued = delivered.sent || message?.status === "sent";
    browserRelay = delivered.browserRelay;
    if (!emailQueued && !browserRelay) {
      emailError = message?.last_error || "Email delivery failed.";
    }
  } else {
    emailError = activeMail.message;
  }
  const { emailMessageId, ...response } = updated;
  return {
    status: 200,
    body: {
      ...response,
      emailQueued,
      emailError,
      mailProvider: activeMail.provider,
      ...(browserRelay ? { browserRelay } : {}),
    },
  };
}

async function sendApplicationOtp(body, context) {
  const { sessionHash, verification } = getApplicationVerification(context);
  const invitation = getActiveInvitationById(verification.invitation_id);
  const contact = getVerifiedEmail(body.email);
  if (contact !== invitation.email.toLowerCase()) fail(403, "Use the email address HR invited to continue registration.");
  const mailConfiguration = mailProviderConfiguration();
  if (!mailConfiguration.configured) {
    fail(503, mailConfiguration.message);
  }
  const existing = db.prepare(`
    SELECT 1 FROM users WHERE email = ? COLLATE NOCASE
    UNION ALL SELECT 1 FROM employee_applications WHERE email = ? COLLATE NOCASE AND status = 'pending'
    LIMIT 1
  `).get(contact, contact);
  if (existing) fail(409, "An account or pending application already uses that email address.");
  rateLimit(context.req, `application-otp:email:${hash(contact)}`, 5, 60 * 60 * 1000);
  const code = createApplicationOtp();
  const codeHash = hash(`${sessionHash}:email:${code}`);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  const otpMail = applicationOtpEmail({
    name: verification.full_name,
    code,
    expiryMinutes: 10,
    appUrl: appUrl.origin,
    logoUrl: resolvedCompanyLogoUrl(),
  });
  if (mailConfiguration.configured) {
    if (mailConfiguration.provider === "resend") {
      const sent = await sendViaResend(mailConfiguration.resend, {
        to: contact,
        subject: otpMail.subject,
        text: otpMail.text,
        html: otpMail.html,
      });
      if (!sent.ok) {
        console.error("Application Resend OTP delivery failed");
        fail(502, `The email verification code could not be delivered. ${sent.userMessage}`);
      }
    } else if (mailConfiguration.provider === "emailjs") {
      const sent = await sendViaEmailJs(mailConfiguration.emailjs, {
        to: contact,
        toName: verification.full_name,
        subject: otpMail.subject,
        text: otpMail.text,
        html: otpMail.html,
        meta: { fullName: verification.full_name, otpCode: code },
      });
      if (!sent.ok) {
        console.error("Application EmailJS OTP delivery failed");
        fail(502, `The email verification code could not be delivered. ${sent.userMessage}`);
      }
    } else {
      try {
        await executeSmtpOperation(mailConfiguration.smtp, async (transport) => {
          await transport.sendMail(
            prepareSmtpMailOptions({
              from: mailConfiguration.from,
              to: contact,
              ...otpMail,
            }),
          );
        });
      } catch (error) {
        const { safeCode, userMessage } = classifySmtpFailure(error);
        console.error("Application email OTP delivery failed", { error: safeCode });
        fail(502, `The email verification code could not be delivered. ${userMessage}`);
      }
    }
  }
  db.prepare("UPDATE application_verifications SET email = ?, email_code_hash = ?, email_expires_at = ?, email_verified_at = NULL, email_attempts = 0 WHERE session_hash = ?")
    .run(contact, codeHash, expiresAt, sessionHash);
  const destination = contact.replace(/(^.).*(@.*$)/, "$1••••$2");
  return { status: 200, body: {
    ok: true,
    channel: "email",
    expiresInMinutes: 10,
    destination,
  } };
}

function verifyApplicationOtp(body, context) {
  const code = requiredString(body.code, "Verification code", 6, 6).toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) fail(400, "Enter the six-character code from your message.");
  return withTransaction(() => {
    const { sessionHash, verification } = getApplicationVerification(context);
    const invitation = getActiveInvitationById(verification.invitation_id);
    if (verification.email !== invitation.email.toLowerCase()) fail(403, "Use the email address HR invited to continue registration.");
    if (verification.email_verified_at) return { status: 200, body: { ok: true, verified: true } };
    if (!verification.email_code_hash || !verification.email_expires_at || Date.parse(verification.email_expires_at) <= Date.now()) {
      fail(400, "This verification code is missing or expired. Request a new code.");
    }
    if (verification.email_attempts >= 5) fail(429, "Too many incorrect codes. Request a new verification code.");
    if (!timingSafeHashEqual(hash(`${sessionHash}:email:${code}`), verification.email_code_hash)) {
      db.prepare("UPDATE application_verifications SET email_attempts = email_attempts + 1 WHERE session_hash = ?").run(sessionHash);
      fail(400, "That verification code is incorrect. Check it and try again.");
    }
    const verifiedAt = timestamp();
    db.prepare("UPDATE application_verifications SET email_verified_at = ?, email_code_hash = NULL, email_expires_at = NULL, email_attempts = 0 WHERE session_hash = ?")
      .run(verifiedAt, sessionHash);
    return { status: 200, body: { ok: true, verified: true } };
  });
}

function createApplication(body, context) {
  const { sessionHash, verification } = getApplicationVerification(context);
  const invitation = getActiveInvitationById(verification.invitation_id);
  if (!verification.email || !verification.email_verified_at) fail(400, "Verify your email address before submitting the application.");
  const email = verification.email;
  if (email.toLowerCase() !== invitation.email.toLowerCase()) fail(403, "Use the email address HR invited to continue registration.");
  const firstName = typeof body.firstName === "string" ? body.firstName.trim().slice(0, 60) : "";
  const lastName = typeof body.lastName === "string" ? body.lastName.trim().slice(0, 60) : "";
  const fullName = (firstName && lastName ? `${firstName} ${lastName}` : verification.full_name) || "Applicant";
  const phone = typeof body.phone === "string" ? body.phone.trim().slice(0, 25) : (typeof body.mobile === "string" ? body.mobile.trim().slice(0, 25) : "");
  const address = requiredString(body.address, "Current residential address", 600, 5);
  const emergencyName = requiredString(body.emergencyName, "Emergency contact name", 120, 2);
  const emergencyRelationship = requiredString(body.emergencyRelationship, "Emergency contact relationship", 60, 2);
  const emergencyPhone = requiredString(body.emergencyPhone, "Emergency contact phone", 25, 10);

  const normPhone = normalizePhoneDigits(phone);
  const normEmergencyPhone = normalizePhoneDigits(emergencyPhone);
  if (normPhone && normEmergencyPhone && normPhone === normEmergencyPhone) {
    fail(400, "Emergency contact phone number cannot match your personal mobile number.");
  }

  const employmentType = body.employmentType;
  if (!["employee", "intern"].includes(employmentType)) fail(400, "Choose employee or intern.");
  const bloodGroup = typeof body.bloodGroup === "string" ? body.bloodGroup.trim().toUpperCase() : "";
  if (!BLOOD_GROUPS.has(bloodGroup)) fail(400, "Choose a valid blood group.");
  const experienceLevel = employmentType === "employee" ? body.experienceLevel : null;
  if (employmentType === "employee" && !["fresher", "experienced"].includes(experienceLevel)) {
    fail(400, "Choose Fresher or Experienced.");
  }
  let experienceYears = null;
  let experienceMonths = null;
  if (experienceLevel === "experienced") {
    const parseExperienceCount = (value, label, maximum) => {
      const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > maximum) {
        fail(400, `${label} must be a whole number between 0 and ${maximum}.`);
      }
      return parsed;
    };
    experienceYears = parseExperienceCount(body.experienceYears, "Years of experience", 50);
    experienceMonths = parseExperienceCount(body.experienceMonths, "Months of experience", 11);
    if (experienceYears === 0 && experienceMonths === 0) {
      fail(400, "Experienced applicants must enter at least one month of experience.");
    }
  }
  const position = requiredString(body.position, "Requested position", 120, 2);
  const department = typeof body.department === "string" ? body.department.trim().slice(0, 100) : "";
  const workMode = ["hybrid", "onsite", "remote"].includes(body.workMode) ? body.workMode : "hybrid";
  const proposedJoiningDate = (typeof body.proposedJoiningDate === "string" && body.proposedJoiningDate.trim())
    ? validDate(body.proposedJoiningDate, "Proposed joining date")
    : currentDateInZone();
  // Discussed monthly salary is optional while payroll settings are commented out.
  const discussedSalary = typeof body.discussedSalary === "string" ? body.discussedSalary.trim().slice(0, 50) : "";
  const education = requiredString(body.education, "Highest educational qualification", 60, 3);
  if (!Object.hasOwn(EDUCATION_DOCUMENTS_BY_LEVEL, education)) {
    fail(400, "Choose a valid highest educational qualification.");
  }
  const rawPassword = requiredString(body.password, "Password", 256, 12);
  if (!/[A-Z]/.test(rawPassword)) fail(400, "Password must include at least one capital letter (A-Z).");
  if (!/[0-9]/.test(rawPassword)) fail(400, "Password must include at least one number (0-9).");
  if (!/[^A-Za-z0-9]/.test(rawPassword)) fail(400, "Password must include at least one special character (!@#$%^&*...).");
  const passwordHash = hashPassword(rawPassword);
  if (body.privacyAcknowledged !== true) fail(400, "Please acknowledge the privacy notice to submit.");

  const internAcceptance = validateInternProfile(body.internProfile, employmentType, {
    fullName,
    email,
    phone,
    position,
    department,
    proposedJoiningDate,
    workMode,
  });

  let photoUrl = null;
  if (typeof body.photoUrl === "string" && body.photoUrl.trim()) {
    try {
      photoUrl = validateUploadedDataUrl(body.photoUrl, {
        allowPdf: false,
        maxBytes: MAX_APPLICATION_DOCUMENT_BYTES,
        fieldLabel: "Profile photo",
      }).dataUrl;
    } catch (error) {
      fail(400, error instanceof Error ? error.message : "Profile photo must be a valid JPG, PNG, or WebP image (max 2 MB).");
    }
  }

  const encryptedDocs = [];
  const requiredEducationDocs = APPLICATION_DOCUMENTS.filter((spec) =>
    EDUCATION_DOCUMENTS_BY_LEVEL[education].includes(spec.key)
  );
  const requiredIdentityDocs = APPLICATION_DOCUMENTS.filter((spec) =>
    ["panFront", "aadharFront", "aadharBack"].includes(spec.key)
  );
  const requiredDocuments = [
    ...requiredEducationDocs,
    ...requiredIdentityDocs,
    ...(employmentType === "employee" && experienceLevel === "experienced"
      ? EMPLOYEE_EXPERIENCE_DOCUMENTS
      : []),
    ...(employmentType === "intern" && internAcceptance?.profile.experienceLevel === "experienced"
      ? INTERN_EXPERIENCE_DOCUMENTS
      : []),
  ];
  const requiredDocumentKeys = new Set(requiredDocuments.map((spec) => spec.key));
  for (const spec of ALL_APPLICATION_DOCUMENTS) {
    const raw = body[spec.key];
    let rawDataUrl = raw;
    let rawFileName = "";
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      rawDataUrl = raw.dataUrl;
      rawFileName = typeof raw.fileName === "string" ? raw.fileName.trim() : "";
    }
    if (typeof rawDataUrl !== "string" || !rawDataUrl.trim()) {
      if (requiredDocumentKeys.has(spec.key)) fail(400, `${spec.label} is required.`);
      continue;
    }
    let validated;
    try {
      validated = validateUploadedDataUrl(rawDataUrl, {
        allowPdf: true,
        maxBytes: MAX_APPLICATION_DOCUMENT_BYTES,
        fieldLabel: spec.label,
      });
      if (validated.mimeType !== "application/pdf") {
        fail(400, `${spec.label} must be a PDF file.`);
      }
    } catch (error) {
      fail(400, error instanceof Error ? error.message : `${spec.label} must be a valid PDF file.`);
    }
    const ext = "pdf";
    const cleanName = rawFileName.replace(/[^A-Za-z0-9._ -]/g, "_").slice(0, 120) || `${spec.defaultFileName}.${ext}`;
    encryptedDocs.push({
      docType: spec.key,
      originalName: cleanName,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      encryptedContent: encryptPayload({ dataUrl: validated.dataUrl }),
    });
  }

  return withTransaction(() => {
    const alreadyApplied = db.prepare(`
      SELECT 1 FROM users WHERE email = ? COLLATE NOCASE
      UNION ALL SELECT 1 FROM employee_applications WHERE email = ? COLLATE NOCASE AND status = 'pending'
      LIMIT 1
    `).get(email, email);
    if (alreadyApplied) fail(409, "An active account or pending application already exists for this email address.");
    const invitationUsed = db.prepare(`
      UPDATE application_invitations SET used_at = ?
      WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?
    `).run(timestamp(), invitation.id, timestamp());
    if (invitationUsed.changes !== 1) fail(403, "This registration invitation is no longer available. Contact HR for a new link.");
    // Application references are opaque bearer tokens, not predictable employee IDs.
    // Employee IDs are allocated separately during HR approval.
    const reference = `MM-APP-${randomBytes(16).toString("hex").toUpperCase()}`;
    const result = db.prepare(`
      INSERT INTO employee_applications(
        reference, full_name, first_name, last_name, email, mobile, phone, address,
        emergency_name, emergency_relationship, emergency_phone, employment_type,
        position, department, proposed_joining_date, education, discussed_salary, work_mode,
        blood_group, experience_level, experience_years, experience_months,
        privacy_acknowledged_at, password_hash, email_verified_at, phone_verified_at, photo_url,
        intern_profile_json, intern_agreement_accepted_at, intern_agreement_version,
        intern_signature_enc, invitation_id
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      reference,
      fullName,
      firstName,
      lastName,
      email,
      phone,
      phone,
      address,
      emergencyName,
      emergencyRelationship,
      emergencyPhone,
      employmentType,
      position,
      department,
      proposedJoiningDate,
      education,
      discussedSalary,
      workMode,
      bloodGroup,
      experienceLevel,
      experienceYears,
      experienceMonths,
      timestamp(),
      passwordHash,
      verification.email_verified_at,
      null,
      photoUrl,
      internAcceptance ? JSON.stringify(internAcceptance.profile) : null,
      internAcceptance ? timestamp() : null,
      internAcceptance ? "1.0" : null,
      internAcceptance ? encryptPayload({ dataUrl: internAcceptance.signature }) : null,
      invitation.id,
    );
    const applicationId = Number(result.lastInsertRowid);
    const insertDoc = db.prepare(`
      INSERT INTO application_documents(
        application_id, private_storage_key, original_name, mime_type, size_bytes, doc_type, encrypted_content
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const doc of encryptedDocs) {
      const storageKey = `enc-app-${applicationId}-${doc.docType}-${randomBytes(8).toString("hex")}`;
      insertDoc.run(
        applicationId,
        storageKey,
        doc.originalName,
        doc.mimeType,
        doc.sizeBytes,
        doc.docType,
        doc.encryptedContent,
      );
    }
    db.prepare("DELETE FROM application_verifications WHERE session_hash = ?").run(sessionHash);
    const confirmation = applicationSubmittedEmail({
      name: fullName,
      position,
      employmentType,
      appUrl: appUrl.origin,
      portalUrl: employeePortalUrl,
      logoUrl: resolvedCompanyLogoUrl(),
    });
    const confirmationEmailQueued = queueEmail(email, confirmation.subject, confirmation.text, confirmation.html);
    for (const ceo of db.prepare("SELECT id FROM users WHERE role = 'ceo' AND active = 1").all()) {
      notifyUser(ceo.id, "application", "New registration application", `Application ${reference} from ${fullName} is ready for review.`);
    }
    const ceoEmail = ceoNotificationEmailAddress();
    if (ceoEmail) {
      queueEmail(ceoEmail, "Registration application requires review", `A new application (${reference}) from ${fullName} is pending. Sign in at ${employeePortalUrl} to review it.`);
    }
    return { id: applicationId, reference, fullName, email, position, confirmationEmailQueued };
  });
}

function approveApplication(user, applicationId, requestedEmployeeId) {
  requireRole(user, "ceo");
  const normalizedRequestedId = typeof requestedEmployeeId === "string" ? requestedEmployeeId.trim().toUpperCase() : "";
  if (!/^[A-Z0-9][A-Z0-9_-]{1,22}[A-Z0-9]$/.test(normalizedRequestedId)) {
    fail(400, "Employee ID must be 3 to 24 characters using letters, numbers, hyphens, or underscores.");
  }

  return withTransaction(() => {
    const application = db.prepare("SELECT * FROM employee_applications WHERE id = ?").get(applicationId);
    if (!application) fail(404, "Application not found.");
    if (application.status !== "pending") fail(409, "This application has already been reviewed.");
    if (application.correction_requested) fail(409, "Wait for the applicant to upload the requested corrected documents.");

    let departmentId = null;
    if (application.department) {
      db.prepare("INSERT OR IGNORE INTO departments(name) VALUES (?)").run(application.department);
      departmentId = db.prepare("SELECT id FROM departments WHERE name = ?").get(application.department).id;
    }
    const accountActive = Boolean(application.password_hash);
    const registrationPhoto = application.photo_url || null;

    let userRowId;
    const existingUser = db.prepare("SELECT id FROM users WHERE email = ? COLLATE NOCASE").get(application.email);
    if (existingUser) {
      db.prepare(`
        UPDATE users
        SET password_hash = COALESCE(?, password_hash),
            role = 'employee',
            active = ?
        WHERE id = ?
      `).run(application.password_hash, Number(accountActive), existingUser.id);
      userRowId = existingUser.id;
    } else {
      const userResult = db.prepare(`
        INSERT INTO users(email, password_hash, role, active)
        VALUES (?, ?, 'employee', ?)
      `).run(
        application.email,
        application.password_hash,
        Number(accountActive),
      );
      userRowId = Number(userResult.lastInsertRowid);
    }

    const conflict = db
      .prepare("SELECT id, user_id, full_name FROM employees WHERE UPPER(employee_id) = ?")
      .get(normalizedRequestedId);
    if (conflict && conflict.user_id !== userRowId) {
      fail(409, `Employee ID "${normalizedRequestedId}" is already assigned to ${conflict.full_name}.`);
    }
    const employeeId = normalizedRequestedId;

    let employeeRowId;
    const existingEmp = db.prepare("SELECT id FROM employees WHERE user_id = ?").get(userRowId);
    if (existingEmp) {
      db.prepare(`
        UPDATE employees SET
          employee_id = ?,
          full_name = ?,
          first_name = ?,
          last_name = ?,
          phone = ?,
          discussed_salary = ?,
          education = ?,
          work_mode = ?,
          employment_type = ?,
          position = ?,
          department_id = ?,
          proposed_joining_date = ?,
          photo_url = ?,
          blood_group = ?
        WHERE id = ?
      `).run(
        employeeId,
        application.full_name,
        application.first_name,
        application.last_name,
        application.phone,
        application.discussed_salary,
        application.education,
        application.work_mode,
        application.employment_type,
        application.position,
        departmentId,
        application.proposed_joining_date,
        registrationPhoto,
        application.blood_group,
        existingEmp.id
      );
      employeeRowId = existingEmp.id;
    } else {
      const employeeResult = db.prepare(`
        INSERT INTO employees(
          user_id,
          employee_id,
          full_name,
          first_name,
          last_name,
          phone,
          discussed_salary,
          education,
          work_mode,
          employment_type,
          position,
          department_id,
          proposed_joining_date,
          photo_url,
          blood_group
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        userRowId,
        employeeId,
        application.full_name,
        application.first_name,
        application.last_name,
        application.phone,
        application.discussed_salary,
        application.education,
        application.work_mode,
        application.employment_type,
        application.position,
        departmentId,
        application.proposed_joining_date,
        registrationPhoto,
        application.blood_group
      );
      employeeRowId = Number(employeeResult.lastInsertRowid);
    }

    db.prepare(`
      INSERT INTO employee_self_profiles(
        employee_id, phone, address, emergency_name, emergency_relationship, emergency_phone
      )
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(employee_id) DO UPDATE SET
        phone = COALESCE(NULLIF(excluded.phone, ''), employee_self_profiles.phone),
        address = COALESCE(NULLIF(excluded.address, ''), employee_self_profiles.address),
        emergency_name = COALESCE(NULLIF(excluded.emergency_name, ''), employee_self_profiles.emergency_name),
        emergency_relationship = COALESCE(NULLIF(excluded.emergency_relationship, ''), employee_self_profiles.emergency_relationship),
        emergency_phone = COALESCE(NULLIF(excluded.emergency_phone, ''), employee_self_profiles.emergency_phone),
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    `).run(
      employeeRowId,
      application.phone || "",
      application.address || "",
      application.emergency_name || "",
      application.emergency_relationship || "",
      application.emergency_phone || "",
    );

    db.prepare("UPDATE employee_applications SET status = 'approved', reviewed_by = ?, reviewed_at = ?, password_hash = NULL WHERE id = ? AND status = 'pending'").run(user.user_id, timestamp(), application.id);
    audit(user.user_id, "application.approved", "employee_application", application.id);
    const approvalEmail = applicationApprovedEmail({
      name: application.full_name,
      employeeId,
      email: application.email,
      appUrl: appUrl.origin,
      portalUrl: employeePortalUrl,
      logoUrl: resolvedCompanyLogoUrl(),
    });
    let emailQueued = false;
    let activationUrl;
    if (accountActive) {
      emailQueued = queueEmail(application.email, approvalEmail.subject, approvalEmail.text, approvalEmail.html);
    } else {
      const rawToken = randomBytes(32).toString("base64url");
      activationUrl = `${employeePortalUrl}?activate=${encodeURIComponent(rawToken)}`;
      db.prepare("INSERT INTO activation_tokens(user_id, token_hash, expires_at) VALUES (?, ?, ?)").run(
        userRowId,
        hash(rawToken),
        new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      );
      emailQueued = queueEmail(application.email, approvalEmail.subject, `${approvalEmail.text}\n\nSet up your account within 24 hours: ${activationUrl}`, approvalEmail.html);
    }
    return {
      employeeId,
      employeeRowId,
      emailQueued,
      ...(!emailQueued && activationUrl ? { activationUrl } : {}),
    };
  });
}

function rejectApplication(user, applicationId, reason) {
  requireRole(user, "ceo");
  const safeReason = requiredString(reason, "Rejection reason", 500, 3);
  let emailQueued = false;
  withTransaction(() => {
    const application = db.prepare("SELECT * FROM employee_applications WHERE id = ? AND status = 'pending'").get(applicationId);
    if (!application) fail(404, "Pending application not found.");
    db.prepare(`UPDATE employee_applications
      SET status = 'rejected', rejection_reason = ?, reviewed_by = ?, reviewed_at = ?, password_hash = NULL,
          correction_requested = 0, correction_doc_types = NULL, correction_token_hash = NULL, correction_expires_at = NULL
      WHERE id = ?`)
      .run(safeReason, user.user_id, timestamp(), applicationId);
    audit(user.user_id, "application.rejected", "employee_application", applicationId);
    emailQueued = queueEmail(application.email, "Update on your MetaMinds Pvt. Ltd. application", `Your application was not approved at this time. Reason: ${safeReason}`);
  });
  return { ok: true, emailQueued };
}

function requestApplicationCorrection(user, applicationId, reason, docTypes) {
  requireRole(user, "ceo");
  const safeReason = requiredString(reason, "Message to applicant", 500, 3);
  if (!Array.isArray(docTypes) || docTypes.length === 0 || docTypes.length > ALL_APPLICATION_DOCUMENTS.length) {
    fail(400, "Select at least one document to be replaced.");
  }
  const allowedTypes = new Set(ALL_APPLICATION_DOCUMENTS.map((spec) => spec.key));
  const uniqueDocTypes = [...new Set(docTypes)];
  if (uniqueDocTypes.length !== docTypes.length || uniqueDocTypes.some((docType) => !allowedTypes.has(docType))) {
    fail(400, "One or more selected document types are invalid.");
  }
  const application = db.prepare(`
    SELECT id, email, full_name AS fullName, status
    FROM employee_applications WHERE id = ?
  `).get(applicationId);
  if (!application || application.status !== "pending") fail(404, "Pending application not found.");
  const submittedTypes = new Set(db.prepare(
    "SELECT doc_type AS docType FROM application_documents WHERE application_id = ? AND doc_type IS NOT NULL",
  ).all(applicationId).map((row) => row.docType));
  if (uniqueDocTypes.some((docType) => !submittedTypes.has(docType))) {
    fail(400, "Select only documents that are currently attached to the application.");
  }
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const correctionUrl = new URL("/employee/", appUrl);
  correctionUrl.searchParams.set("correction", token);
  const emailText = [
    `Hello ${application.fullName},`,
    "",
    "Reason for correction:",
    safeReason,
    "",
    `Use this secure link to replace only the requested documents: ${correctionUrl.href}`,
    "This link expires in 7 days. Your application remains pending while HR reviews the corrected documents.",
  ].join("\n");
  let emailQueued = false;
  withTransaction(() => {
    const updated = db.prepare(`
      UPDATE employee_applications
      SET correction_requested = 1, correction_doc_types = ?, correction_token_hash = ?,
          correction_expires_at = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(
      JSON.stringify(uniqueDocTypes),
      hash(token),
      expiresAt,
      safeReason,
      user.user_id,
      timestamp(),
      applicationId,
    );
    if (updated.changes !== 1) fail(409, "This application is no longer available for document correction.");
    audit(user.user_id, "application.document_correction_requested", "employee_application", applicationId);
    emailQueued = queueEmail(application.email, "Documents need correction for your MetaMinds application", emailText);
  });
  return { ok: true, emailQueued, ...(!emailQueued ? { correctionUrl: correctionUrl.href } : {}) };
}

function attendanceRecordsFor(user, month, scope = null) {
  if (!/^\d{4}-\d{2}$/.test(month)) fail(400, "Month must use YYYY-MM format.");
  if (user.role === "employee" || scope === "own") {
    const employee = getEmployeeForUser(user);
    return db.prepare(`
      SELECT a.id, a.attendance_date AS date, a.check_in AS checkIn, a.check_out AS checkOut,
             a.worked_minutes AS workedMinutes, a.break_minutes AS breakMinutes,
             x.status AS exceptionStatus
      FROM attendance_records a LEFT JOIN attendance_exceptions x ON x.employee_id = a.employee_id AND x.attendance_date = a.attendance_date
      WHERE a.employee_id = ? AND substr(a.attendance_date, 1, 7) = ? ORDER BY a.attendance_date DESC
    `).all(employee.id, month);
  }
  if (user.role === "ceo" || user.role === "hr") {
    return db.prepare(`
      SELECT a.id, e.id AS employeeRowId, a.attendance_date AS date, e.employee_id AS employeeId, e.full_name AS name,
             e.position AS position, u.email AS email, e.photo_url AS photoUrl,
             a.check_in AS checkIn, a.check_out AS checkOut, a.worked_minutes AS workedMinutes,
             a.break_minutes AS breakMinutes, x.status AS exceptionStatus
      FROM attendance_records a JOIN employees e ON e.id = a.employee_id
      JOIN users u ON u.id = e.user_id
      LEFT JOIN attendance_exceptions x ON x.employee_id = e.id AND x.attendance_date = a.attendance_date
      WHERE substr(a.attendance_date, 1, 7) = ?
        AND u.restricted_at IS NULL AND e.archived_at IS NULL
      ORDER BY a.attendance_date DESC, e.full_name
    `).all(month);
  }
  if (user.role === "team_lead") {
    const visible = listVisibleEmployees(user).map((employee) => employee.id);
    if (visible.length === 0) return [];
    const placeholders = visible.map(() => "?").join(",");
    return db.prepare(`
      SELECT a.id, e.id AS employeeRowId, a.attendance_date AS date, e.employee_id AS employeeId, e.full_name AS name,
             e.position AS position, u.email AS email, e.photo_url AS photoUrl,
             a.check_in AS checkIn, a.check_out AS checkOut, a.worked_minutes AS workedMinutes,
             a.break_minutes AS breakMinutes, x.status AS exceptionStatus
      FROM attendance_records a JOIN employees e ON e.id = a.employee_id
      JOIN users u ON u.id = e.user_id
      LEFT JOIN attendance_exceptions x ON x.employee_id = e.id AND x.attendance_date = a.attendance_date
      WHERE substr(a.attendance_date, 1, 7) = ? AND e.id IN (${placeholders}) ORDER BY a.attendance_date DESC, e.full_name
    `).all(month, ...visible);
  }
  return [];
}

function analyticsPeriodKeys(range, today) {
  const keys = [];
  if (range === "day") {
    const cursor = new Date(`${today}T00:00:00Z`);
    for (let offset = 29; offset >= 0; offset -= 1) {
      const date = new Date(cursor);
      date.setUTCDate(date.getUTCDate() - offset);
      keys.push(date.toISOString().slice(0, 10));
    }
    return keys;
  }
  if (range === "month") {
    const cursor = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    for (let offset = 11; offset >= 0; offset -= 1) {
      const date = new Date(cursor);
      date.setUTCMonth(date.getUTCMonth() - offset);
      keys.push(date.toISOString().slice(0, 7));
    }
    return keys;
  }
  const year = Number(today.slice(0, 4));
  for (let offset = 4; offset >= 0; offset -= 1) keys.push(String(year - offset));
  return keys;
}

function attendanceAnalyticsFor(user, range, employeeRowId, teamRowId, context) {
  if (!["day", "month", "year"].includes(range)) fail(400, "Analytics range must be day, month, or year.");
  let selectedEmployeeId = employeeRowId;
  let selectedTeamId = teamRowId;
  if (selectedEmployeeId !== null) {
    selectedEmployeeId = requiredPositiveInteger(selectedEmployeeId, "Employee ID");
    if (!canAccessEmployee(user, selectedEmployeeId)) fail(403, "This employee is outside your authorized attendance view.");
  } else if (user.role === "employee") {
    selectedEmployeeId = getEmployeeForUser(user).id;
  }
  if (selectedTeamId !== null) {
    selectedTeamId = requiredPositiveInteger(selectedTeamId, "Team ID");
    if (!db.prepare("SELECT id FROM teams WHERE id = ?").get(selectedTeamId)) fail(404, "Team not found.");
    if (user.role === "team_lead") {
      const team = db.prepare(`
        SELECT 1 FROM team_members lead
        JOIN team_members member ON member.team_id = lead.team_id
        WHERE lead.employee_id = ? AND member.team_id = ?
        LIMIT 1
      `).get(user.employee_row_id, selectedTeamId);
      if (!team) fail(403, "This team is outside your assigned teams.");
    } else if (!["ceo", "hr"].includes(user.role)) {
      fail(403, "You cannot filter attendance analytics by team.");
    }
  }
  if (selectedEmployeeId !== null && selectedTeamId !== null) {
    const employeeTeam = db.prepare("SELECT team_id FROM employees WHERE id = ?").get(selectedEmployeeId);
    if (employeeTeam?.team_id !== selectedTeamId) fail(400, "The selected employee is outside this team.");
  }

  const settings = settingsObject();
  const today = currentDateInZone(settings.timezone || "Asia/Kolkata", undefined, context);
  const keys = analyticsPeriodKeys(range, today);
  const group = range === "day" ? "attendance_date" : range === "month"
    ? "strftime('%Y-%m', attendance_date)"
    : "strftime('%Y', attendance_date)";
  const start = range === "day" ? dateOffset(today, -29) : range === "month"
    ? monthOffset(today, -11)
    : `${Number(today.slice(0, 4)) - 4}-01-01`;
  let scope = "";
  const params = [today, start, today];
  if (selectedEmployeeId !== null) {
    scope = " AND a.employee_id = ?";
    params.push(selectedEmployeeId);
  } else if (selectedTeamId !== null) {
    scope = " AND e.team_id = ?";
    params.push(selectedTeamId);
  } else if (user.role === "team_lead") {
    const visible = listVisibleEmployees(user).map((employee) => employee.id);
    if (!visible.length) return { range, employeeId: null, today, data: keys.map((key) => ({ key, averageMinutes: null, records: 0 })) };
    scope = ` AND a.employee_id IN (${visible.map(() => "?").join(",")})`;
    params.push(...visible);
  }
  const rows = db.prepare(`
    SELECT ${group} AS key,
           ROUND(AVG(CASE
             WHEN a.worked_minutes IS NOT NULL THEN a.worked_minutes
             WHEN a.check_out IS NULL AND a.attendance_date = ? THEN
               MAX(0, CAST((julianday('now') - julianday(a.check_in)) * 1440 AS INTEGER))
             ELSE 0
           END), 0) AS averageMinutes,
           COUNT(*) AS records
    FROM attendance_records a
    JOIN employees e ON e.id = a.employee_id
    JOIN users u ON u.id = e.user_id AND u.active = 1
    WHERE a.attendance_date >= ? AND a.attendance_date <= ? ${scope}
    GROUP BY ${group}
  `).all(...params);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  return {
    range,
    employeeId: selectedEmployeeId,
    teamId: selectedTeamId,
    today,
    data: keys.map((key) => {
      const row = byKey.get(key);
      return {
        key,
        averageMinutes: row?.averageMinutes ?? null,
        records: row?.records ?? 0,
      };
    }),
  };
}

function dateOffset(date, offset) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + offset);
  return result.toISOString().slice(0, 10);
}

function monthOffset(date, offset) {
  const result = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  result.setUTCMonth(result.getUTCMonth() + offset);
  return result.toISOString().slice(0, 10);
}

function monthDateKeys(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) fail(400, "Month must use YYYY-MM format.");
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) fail(400, "Month must use YYYY-MM format.");
  const dates = [];
  const cursor = new Date(Date.UTC(year, monthIndex, 1));
  while (cursor.getUTCMonth() === monthIndex) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function previousMonth(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber - 2, 1)).toISOString().slice(0, 7);
}

function attendanceMonthData(month, records, holidaysMap, expectedMinutes, today) {
  const recordMap = new Map(records.map((record) => [record.date, record]));
  const stats = {
    dayOff: 0,
    overtimeDays: 0,
    noClockOut: 0,
    offTimeQuotaMinutes: 0,
    absent: 0,
  };
  const days = [];

  for (const date of monthDateKeys(month)) {
    const policy = evaluateAttendanceDayPolicy(date, holidaysMap);
    const record = recordMap.get(date);
    const breakMinutes = Number(record?.break_minutes ?? 0);
    let workedMinutesValue = record?.worked_minutes ?? null;
    if (workedMinutesValue === null && record?.check_in && record?.check_out) {
      workedMinutesValue = workedMinutes(record.check_in, record.check_out, breakMinutes);
    }
    const overtimeMinutes = Math.max(0, (workedMinutesValue ?? 0) - expectedMinutes);

    if (!policy.isWorkingDay) stats.dayOff += 1;
    if (policy.isWorkingDay && date <= today && !record) stats.absent += 1;
    if (record && overtimeMinutes > 0) {
      stats.overtimeDays += 1;
      stats.offTimeQuotaMinutes += overtimeMinutes;
    }
    if (record && !record.check_out) stats.noClockOut += 1;

    let status = "upcoming";
    if (!policy.isWorkingDay) status = "day_off";
    else if (date <= today && !record) status = "absent";
    else if (record && !record.check_out) status = "no_clock_out";
    else if (record && overtimeMinutes > 0) status = "overtime";
    else if (record) status = "present";

    days.push({
      date,
      status,
      policyReason: policy.reason,
      holidayName: policy.holidayName,
      clockIn: record?.check_in ?? null,
      clockOut: record?.check_out ?? null,
      durationMinutes: workedMinutesValue,
      timeline: {
        workingMinutes: Math.max(0, workedMinutesValue ?? 0),
        breakMinutes,
        overtimeMinutes,
        dayOffMinutes: policy.isWorkingDay ? 0 : expectedMinutes,
      },
    });
  }

  return { stats, days };
}

function employeeAttendanceDetail(user, employeeRowId, month) {
  if (!/^\d{4}-\d{2}$/.test(month)) fail(400, "Month must use YYYY-MM format.");
  if (!canAccessEmployee(user, employeeRowId)) fail(403, "This employee is outside your authorized attendance view.");
  const visible = listVisibleEmployees(user);
  const visibleIndex = visible.findIndex((employee) => employee.id === employeeRowId);
  if (visibleIndex < 0) fail(403, "This employee is outside your authorized attendance view.");
  const employee = db.prepare(`
    SELECT e.id, e.employee_id AS employeeId, e.full_name AS name, u.role,
           e.employment_type AS employmentType, e.position, d.name AS department,
           t.name AS team, u.active, u.restricted_at AS restrictedAt, e.archived_at AS archivedAt,
           e.photo_url AS photoUrl, p.phone
    FROM employees e JOIN users u ON u.id = e.user_id
    LEFT JOIN departments d ON d.id = e.department_id
    LEFT JOIN teams t ON t.id = e.team_id
    LEFT JOIN employee_self_profiles p ON p.employee_id = e.id
    WHERE e.id = ?
  `).get(employeeRowId);
  if (!employee) fail(404, "Employee not found.");
  const personalDetails = user.role === "ceo"
    ? db.prepare(`
        SELECT u.email, e.blood_group AS bloodGroup, p.phone, p.address,
               p.emergency_name AS emergencyName,
               p.emergency_relationship AS emergencyRelationship,
               p.emergency_phone AS emergencyPhone
        FROM employees e
        JOIN users u ON u.id = e.user_id
        LEFT JOIN employee_self_profiles p ON p.employee_id = e.id
        WHERE e.id = ?
      `).get(employeeRowId)
    : null;

  const settings = settingsObject();
  const zone = settings.timezone || "Asia/Kolkata";
  const expectedMinutes = ATTENDANCE_TARGET_MINUTES;
  const today = currentDateInZone(zone);
  const holidaysMap = getCompanyHolidaysMap();
  const records = db.prepare(`
    SELECT attendance_date AS date, check_in, check_out, worked_minutes, break_minutes
    FROM attendance_records WHERE employee_id = ? AND substr(attendance_date, 1, 7) = ?
  `).all(employeeRowId, month);
  const previous = previousMonth(month);
  const previousRecords = db.prepare(`
    SELECT attendance_date AS date, check_in, check_out, worked_minutes, break_minutes
    FROM attendance_records WHERE employee_id = ? AND substr(attendance_date, 1, 7) = ?
  `).all(employeeRowId, previous);
  const currentData = attendanceMonthData(month, records, holidaysMap, expectedMinutes, today);
  const previousData = attendanceMonthData(previous, previousRecords, holidaysMap, expectedMinutes, today);

  return {
    employee,
    personalDetails,
    canViewDocuments: user.role === "ceo",
    timezone: zone,
    month,
    today,
    previousEmployeeId: visible[visibleIndex - 1]?.id ?? null,
    nextEmployeeId: visible[visibleIndex + 1]?.id ?? null,
    employeeIndex: visibleIndex + 1,
    visibleEmployeeCount: visible.length,
    stats: { current: currentData.stats, previous: previousData.stats },
    days: currentData.days,
  };
}

async function route(req, res, context, body, url) {
  const path = url.pathname;
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    if (method === "POST" && path === "/api/application-invitations/validate") {
      checkRequestOrigin(req);
    } else {
      checkCsrf(req, context);
    }
  }

  const agreementResponse = companyAgreementService({
    method,
    path,
    body,
    context,
    db,
    requireUser,
    requireRole,
    getEmployeeForUser,
    requiredPositiveInteger,
    validateUploadedDataUrl,
    encryptPayload,
    decryptPayload,
    withTransaction,
    audit,
    notifyUser,
    fail,
    timestamp,
    validDate,
  });
  if (agreementResponse) return agreementResponse;

  if (method === "GET" && path === "/api/health") {
    const mailConfig = mailProviderConfiguration();
    return { status: 200, body: {
      ok: true,
      database: "connected",
      emailConfigured: mailConfig.configured,
      mailProvider: mailConfig.provider,
      emailConfigurationMessage: mailConfig.message,
    } };
  }
  if (method === "GET" && path === "/api/auth/me") {
    return { status: 200, body: { user: safeUser(context.user), csrfToken: context.csrf } };
  }
  if (method === "POST" && path === "/api/contact") {
    rateLimit(req, "public-contact", 10, 15 * 60 * 1000);
    const fullName = requiredString(body.name, "Full name", 120, 2);
    const senderEmail = requiredString(body.email, "Email", 254, 5).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderEmail)) fail(400, "Please enter a valid email address.");
    const phone = requiredString(body.phone, "Phone", 25, 7);
    if (!/^[+\d\s()-]{7,25}$/.test(phone)) fail(400, "Please enter a valid phone number.");
    const company = typeof body.company === "string" ? body.company.trim().slice(0, 120) : "";
    const service = typeof body.service === "string" ? body.service.trim().slice(0, 80) : "";
    const inquiry = requiredString(body.message, "Message", 4000, 5);

    const summary = `${fullName} (${senderEmail}, ${phone})${service ? ` · ${service}` : ""}${company ? ` · ${company}` : ""}: ${inquiry.slice(0, 180)}`;
    const leaders = db.prepare("SELECT id FROM users WHERE role IN ('ceo', 'hr') AND active = 1").all();
    for (const leader of leaders) {
      notifyUser(leader.id, "system", `Website inquiry from ${fullName}`, summary, null, {
        kind: "website_contact",
        senderEmail,
        phone,
        service,
      });
    }
    audit(null, "WEBSITE_CONTACT_INQUIRY", "contact_inquiry", senderEmail);
    const messageId = queueEmailMessage(
      WEBSITE_SUPPORT_EMAIL,
      `Website inquiry from ${fullName}${service ? ` (${service})` : ""}`,
      `Name: ${fullName}\nEmail: ${senderEmail}\nPhone: ${phone}\nCompany: ${company || "Not provided"}\nService: ${service || "Not specified"}\n\nMessage:\n${inquiry}`,
      null,
      { kind: "website_contact" },
    );
    if (messageId && mailProviderConfiguration().configured) {
      await deliverOutboxMessageDetailed(messageId).catch(() => {});
    }
    return { status: 200, body: { success: true, message: "Thank you! Your message has been received." } };
  }
  if (method === "POST" && path === "/api/careers/apply") {
    rateLimit(req, "public-careers-apply", 10, 15 * 60 * 1000);
    const fullName = requiredString(body.name, "Full name", 120, 2);
    const applicantEmail = requiredString(body.email, "Email", 254, 5).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(applicantEmail)) fail(400, "Please enter a valid email address.");
    const phone = requiredString(body.phone, "Phone", 25, 7);
    if (!/^[+\d\s()-]{7,25}$/.test(phone)) fail(400, "Please enter a valid phone number.");
    const roleApplied = requiredString(body.role, "Preferred role", 120, 2);
    const experience = requiredString(body.experience, "Experience", 60, 1);
    const workMode = typeof body.workMode === "string" ? body.workMode.trim().slice(0, 60) : "";
    const availability = typeof body.availability === "string" ? body.availability.trim().slice(0, 60) : "";
    const skills = typeof body.skills === "string" ? body.skills.trim().slice(0, 300) : "";
    const location = typeof body.location === "string" ? body.location.trim().slice(0, 120) : "";
    const portfolioUrl = typeof body.portfolioUrl === "string" ? body.portfolioUrl.trim().slice(0, 300) : "";
    if (portfolioUrl && !/^https?:\/\/\S+$/i.test(portfolioUrl)) {
      fail(400, "Portfolio or LinkedIn URL must start with http:// or https://.");
    }
    const coverLetter = requiredString(body.message, "Cover note", 4000, 10);
    let resumeAttachment = null;
    if (typeof body.resumeDataUrl === "string" && body.resumeDataUrl.trim()) {
      const match = /^data:(application\/(?:pdf|msword|vnd\.openxmlformats-officedocument\.wordprocessingml\.document));base64,([A-Za-z0-9+/=]+)$/i.exec(body.resumeDataUrl.trim());
      if (!match) fail(400, "Resume must be a PDF, DOC, or DOCX file.");
      const resumeBuffer = Buffer.from(match[2], "base64");
      if (!resumeBuffer.length || resumeBuffer.length > 3 * 1024 * 1024) {
        fail(400, "Resume file must be 3 MB or smaller.");
      }
      const rawName = typeof body.resumeFileName === "string" ? basename(body.resumeFileName.trim()) : "resume.pdf";
      const safeFileName = (rawName.replace(/[^A-Za-z0-9._-]/g, "_") || "resume.pdf").slice(0, 120);
      const resumesDir = join(dataDir, "career-resumes");
      mkdirSync(resumesDir, { recursive: true, mode: 0o700 });
      const storedName = `${Date.now()}_${randomBytes(4).toString("hex")}_${safeFileName}`;
      writeFileSync(join(resumesDir, storedName), resumeBuffer, { mode: 0o600 });
      resumeAttachment = {
        filename: safeFileName,
        contentType: match[1].toLowerCase(),
        contentBase64: resumeBuffer.toString("base64"),
        sizeKb: Math.max(1, Math.round(resumeBuffer.length / 1024)),
      };
    }

    const summary = `${fullName} (${applicantEmail}, ${phone}) · Role: ${roleApplied} · Exp: ${experience}${workMode ? ` · ${workMode}` : ""}${location ? ` · ${location}` : ""}${resumeAttachment ? ` · Resume: ${resumeAttachment.filename}` : ""}`;
    const leaders = db.prepare("SELECT id FROM users WHERE role IN ('ceo', 'hr') AND active = 1").all();
    for (const leader of leaders) {
      notifyUser(leader.id, "system", `Job application: ${roleApplied}`, summary, null, {
        kind: "website_job_application",
        applicantEmail,
        phone,
        roleApplied,
        ...(resumeAttachment ? { resumeFileName: resumeAttachment.filename } : {}),
      });
    }
    audit(null, "WEBSITE_JOB_APPLICATION", "career_application", `${applicantEmail} (${roleApplied})`);
    const messageId = queueEmailMessage(
      WEBSITE_SUPPORT_EMAIL,
      `Job Application: ${roleApplied} — ${fullName}`,
      `Candidate Name: ${fullName}\nEmail: ${applicantEmail}\nPhone: ${phone}\nRole / Area of Interest: ${roleApplied}\nExperience: ${experience}\nPreferred Work Mode: ${workMode || "Not specified"}\nAvailability / Notice: ${availability || "Not specified"}\nCurrent Location: ${location || "Not provided"}\nKey Skills: ${skills || "Not provided"}\nPortfolio / LinkedIn: ${portfolioUrl || "Not provided"}\nResume: ${resumeAttachment ? `${resumeAttachment.filename} (${resumeAttachment.sizeKb} KB)` : "Not attached"}\n\nCover Note:\n${coverLetter}`,
      null,
      {
        kind: "website_job_application",
        ...(resumeAttachment ? { resumeAttachment } : {}),
      },
    );
    if (messageId && mailProviderConfiguration().configured) {
      await deliverOutboxMessageDetailed(messageId).catch(() => {});
    }
    return { status: 200, body: { success: true, message: "Application received! Our hiring team will reach out shortly." } };
  }
  if ((method === "POST" || method === "GET") && path === "/api/application-invitations/validate") {
    rateLimit(req, "application-invitation-validation", 30, 15 * 60 * 1000);
    const token = method === "GET" ? url.searchParams.get("token") : body.invitationToken;
    const invitation = getValidInvitationByToken(token);
    return { status: 200, body: invitation };
  }
  if (method === "GET" && path === "/api/application-invitations") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const now = timestamp();
    const rows = db.prepare(`
      SELECT i.id, i.email, i.full_name AS fullName, i.expires_at AS expiresAt,
             i.created_at AS createdAt, i.used_at AS usedAt, i.revoked_at AS revokedAt,
             e.employee_id AS registeredEmployeeId, e.full_name AS registeredFullName,
             e.photo_url AS registeredPhotoUrl, e.position AS registeredPosition,
             d.name AS registeredDepartment, a.position AS applicationPosition,
             a.department AS applicationDepartment, a.status AS applicationStatus
      FROM application_invitations i
      LEFT JOIN users u ON lower(u.email) = lower(i.email)
      LEFT JOIN employees e ON e.user_id = u.id
      LEFT JOIN departments d ON d.id = e.department_id
      LEFT JOIN employee_applications a ON a.id = (
        SELECT MAX(a2.id) FROM employee_applications a2 WHERE lower(a2.email) = lower(i.email)
      )
      ORDER BY i.id DESC LIMIT 100
    `).all();
    return { status: 200, body: rows.map((row) => ({
      ...row,
      status: row.revokedAt ? "revoked" : row.usedAt ? "used" : row.expiresAt <= now ? "expired" : "active",
    })) };
  }
  if (method === "POST" && path === "/api/application-invitations") {
    return createApplicationInvitation(body, context);
  }
  const invitationResendMatch = path.match(/^\/api\/application-invitations\/(\d+)\/resend$/);
  if (method === "POST" && invitationResendMatch) {
    const invitationId = requiredPositiveInteger(invitationResendMatch[1], "Invitation ID");
    return await resendApplicationInvitation(invitationId, context);
  }
  const invitationRevokeMatch = path.match(/^\/api\/application-invitations\/(\d+)\/revoke$/);
  if (method === "POST" && invitationRevokeMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const invitationId = requiredPositiveInteger(invitationRevokeMatch[1], "Invitation ID");
    const result = db.prepare(`
      UPDATE application_invitations SET revoked_at = ?
      WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL
    `).run(timestamp(), invitationId);
    if (result.changes !== 1) fail(409, "This invitation is already used, expired, or revoked.");
    audit(user.user_id, "application.invitation_revoked", "application_invitation", invitationId);
    return { status: 200, body: { ok: true } };
  }
  const invitationDeleteMatch = path.match(/^\/api\/application-invitations\/(\d+)$/);
  if (method === "DELETE" && invitationDeleteMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const invitationId = requiredPositiveInteger(invitationDeleteMatch[1], "Invitation ID");
    const existing = db.prepare(`
      SELECT id, email, used_at AS usedAt, revoked_at AS revokedAt, expires_at AS expiresAt
      FROM application_invitations
      WHERE id = ?
    `).get(invitationId);
    if (!existing) fail(404, "Invitation not found.");
    withTransaction(() => {
      db.prepare("UPDATE employee_applications SET invitation_id = NULL WHERE invitation_id = ?").run(invitationId);
      db.prepare("DELETE FROM application_verifications WHERE invitation_id = ?").run(invitationId);
      db.prepare("DELETE FROM application_invitations WHERE id = ?").run(invitationId);
      audit(user.user_id, "application.invitation_deleted", "application_invitation", invitationId);
    });
    return { status: 200, body: { ok: true, id: invitationId } };
  }
  if (method === "POST" && path === "/api/auth/login") {
    const identifier = requiredString(body.identifier, "Email or employee ID", 254).toLowerCase();
    const password = requiredString(body.password, "Password", 256, 1);
    rateLimit(req, "login-ip", 60, 15 * 60 * 1000);
    const loginFailKey = `${clientAddress(req)}:login-fail:${hash(identifier)}`;
    const priorFails = attempts.get(loginFailKey);
    if (priorFails && priorFails.until > Date.now() && priorFails.count >= 8) {
      fail(429, "Too many attempts. Please wait before trying again.");
    }
    const user = db.prepare(`
      SELECT u.* FROM users u
      LEFT JOIN employees e ON e.user_id = u.id
      WHERE (
        u.email = ? COLLATE NOCASE
        OR e.employee_id = ? COLLATE NOCASE
      ) LIMIT 1
    `).get(identifier, identifier);
    if (!user || !user.password_hash || !verifyPassword(password, user.password_hash)) {
      rateLimit(req, `login-fail:${hash(identifier)}`, 8, 15 * 60 * 1000);
      fail(401, "Email/employee ID or password is incorrect.");
    }
    if (!user.active) {
      if (user.restricted_at) {
        fail(403, "Your portal login access has been restricted by administration. Please contact HR or management.");
      }
      rateLimit(req, `login-fail:${hash(identifier)}`, 8, 15 * 60 * 1000);
      fail(401, "Email/employee ID or password is incorrect.");
    }
    attempts.delete(loginFailKey);

    if (context.jar.mm_session) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(context.jar.mm_session));
    const session = makeSession(res, user.id);
    audit(user.id, "auth.login", "user", user.id);
    return { status: 200, body: { user: safeUser(sessions.get(hash(session.rawSession), timestamp())), csrfToken: session.csrf } };
  }
  if (method === "POST" && path === "/api/auth/logout") {
    if (context.user) {
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(context.user.token_hash);
      audit(context.user.user_id, "auth.logout", "user", context.user.user_id);
    }
    setCookies(res, [cookieHeader("mm_session", "", 0, true), cookieHeader("mm_csrf", "", 0, false)]);
    return { status: 200, body: { ok: true } };
  }
  if (method === "POST" && path === "/api/auth/activate") {
    const token = requiredString(body.token, "Activation token", 128, 20);
    const password = requiredString(body.password, "Password", 256, 12);
    if (!/[A-Z]/.test(password)) fail(400, "Password must include at least one capital letter (A-Z).");
    if (!/[0-9]/.test(password)) fail(400, "Password must include at least one number (0-9).");
    if (!/[^A-Za-z0-9]/.test(password)) fail(400, "Password must include at least one special character (!@#$%^&*...).");
    const tokenRow = db.prepare("SELECT * FROM activation_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?").get(hash(token), timestamp());
    if (!tokenRow) fail(400, "This activation link is invalid, expired, or already used.");
    withTransaction(() => {
      const activated = db.prepare("UPDATE users SET password_hash = ?, active = 1 WHERE id = ? AND active = 0 AND restricted_at IS NULL")
        .run(hashPassword(password), tokenRow.user_id);
      if (activated.changes !== 1) fail(403, "This account cannot be activated. Contact HR or management.");
      db.prepare("UPDATE activation_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL").run(timestamp(), tokenRow.id);
      audit(tokenRow.user_id, "account.activated", "user", tokenRow.user_id);
    });
    return { status: 200, body: { ok: true, message: "Account activated. You can now sign in." } };
  }
  if (method === "POST" && path === "/api/auth/password-reset/request") {
    if (typeof body.email !== "string" || !body.email.trim()) fail(400, "Work email is required.");
    const email = requiredString(body.email, "Email", 254, 5).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, "Enter a valid work email address.");
    rateLimit(req, `password-reset:${hash(email)}`, 5, 60 * 60 * 1000);
    const user = db.prepare("SELECT id, role FROM users WHERE email = ? COLLATE NOCASE AND active = 1").get(email);
    if (user && mailProviderConfiguration().configured) {
      const rawToken = randomBytes(32).toString("base64url");
      withTransaction(() => {
        db.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").run(timestamp(), user.id);
        db.prepare("INSERT INTO password_reset_tokens(user_id, token_hash, expires_at) VALUES (?, ?, ?)").run(
          user.id,
          hash(rawToken),
          new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        );
      });
      const resetUrl = `${employeePortalUrl}?reset=${encodeURIComponent(rawToken)}`;
      const resetMail = portalNoticeEmail({
        heading: "Reset your MetaMinds Pvt. Ltd. password",
        preheader: "One-time link to reset your MetaMinds password",
        message: "Use this one-time link within 60 minutes to reset your password. If you did not request a password reset, you can safely ignore this message.",
        ctaLabel: "Reset Password",
        ctaUrl: resetUrl,
        appUrl: appUrl.origin,
        logoUrl: resolvedCompanyLogoUrl(),
      });
      if (queueEmail(email, resetMail.subject, resetMail.text, resetMail.html, { kind: "password_reset" })) {
        void drainOutbox();
      }
    }
    return { status: 200, body: { ok: true, message: "If an active account matches that email and email delivery is configured, a reset link may be sent." } };
  }
  if (method === "POST" && path === "/api/auth/password-reset") {
    const token = requiredString(body.token, "Reset token", 128, 20);
    const password = requiredString(body.password, "Password", 256, 12);
    if (!/[A-Z]/.test(password)) fail(400, "Password must include at least one capital letter (A-Z).");
    if (!/[0-9]/.test(password)) fail(400, "Password must include at least one number (0-9).");
    if (!/[^A-Za-z0-9]/.test(password)) fail(400, "Password must include at least one special character (!@#$%^&*...).");
    const tokenRow = db.prepare("SELECT * FROM password_reset_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?").get(hash(token), timestamp());
    if (!tokenRow) fail(400, "This reset link is invalid, expired, or already used.");
    withTransaction(() => {
      const user = db.prepare("SELECT active FROM users WHERE id = ?").get(tokenRow.user_id);
      if (!user?.active) fail(400, "This reset link is invalid, expired, or already used.");
      const consumed = db.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?")
        .run(timestamp(), tokenRow.id, timestamp());
      if (consumed.changes !== 1) fail(400, "This reset link is invalid, expired, or already used.");
      const updated = db.prepare("UPDATE users SET password_hash = ? WHERE id = ? AND active = 1")
        .run(hashPassword(password), tokenRow.user_id);
      if (updated.changes !== 1) fail(400, "This reset link is invalid, expired, or already used.");
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(tokenRow.user_id);
      db.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL").run(timestamp(), tokenRow.user_id);
      audit(tokenRow.user_id, "auth.password_reset", "user", tokenRow.user_id);
    });
    return { status: 200, body: { ok: true, message: "Password updated. Please sign in again." } };
  }
  if (method === "POST" && path === "/api/applications/verification/start") {
    return startApplicationVerification(body, context, res);
  }
  if (method === "POST" && path === "/api/applications/verification/email/send") {
    return await sendApplicationOtp(body, context);
  }
  if (method === "POST" && path === "/api/applications/verification/email/verify") {
    return verifyApplicationOtp(body, context);
  }
  if (method === "POST" && path === "/api/applications") {
    rateLimit(req, "application", 5, 60 * 60 * 1000);
    const application = createApplication(body, context);
    setCookies(res, [cookieHeader("mm_application", "", 0, true)]);
    if (application.confirmationEmailQueued) void drainOutbox();
    publishRealtimeUpdate(["dashboard", "applications"]);
    return { status: 201, body: application };
  }
  if (method === "GET" && path === "/api/applications/status") {
    const reference = url.searchParams.get("reference") || "";
    if (!reference) fail(400, "Reference is required.");
    const app = db.prepare(`
      SELECT id, reference, full_name AS fullName, email, position, status, rejection_reason AS rejectionReason
      FROM employee_applications
      WHERE reference = ?
    `).get(reference);
    if (!app) fail(404, "Application not found.");
    let approvedEmployeeId = null;
    if (app.status === "approved") {
      const emp = db.prepare("SELECT employee_id FROM employees WHERE user_id = (SELECT id FROM users WHERE email = ? COLLATE NOCASE) OR employee_id = ?").get(app.email, app.reference);
      approvedEmployeeId = emp?.employee_id || app.reference;
    }
    return {
      status: 200,
      body: {
        status: app.status,
        fullName: app.fullName,
        email: app.email,
        position: app.position,
        employeeId: approvedEmployeeId,
        rejectionReason: app.status === "rejected" ? app.rejectionReason : null,
      },
    };
  }
  if (method === "GET" && path === "/api/dashboard") {
    const user = requireUser(context);
    return { status: 200, body: buildDashboard(user, context) };
  }
  const listApplicationDocuments = (applicationId) => db.prepare(`
    SELECT id, doc_type AS docType, original_name AS originalName, mime_type AS mimeType,
           size_bytes AS sizeBytes, created_at AS createdAt
    FROM application_documents
    WHERE application_id = ? AND doc_type IS NOT NULL
    ORDER BY id ASC
  `).all(applicationId);

  const getApplicationCorrection = (rawToken) => {
    const token = requiredString(rawToken, "Correction token", 128, 20);
    const application = db.prepare(`
      SELECT id, full_name AS fullName, email, rejection_reason AS message,
             correction_doc_types AS correctionDocTypes
      FROM employee_applications
      WHERE status = 'pending' AND correction_requested = 1
        AND correction_token_hash = ? AND correction_expires_at > ?
    `).get(hash(token), timestamp());
    if (!application) fail(404, "This document correction link is invalid, expired, or already used.");
    let docTypes;
    try {
      docTypes = JSON.parse(application.correctionDocTypes || "[]");
    } catch {
      fail(500, "The stored document correction request is invalid.");
    }
    if (
      !Array.isArray(docTypes)
      || docTypes.length === 0
      || docTypes.some((docType) => !ALL_APPLICATION_DOCUMENTS.some((spec) => spec.key === docType))
    ) {
      fail(500, "The stored document correction request is invalid.");
    }
    return { application, docTypes, token };
  };

  if (method === "GET" && path === "/api/applications/correction") {
    const { application, docTypes } = getApplicationCorrection(url.searchParams.get("token"));
    const documents = db.prepare(`
      SELECT doc_type AS docType, original_name AS originalName
      FROM application_documents WHERE application_id = ? AND doc_type IN (${docTypes.map(() => "?").join(",")})
    `).all(application.id, ...docTypes);
    return {
      status: 200,
      body: {
        fullName: application.fullName,
        email: application.email,
        message: application.message,
        documents: docTypes.map((docType) => ({
          docType,
          label: ALL_APPLICATION_DOCUMENTS.find((spec) => spec.key === docType)?.label ?? docType,
          currentName: documents.find((doc) => doc.docType === docType)?.originalName ?? null,
        })),
      },
    };
  }

  if (method === "POST" && path === "/api/applications/correction") {
    const { application, docTypes, token } = getApplicationCorrection(body.token);
    if (!body.documents || typeof body.documents !== "object" || Array.isArray(body.documents)) {
      fail(400, "Upload the requested replacement documents.");
    }
    const uploadKeys = Object.keys(body.documents);
    if (uploadKeys.length !== docTypes.length || uploadKeys.some((key) => !docTypes.includes(key))) {
      fail(400, "Upload a replacement PDF for each requested document and no others.");
    }
    const replacementDocs = docTypes.map((docType) => {
      const spec = ALL_APPLICATION_DOCUMENTS.find((item) => item.key === docType);
      if (!spec) fail(500, "The stored document correction request is invalid.");
      const upload = body.documents[docType];
      if (!upload || typeof upload !== "object" || Array.isArray(upload)) {
        fail(400, `${spec.label} must be uploaded as a PDF.`);
      }
      let validated;
      try {
        validated = validateUploadedDataUrl(upload.dataUrl, {
          allowPdf: true,
          maxBytes: MAX_APPLICATION_DOCUMENT_BYTES,
          fieldLabel: spec.label,
        });
        if (validated.mimeType !== "application/pdf") fail(400, `${spec.label} must be a PDF file.`);
      } catch (error) {
        fail(400, error instanceof Error ? error.message : `${spec.label} must be a valid PDF file.`);
      }
      const cleanName = (typeof upload.fileName === "string" ? upload.fileName : "")
        .replace(/[^A-Za-z0-9._ -]/g, "_")
        .slice(0, 120) || `${spec.defaultFileName}.pdf`;
      return {
        docType,
        originalName: cleanName,
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes,
        encryptedContent: encryptPayload({ dataUrl: validated.dataUrl }),
      };
    });
    return withTransaction(() => {
      const stillActive = db.prepare(`
        SELECT 1 FROM employee_applications
        WHERE id = ? AND status = 'pending' AND correction_requested = 1
          AND correction_token_hash = ? AND correction_expires_at > ?
      `).get(application.id, hash(token), timestamp());
      if (!stillActive) fail(409, "This document correction link is no longer active.");
      const replaceDoc = db.prepare(`
        INSERT INTO application_documents(
          application_id, private_storage_key, original_name, mime_type, size_bytes, doc_type, encrypted_content
        )
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(application_id, doc_type) WHERE doc_type IS NOT NULL
        DO UPDATE SET private_storage_key = excluded.private_storage_key,
                      original_name = excluded.original_name,
                      mime_type = excluded.mime_type,
                      size_bytes = excluded.size_bytes,
                      encrypted_content = excluded.encrypted_content,
                      created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      `);
      for (const doc of replacementDocs) {
        replaceDoc.run(
          application.id,
          `enc-app-${application.id}-${doc.docType}-${randomBytes(8).toString("hex")}`,
          doc.originalName,
          doc.mimeType,
          doc.sizeBytes,
          doc.docType,
          doc.encryptedContent,
        );
      }
      db.prepare(`
        UPDATE employee_applications
        SET correction_requested = 0, correction_doc_types = NULL, correction_token_hash = NULL,
            correction_expires_at = NULL, rejection_reason = NULL, reviewed_by = NULL, reviewed_at = NULL
        WHERE id = ?
      `).run(application.id);
      audit(null, "application.documents_resubmitted", "employee_application", application.id);
      return { status: 200, body: { ok: true, message: "Replacement documents submitted for HR review." } };
    });
  }

  const decryptApplicationDocument = (applicationId, docType, viewerUserId, auditAction, auditEntityId) => {
    if (!ALL_APPLICATION_DOCUMENTS.some((item) => item.key === docType)) {
      fail(404, "Document type not found.");
    }
    const doc = db.prepare(`
      SELECT id, doc_type AS docType, original_name AS originalName, mime_type AS mimeType,
             size_bytes AS sizeBytes, encrypted_content AS encryptedContent
      FROM application_documents
      WHERE application_id = ? AND doc_type = ?
    `).get(applicationId, docType);
    if (!doc || !doc.encryptedContent) fail(404, "Encrypted document not found.");
    const decrypted = decryptPayload(doc.encryptedContent);
    audit(viewerUserId, auditAction, "application_document", auditEntityId ?? doc.id);
    return {
      id: doc.id,
      applicationId,
      docType: doc.docType,
      originalName: doc.originalName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      dataUrl: decrypted.dataUrl,
    };
  };

  const resolveEmployeeApplication = (employeeRowId) => {
    const row = db.prepare(`
      SELECT e.id AS employeeId, u.email, a.id AS applicationId, a.employment_type AS employmentType
      FROM employees e
      JOIN users u ON u.id = e.user_id
      LEFT JOIN employee_applications a ON a.email = u.email COLLATE NOCASE
      WHERE e.id = ?
      ORDER BY CASE WHEN LOWER(a.status) = 'approved' THEN 0 ELSE 1 END, a.id DESC
      LIMIT 1
    `).get(employeeRowId);
    if (!row) fail(404, "Employee not found.");
    return row;
  };

  if (method === "GET" && path === "/api/applications") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const selectCols = `
      a.id, a.reference, a.full_name AS name, a.first_name AS firstName, a.last_name AS lastName,
      a.email, a.phone, a.employment_type AS employmentType, a.position, a.department,
      a.proposed_joining_date AS proposedJoiningDate, a.discussed_salary AS discussedSalary,
      a.education, a.blood_group AS bloodGroup, a.experience_level AS experienceLevel,
      a.experience_years AS experienceYears, a.experience_months AS experienceMonths,
      a.status, a.rejection_reason AS rejectionReason,
      a.correction_requested AS correctionRequested, a.correction_doc_types AS correctionDocTypesJson,
      a.photo_url AS photoUrl, a.created_at AS createdAt, e.id AS employeeRowId,
      e.employee_id AS employeeId, e.mobile_attendance_enabled AS mobileAttendanceEnabled,
      a.intern_profile_json AS internProfileJson,
      a.intern_agreement_accepted_at AS internAgreementAcceptedAt,
      a.intern_agreement_version AS internAgreementVersion,
      a.intern_signature_enc AS internSignatureEnc
    `;
    const rawStatus = url.searchParams.get("status");
    const statusParam = rawStatus ? rawStatus.toLowerCase().trim() : "pending";
    const validStatuses = ["pending", "approved", "rejected"];

    const rows = validStatuses.includes(statusParam)
      ? db.prepare(`SELECT ${selectCols} FROM employee_applications a LEFT JOIN employees e ON e.user_id = (SELECT u.id FROM users u WHERE u.email = a.email COLLATE NOCASE) WHERE LOWER(a.status) = ? ORDER BY a.id DESC`).all(statusParam)
      : db.prepare(`SELECT ${selectCols} FROM employee_applications a LEFT JOIN employees e ON e.user_id = (SELECT u.id FROM users u WHERE u.email = a.email COLLATE NOCASE) WHERE LOWER(a.status) = 'pending' ORDER BY a.id DESC`).all();
    return {
      status: 200,
      body: rows.map((row) => {
        let internProfile = null;
        try {
          internProfile = row.internProfileJson ? JSON.parse(row.internProfileJson) : null;
        } catch {
          internProfile = null;
        }
        let internSignatureDataUrl = null;
        try {
          internSignatureDataUrl = row.internSignatureEnc
            ? decryptPayload(row.internSignatureEnc)?.dataUrl ?? null
            : null;
        } catch {
          internSignatureDataUrl = null;
        }
        let correctionDocTypes = [];
        try {
          correctionDocTypes = row.correctionDocTypesJson ? JSON.parse(row.correctionDocTypesJson) : [];
          if (!Array.isArray(correctionDocTypes)) correctionDocTypes = [];
        } catch {
          correctionDocTypes = [];
        }
        const { internProfileJson, internSignatureEnc, correctionDocTypesJson, ...application } = row;
        return {
          ...application,
          mobileAttendanceEnabled: Boolean(application.mobileAttendanceEnabled),
          correctionRequested: Boolean(application.correctionRequested),
          correctionDocTypes,
          internProfile,
          internSignatureDataUrl,
          documents: listApplicationDocuments(row.id),
        };
      }),
    };
  }
  const mobileAttendanceAccessMatch = path.match(/^\/api\/applications\/(\d+)\/mobile-attendance-access$/);
  if (method === "POST" && mobileAttendanceAccessMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const applicationId = requiredPositiveInteger(mobileAttendanceAccessMatch[1], "Application ID");
    if (typeof body.enabled !== "boolean") {
      fail(400, "Mobile attendance access must be enabled or disabled.");
    }
    const employee = db.prepare(`
      SELECT e.id, e.mobile_attendance_enabled AS mobileAttendanceEnabled
      FROM employee_applications a
      JOIN users u ON u.email = a.email COLLATE NOCASE
      JOIN employees e ON e.user_id = u.id
      WHERE a.id = ? AND LOWER(a.status) = 'approved'
    `).get(applicationId);
    if (!employee) {
      fail(409, "Mobile attendance access can only be managed for an approved application with an employee profile.");
    }
    db.prepare("UPDATE employees SET mobile_attendance_enabled = ? WHERE id = ?")
      .run(body.enabled ? 1 : 0, employee.id);
    audit(user.user_id, "application.mobile_attendance_access_updated", "employee", employee.id);
    publishRealtimeUpdate(["applications", "dashboard", "employees"]);
    return {
      status: 200,
      body: { applicationId, employeeRowId: employee.id, mobileAttendanceEnabled: body.enabled },
    };
  }
  const applicationDocumentMatch = path.match(/^\/api\/applications\/(\d+)\/documents\/([A-Za-z0-9_]+)$/);
  if (method === "GET" && applicationDocumentMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const applicationId = requiredPositiveInteger(applicationDocumentMatch[1], "Application ID");
    const docType = applicationDocumentMatch[2];
    return {
      status: 200,
      body: decryptApplicationDocument(applicationId, docType, user.user_id, "application.document_viewed"),
    };
  }
  const applicationAction = path.match(/^\/api\/applications\/(\d+)\/(approve|reject|request-correction)$/);
  if (method === "POST" && applicationAction) {
    const user = requireUser(context);
    const id = requiredPositiveInteger(applicationAction[1], "Application ID");
    if (applicationAction[2] === "approve") {
      const result = approveApplication(user, id, body.employeeId);
      void drainOutbox();
      publishRealtimeUpdate(["dashboard", "applications", "employees"]);
      return { status: 200, body: result };
    }
    const result = applicationAction[2] === "reject"
      ? rejectApplication(user, id, body.reason)
      : requestApplicationCorrection(user, id, body.reason, body.docTypes);
    void drainOutbox();
    publishRealtimeUpdate(["dashboard", "applications"]);
    return { status: 200, body: result };
  }
  const applicationDeleteMatch = path.match(/^\/api\/applications\/(\d+)$/);
  if (method === "DELETE" && applicationDeleteMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const applicationId = requiredPositiveInteger(applicationDeleteMatch[1], "Application ID");
    const application = db.prepare(`
      SELECT id, reference, email, invitation_id AS invitationId, status
      FROM employee_applications
      WHERE id = ?
    `).get(applicationId);
    if (!application) {
      const previousDeletion = db.prepare(`
        SELECT id FROM audit_logs
        WHERE action = 'application.rejected_deleted'
          AND entity_type = 'application'
          AND entity_id = ?
      `).get(String(applicationId));
      if (!previousDeletion) fail(404, "Application not found.");
      db.exec("PRAGMA secure_delete = ON");
      const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
      if (checkpoint?.busy !== 0) {
        fail(503, "Application data was removed, but SQLite could not securely purge its write-ahead log. Retry the delete action.");
      }
      return { status: 200, body: { ok: true, id: applicationId, alreadyDeleted: true } };
    }
    if (application.status !== "rejected") {
      fail(409, "Only rejected applications can be permanently deleted.");
    }

    db.exec("PRAGMA secure_delete = ON");
    withTransaction(() => {
      db.prepare("DELETE FROM application_documents WHERE application_id = ?").run(applicationId);
      if (application.invitationId) {
        db.prepare("DELETE FROM application_verifications WHERE invitation_id = ?").run(application.invitationId);
      }
      db.prepare("DELETE FROM employee_applications WHERE id = ?").run(applicationId);
      if (application.invitationId) {
        db.prepare("DELETE FROM application_invitations WHERE id = ?").run(application.invitationId);
      }

      const remainingApplications = db.prepare(
        "SELECT COUNT(*) AS count FROM employee_applications WHERE email = ? COLLATE NOCASE",
      ).get(application.email).count;
      const remainingInvitations = db.prepare(
        "SELECT COUNT(*) AS count FROM application_invitations WHERE email = ? COLLATE NOCASE",
      ).get(application.email).count;
      const existingUser = db.prepare("SELECT id FROM users WHERE email = ? COLLATE NOCASE").get(application.email);
      if (!remainingApplications && !remainingInvitations && !existingUser) {
        db.prepare("DELETE FROM application_verifications WHERE email = ? COLLATE NOCASE").run(application.email);
        db.prepare("DELETE FROM email_outbox WHERE recipient = ? COLLATE NOCASE").run(application.email);
      }
      deleteApplicationCommunications(application.email, [application.reference]);
      audit(user.user_id, "application.rejected_deleted", "application", applicationId);
    });

    const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (checkpoint?.busy !== 0) {
      fail(503, "Application data was deleted, but SQLite could not securely purge its write-ahead log. Retry the delete action.");
    }
    publishRealtimeUpdate(["dashboard", "applications"]);
    return { status: 200, body: { ok: true, id: applicationId, alreadyDeleted: false } };
  }
  if (method === "GET" && path === "/api/employees") {
    const user = requireUser(context);
    if (!["ceo", "hr", "team_lead", "employee"].includes(user.role)) fail(403, "Not authorized.");
    return { status: 200, body: listVisibleEmployees(user) };
  }
  const employeePositionMatch = path.match(/^\/api\/employees\/(\d+)\/position$/);
  if (method === "POST" && employeePositionMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    fail(409, "Position changes must use the email-verified promotion workflow.");
  }
  const promotionCodeRequestMatch = path.match(/^\/api\/employees\/(\d+)\/promotion-code$/);
  if (method === "POST" && promotionCodeRequestMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    rateLimit(req, `employee-promotion-request-${user.user_id}`, 5, 15 * 60 * 1000);
    const employeeId = requiredPositiveInteger(promotionCodeRequestMatch[1], "Employee ID");
    const employeeCode = requiredString(body.employeeCode, "New employee ID", 40, 2).trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/.test(employeeCode)) {
      fail(400, "New employee ID may contain letters, numbers, periods, underscores, and hyphens.");
    }
    const position = requiredString(body.position, "New position", 120, 2).replace(/\s+/g, " ");
    const employee = db.prepare(`
      SELECT e.id, e.employee_id AS employeeCode, e.full_name AS fullName,
             e.archived_at AS archivedAt, u.email, u.role, u.active,
             u.restricted_at AS restrictedAt
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE e.id = ?
    `).get(employeeId);
    if (!employee) fail(404, "Employee not found.");
    if (employee.role === "ceo") fail(403, "The admin account cannot be promoted here.");
    if (employee.archivedAt || employee.restrictedAt || !employee.active) {
      fail(409, "Only active employees can be promoted.");
    }
    if (employee.employeeCode.toLowerCase() === employeeCode.toLowerCase()) {
      fail(400, "Enter a new employee ID that differs from the current ID.");
    }
    if (db.prepare("SELECT 1 FROM employees WHERE lower(employee_id) = lower(?) AND id <> ?")
      .get(employeeCode, employeeId)) {
      fail(409, "That employee ID is already in use.");
    }
    if (typeof user.email !== "string" || !user.email) {
      fail(409, "The administrator account has no registered email address for promotion verification.");
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const challenge = withTransaction(() => {
      db.prepare(`
        UPDATE employee_promotion_challenges
        SET consumed_at = ?
        WHERE employee_id = ? AND requested_by = ? AND consumed_at IS NULL
      `).run(timestamp(), employeeId, user.user_id);
      const result = db.prepare(`
        INSERT INTO employee_promotion_challenges (
          employee_id, requested_by, current_employee_code, proposed_employee_code,
          proposed_position, code_hash, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(employeeId, user.user_id, employee.employeeCode, employeeCode, position, hash(code), expiresAt);
      const messageId = queueEmailMessage(
        user.email,
        "Confirm employee promotion",
        `Your MetaMinds promotion confirmation code is ${code}. It expires in 10 minutes. If you did not request this change, ignore this email.`,
        null,
        { kind: "employee_promotion", employeeId },
      );
      if (!messageId) {
        fail(503, mailProviderConfiguration().message || "Promotion verification email could not be queued.");
      }
      return { id: Number(result.lastInsertRowid), messageId };
    });
    const delivered = await deliverOutboxMessageDetailed(challenge.messageId);
    const message = db.prepare("SELECT status, last_error FROM email_outbox WHERE id = ?").get(challenge.messageId);
    const emailSent = delivered.sent || message?.status === "sent";
    if (!emailSent && !delivered.browserRelay) {
      db.prepare("UPDATE employee_promotion_challenges SET consumed_at = ? WHERE id = ?")
        .run(timestamp(), challenge.id);
      fail(502, message?.last_error || "Promotion verification email could not be delivered.");
    }
    return {
      status: 200,
      body: {
        ok: true,
        challengeId: challenge.id,
        expiresAt,
        emailSent,
        ...(delivered.browserRelay ? { browserRelay: delivered.browserRelay } : {}),
      },
    };
  }
  const employeePromoteMatch = path.match(/^\/api\/employees\/(\d+)\/promote$/);
  if (method === "POST" && employeePromoteMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    rateLimit(req, `employee-promotion-confirm-${user.user_id}`, 10, 15 * 60 * 1000);
    const employeeId = requiredPositiveInteger(employeePromoteMatch[1], "Employee ID");
    const challengeId = requiredPositiveInteger(body.challengeId, "Promotion challenge");
    const code = typeof body.code === "string" && /^\d{6}$/.test(body.code) ? body.code : "";
    if (!code) fail(400, "Enter the 6-digit confirmation code.");
    const challenge = db.prepare(`
      SELECT c.id, c.employee_id AS employeeId, c.current_employee_code AS currentEmployeeCode,
             c.proposed_employee_code AS proposedEmployeeCode, c.proposed_position AS proposedPosition,
             c.code_hash AS codeHash, c.attempts, c.expires_at AS expiresAt,
             c.consumed_at AS consumedAt,
             e.full_name AS fullName, e.employee_id AS employeeCode, e.archived_at AS archivedAt,
             u.id AS userId, u.role, u.active, u.restricted_at AS restrictedAt
      FROM employee_promotion_challenges c
      JOIN employees e ON e.id = c.employee_id
      JOIN users u ON u.id = e.user_id
      WHERE c.id = ? AND c.employee_id = ? AND c.requested_by = ?
    `).get(challengeId, employeeId, user.user_id);
    if (!challenge) fail(404, "Promotion confirmation was not found. Request a new code.");
    if (challenge.consumedAt) fail(409, "This promotion confirmation has already been used. Request a new code.");
    if (challenge.expiresAt <= timestamp()) {
      db.prepare("UPDATE employee_promotion_challenges SET consumed_at = ? WHERE id = ?")
        .run(timestamp(), challengeId);
      fail(410, "The promotion confirmation code has expired. Request a new code.");
    }
    if (challenge.attempts >= 5) fail(429, "Too many incorrect codes. Request a new promotion code.");
    if (!timingSafeHashEqual(hash(code), challenge.codeHash)) {
      db.prepare(`
        UPDATE employee_promotion_challenges
        SET attempts = attempts + 1,
            consumed_at = CASE WHEN attempts + 1 >= 5 THEN ? ELSE consumed_at END
        WHERE id = ? AND consumed_at IS NULL AND attempts < 5
      `).run(timestamp(), challengeId);
      fail(400, "The promotion confirmation code is incorrect.");
    }
    if (
      challenge.role === "ceo" || challenge.archivedAt || challenge.restrictedAt || !challenge.active ||
      challenge.employeeCode !== challenge.currentEmployeeCode
    ) {
      fail(409, "This employee's account changed. Start the promotion again.");
    }
    withTransaction(() => {
      if (db.prepare("SELECT 1 FROM employees WHERE lower(employee_id) = lower(?) AND id <> ?")
        .get(challenge.proposedEmployeeCode, employeeId)) {
        fail(409, "That employee ID is now in use. Start the promotion again with a different ID.");
      }
      const consumed = db.prepare(`
        UPDATE employee_promotion_challenges SET consumed_at = ?
        WHERE id = ? AND employee_id = ? AND requested_by = ? AND consumed_at IS NULL
          AND attempts < 5 AND expires_at > ?
      `).run(timestamp(), challengeId, employeeId, user.user_id, timestamp());
      if (consumed.changes !== 1) fail(409, "This promotion confirmation is no longer valid. Request a new code.");
      const updated = db.prepare(`
        UPDATE employees
        SET employee_id = ?, position = ?
        WHERE id = ? AND employee_id = ? AND archived_at IS NULL
      `).run(
        challenge.proposedEmployeeCode,
        challenge.proposedPosition,
        employeeId,
        challenge.currentEmployeeCode,
      );
      if (updated.changes !== 1) fail(409, "This employee's details changed. Start the promotion again.");
      audit(user.user_id, "employee.promoted", "employee", employeeId);
      const recipients = db.prepare(`
        SELECT u.id AS userId
        FROM users u
        JOIN employees e ON e.user_id = u.id
        WHERE u.role IN ('employee', 'hr', 'team_lead')
          AND u.active = 1 AND u.restricted_at IS NULL AND e.archived_at IS NULL
      `).all();
      const message = `${challenge.fullName} has been promoted to ${challenge.proposedPosition}.`;
      for (const recipient of recipients) {
        notifyUser(
          recipient.userId,
          "promotion",
          "Employee promotion",
          message,
          null,
          {
            kind: "employee_promoted",
            employeeId,
            employeeCode: challenge.proposedEmployeeCode,
            position: challenge.proposedPosition,
          },
        );
      }
    });
    return {
      status: 200,
      body: {
        ok: true,
        id: employeeId,
        employeeCode: challenge.proposedEmployeeCode,
        position: challenge.proposedPosition,
      },
    };
  }
  const employeeRestrictMatch = path.match(/^\/api\/employees\/(\d+)\/restrict$/);
  if (method === "POST" && employeeRestrictMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(employeeRestrictMatch[1], "Employee ID");
    const employee = db.prepare(`
      SELECT e.id, e.employee_id AS employeeCode, e.full_name AS fullName,
             e.archived_at AS archivedAt, u.id AS userId, u.email, u.role, u.active,
             u.restricted_at AS restrictedAt
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE e.id = ?
    `).get(employeeId);
    if (!employee) fail(404, "Employee not found.");
    if (employee.role === "ceo") fail(403, "The admin account cannot be restricted here.");
    if (employee.archivedAt) fail(409, "Unarchive this employee before changing their portal access.");
    if (employee.restrictedAt && !employee.active) {
      fail(409, "This employee's portal login access is already restricted.");
    }
    const restrictedAt = timestamp();
    const emailContent = loginRestrictedEmail({
      name: employee.fullName,
      employeeId: employee.employeeCode,
      appUrl: appUrl.origin,
      logoUrl: resolvedCompanyLogoUrl(),
    });
    const emailMessageId = withTransaction(() => {
      db.prepare("UPDATE users SET active = 0, restricted_at = ? WHERE id = ?").run(restrictedAt, employee.userId);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(employee.userId);
      audit(user.user_id, "employee.login_restricted", "employee", employeeId, {
        employeeCode: employee.employeeCode,
      });
      return queueEmailMessage(employee.email, emailContent.subject, emailContent.text, emailContent.html, {
        fullName: employee.fullName,
        kind: "restriction",
      });
    });
    let emailQueued = false;
    let emailError = "";
    let browserRelay = null;
    const activeMail = mailProviderConfiguration();
    if (emailMessageId) {
      const delivered = await deliverOutboxMessageDetailed(emailMessageId);
      const message = db.prepare("SELECT status, last_error FROM email_outbox WHERE id = ?").get(emailMessageId);
      emailQueued = delivered.sent || message?.status === "sent";
      browserRelay = delivered.browserRelay;
      if (!emailQueued && !browserRelay) {
        emailError = message?.last_error || "Email delivery failed.";
      }
    } else {
      emailError = activeMail.message;
    }
    publishRealtimeUpdate(["dashboard", "employees"]);
    return {
      status: 200,
      body: {
        ok: true,
        id: employeeId,
        employeeId: employee.employeeCode,
        active: 0,
        restrictedAt,
        emailQueued,
        emailError,
        ...(browserRelay ? { browserRelay } : {}),
      },
    };
  }
  const employeeRestoreMatch = path.match(/^\/api\/employees\/(\d+)\/restore$/);
  if (method === "POST" && employeeRestoreMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(employeeRestoreMatch[1], "Employee ID");
    const employee = db.prepare(`
      SELECT e.id, e.employee_id AS employeeCode, e.archived_at AS archivedAt,
             u.id AS userId, u.role, u.password_hash AS passwordHash, u.restricted_at AS restrictedAt
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE e.id = ?
    `).get(employeeId);
    if (!employee) fail(404, "Employee not found.");
    if (employee.role === "ceo") fail(403, "Admin access is managed separately.");
    if (employee.archivedAt) fail(409, "Return this employee to the restricted section before restoring login access.");
    if (!employee.restrictedAt) fail(409, "This employee's portal login is not restricted.");
    const nextActive = employee.passwordHash ? 1 : 0;
    db.prepare("UPDATE users SET active = ?, restricted_at = NULL WHERE id = ?").run(nextActive, employee.userId);
    audit(user.user_id, "employee.login_restored", "employee", employeeId, { employeeCode: employee.employeeCode });
    publishRealtimeUpdate(["dashboard", "employees"]);
    return { status: 200, body: { ok: true, id: employeeId, active: nextActive, restrictedAt: null } };
  }
  const employeeDocumentDeleteMatch = path.match(/^\/api\/employees\/(\d+)\/documents$/);
  if (method === "DELETE" && employeeDocumentDeleteMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(employeeDocumentDeleteMatch[1], "Employee ID");
    const employee = db.prepare(`
      SELECT e.employee_id AS employeeCode, e.archived_at AS archivedAt,
             u.email, u.role, u.active, u.restricted_at AS restrictedAt
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE e.id = ?
    `).get(employeeId);
    if (!employee) fail(404, "Employee not found.");
    if (employee.role === "ceo") fail(403, "The admin account cannot be changed here.");
    if (employee.archivedAt) fail(409, "This employee's profile and documents have already been removed.");
    if (!employee.restrictedAt || employee.active) {
      fail(409, "Restrict the employee's portal access before removing their documents.");
    }

    const applications = db.prepare(`
      SELECT education_10th_doc AS education10thDoc,
             education_inter_doc AS educationInterDoc,
             education_higher_doc AS educationHigherDoc,
             pan_front AS panFront, pan_back AS panBack,
             aadhar_front AS aadharFront, aadhar_back AS aadharBack
      FROM employee_applications
      WHERE email = ? COLLATE NOCASE
    `).all(employee.email);
    const applicationDocumentCount = db.prepare(`
      SELECT COUNT(*) AS count
      FROM application_documents
      WHERE application_id IN (
        SELECT id FROM employee_applications WHERE email = ? COLLATE NOCASE
      )
    `).get(employee.email).count;
    const legacyDocumentCount = applications.reduce((count, application) =>
      count + [
        application.education10thDoc,
        application.educationInterDoc,
        application.educationHigherDoc,
        application.panFront,
        application.panBack,
        application.aadharFront,
        application.aadharBack,
      ].filter(Boolean).length, 0);

    db.exec("PRAGMA secure_delete = ON");
    withTransaction(() => {
      db.prepare(`
        DELETE FROM application_documents
        WHERE application_id IN (
          SELECT id FROM employee_applications WHERE email = ? COLLATE NOCASE
        )
      `).run(employee.email);
      db.prepare(`
        UPDATE employee_applications
        SET education_10th_doc = NULL,
            education_inter_doc = NULL,
            education_higher_doc = NULL,
            pan_front = NULL,
            pan_back = NULL,
            aadhar_front = NULL,
            aadhar_back = NULL
        WHERE email = ? COLLATE NOCASE
      `).run(employee.email);
      audit(user.user_id, "employee.documents_deleted", "employee", employeeId);
    });

    const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (checkpoint?.busy !== 0) {
      fail(503, "Employee documents were removed, but SQLite could not securely purge its write-ahead log. Retry the delete action.");
    }
    return {
      status: 200,
      body: { ok: true, id: employeeId, documentsRemoved: applicationDocumentCount + legacyDocumentCount },
    };
  }
  const employeeArchiveMatch = path.match(/^\/api\/employees\/(\d+)\/archive$/);
  if (method === "POST" && employeeArchiveMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(employeeArchiveMatch[1], "Employee ID");
    const employee = db.prepare(`
      SELECT e.id, e.employee_id AS employeeCode, e.archived_at AS archivedAt,
             u.id AS userId, u.email, u.role, u.active, u.restricted_at AS restrictedAt
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE e.id = ?
    `).get(employeeId);
    if (!employee) fail(404, "Employee not found.");
    if (employee.role === "ceo") fail(403, "The admin account cannot be archived here.");
    if (employee.archivedAt) fail(409, "This employee is already archived.");
    if (!employee.restrictedAt || employee.active) {
      fail(409, "Restrict the employee's portal access before archiving their profile.");
    }

    const archivedAt = timestamp();
    const applicationDocumentCount = db.prepare(`
      SELECT COUNT(*) AS count
      FROM application_documents
      WHERE doc_type IS NOT NULL
        AND lower(replace(replace(doc_type, '_', ''), '-', '')) IN (
          'panfront', 'panback', 'aadharfront', 'aadharback', 'aadhaarfront', 'aadhaarback'
        )
        AND application_id IN (
          SELECT id FROM employee_applications WHERE email = ? COLLATE NOCASE
        )
    `).get(employee.email).count;
    const applications = db.prepare(`
      SELECT pan_front AS panFront, pan_back AS panBack,
             aadhar_front AS aadharFront, aadhar_back AS aadharBack
      FROM employee_applications
      WHERE email = ? COLLATE NOCASE
    `).all(employee.email);
    const legacyKycCount = applications.reduce((count, application) =>
      count + [application.panFront, application.panBack, application.aadharFront, application.aadharBack]
        .filter(Boolean).length, 0);

    db.exec("PRAGMA secure_delete = ON");
    withTransaction(() => {
      db.prepare(`
        DELETE FROM application_documents
        WHERE doc_type IS NOT NULL
          AND lower(replace(replace(doc_type, '_', ''), '-', '')) IN (
            'panfront', 'panback', 'aadharfront', 'aadharback', 'aadhaarfront', 'aadhaarback'
          )
          AND application_id IN (
          SELECT id FROM employee_applications WHERE email = ? COLLATE NOCASE
        )
      `).run(employee.email);
      db.prepare(`
        UPDATE employee_applications
        SET pan_front = NULL, pan_back = NULL, aadhar_front = NULL, aadhar_back = NULL
        WHERE email = ? COLLATE NOCASE
      `).run(employee.email);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(employee.userId);
      db.prepare(`
        UPDATE users
        SET active = 0, restricted_at = COALESCE(restricted_at, ?)
        WHERE id = ?
      `).run(archivedAt, employee.userId);
      db.prepare(`
        UPDATE employee_promotion_challenges
        SET consumed_at = ?
        WHERE employee_id = ? AND consumed_at IS NULL
      `).run(archivedAt, employeeId);
      db.prepare("UPDATE employees SET archived_at = ? WHERE id = ? AND archived_at IS NULL")
        .run(archivedAt, employeeId);
      audit(user.user_id, "employee.archived", "employee", employeeId);
    });
    const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (checkpoint?.busy !== 0) {
      fail(503, "The employee's KYC documents were removed, but SQLite could not securely purge its write-ahead log. Retry the archive action.");
    }
    publishRealtimeUpdate(["dashboard", "employees"]);
    return {
      status: 200,
      body: {
        ok: true,
        id: employeeId,
        archivedAt,
        kycDocumentsRemoved: applicationDocumentCount + legacyKycCount,
      },
    };
  }
  const employeeUnarchiveMatch = path.match(/^\/api\/employees\/(\d+)\/unarchive$/);
  if (method === "POST" && employeeUnarchiveMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(employeeUnarchiveMatch[1], "Employee ID");
    const employee = db.prepare(`
      SELECT e.employee_id AS employeeCode, e.full_name AS fullName,
             e.archived_at AS archivedAt, u.id AS userId, u.email, u.role
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE e.id = ?
    `).get(employeeId);
    if (!employee) fail(404, "Employee not found.");
    if (employee.role === "ceo") fail(403, "Admin access is managed separately.");
    if (!employee.archivedAt) fail(409, "This employee is not archived.");
    const anonymizedEmail = `former-employee-${employee.userId}@redacted.invalid`;
    const profile = employee.email === anonymizedEmail && employee.fullName === "Former Employee"
      ? loadEmployeeProfileSnapshot(employeeId)
      : null;
    if (employee.email === anonymizedEmail && profile?.version !== 2) {
      fail(409, "The encrypted employee profile needed to restore this archived employee is missing or invalid.");
    }
    if (profile) {
      const originalEmailOwner = db.prepare(
        "SELECT id FROM users WHERE email = ? COLLATE NOCASE AND id <> ?",
      ).get(profile.user.email, employee.userId);
      if (originalEmailOwner) fail(409, "The employee's original email is now assigned to another account.");
      const departmentId = profile.employee.departmentId &&
        db.prepare("SELECT id FROM departments WHERE id = ?").get(profile.employee.departmentId)
        ? profile.employee.departmentId
        : null;
      const teamId = profile.employee.teamId &&
        db.prepare("SELECT id FROM teams WHERE id = ?").get(profile.employee.teamId)
        ? profile.employee.teamId
        : null;
      withTransaction(() => {
        db.prepare(`
          UPDATE employees
          SET full_name = ?, employment_type = ?, position = ?, department_id = ?, team_id = ?,
              proposed_joining_date = ?, photo_url = ?, first_name = ?, last_name = ?, phone = ?,
              discussed_salary = ?, education = ?, work_mode = ?, archived_at = NULL
          WHERE id = ?
        `).run(
          profile.employee.fullName,
          profile.employee.employmentType,
          profile.employee.position,
          departmentId,
          teamId,
          profile.employee.proposedJoiningDate,
          profile.employee.photoUrl,
          profile.employee.firstName,
          profile.employee.lastName,
          profile.employee.phone,
          profile.employee.discussedSalary,
          profile.employee.education,
          profile.employee.workMode,
          employeeId,
        );
        db.prepare(`
          UPDATE users
          SET email = ?, password_hash = ?, active = 0, restricted_at = ?,
              totp_secret_enc = ?, totp_confirmed = ?, totp_verified_date = ?
          WHERE id = ?
        `).run(
          profile.user.email,
          profile.user.passwordHash,
          profile.user.restrictedAt,
          profile.user.totpSecretEnc,
          profile.user.totpConfirmed,
          profile.user.totpVerifiedDate,
          employee.userId,
        );
        if (profile.selfProfile) {
          db.prepare(`
            INSERT INTO employee_self_profiles (
              employee_id, phone, address, emergency_name, emergency_relationship, emergency_phone, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            employeeId,
            profile.selfProfile.phone,
            profile.selfProfile.address,
            profile.selfProfile.emergencyName,
            profile.selfProfile.emergencyRelationship,
            profile.selfProfile.emergencyPhone,
            profile.selfProfile.updatedAt,
          );
        }
        const insertEmergencyContact = db.prepare(`
          INSERT INTO employee_emergency_contacts(employee_id, name, relationship, phone)
          VALUES (?, ?, ?, ?)
        `);
        for (const contact of profile.emergencyContacts) {
          insertEmergencyContact.run(employeeId, contact.name, contact.relationship, contact.phone);
        }
        const insertSkill = db.prepare("INSERT INTO employee_skills(employee_id, skill) VALUES (?, ?)");
        for (const skill of profile.skills) insertSkill.run(employeeId, skill);
        if (profile.employee.hadTeamMembership && teamId) {
          db.prepare("INSERT INTO team_members(team_id, employee_id) VALUES (?, ?)").run(teamId, employeeId);
        }
        audit(user.user_id, "employee.unarchived", "employee", employeeId, {
          employeeCode: employee.employeeCode,
        });
      });
      return {
        status: 200,
        body: { ok: true, id: employeeId, archivedAt: null, name: profile.employee.fullName },
      };
    }
    withTransaction(() => {
      db.prepare("UPDATE employees SET archived_at = NULL WHERE id = ?").run(employeeId);
      audit(user.user_id, "employee.unarchived", "employee", employeeId, {
        employeeCode: employee.employeeCode,
      });
    });
    return { status: 200, body: { ok: true, id: employeeId, archivedAt: null, name: employee.fullName } };
  }
  if (method === "GET" && path === "/api/attendance/analytics") {
    const user = requireUser(context);
    const selected = url.searchParams.get("employeeId");
    const selectedTeam = url.searchParams.get("teamId");
    return {
      status: 200,
      body: attendanceAnalyticsFor(
        user,
        url.searchParams.get("range") || "day",
        selected ? selected : null,
        selectedTeam ? selectedTeam : null,
        context,
      ),
    };
  }
  const employeeDocumentsMatch = path.match(/^\/api\/employees\/(\d+)\/documents$/);
  if (method === "GET" && employeeDocumentsMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeRowId = requiredPositiveInteger(employeeDocumentsMatch[1], "Employee ID");
    const record = resolveEmployeeApplication(employeeRowId);
    return {
      status: 200,
      body: {
        employeeId: record.employeeId,
        applicationId: record.applicationId ?? null,
        employmentType: record.employmentType ?? null,
        documents: record.applicationId ? listApplicationDocuments(record.applicationId) : [],
      },
    };
  }
  const employeeDocumentFileMatch = path.match(/^\/api\/employees\/(\d+)\/documents\/([A-Za-z0-9_]+)$/);
  if (method === "GET" && employeeDocumentFileMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeRowId = requiredPositiveInteger(employeeDocumentFileMatch[1], "Employee ID");
    const docType = employeeDocumentFileMatch[2];
    const record = resolveEmployeeApplication(employeeRowId);
    if (!record.applicationId) fail(404, "No application documents are linked to this employee.");
    return {
      status: 200,
      body: {
        employeeId: record.employeeId,
        ...decryptApplicationDocument(record.applicationId, docType, user.user_id, "employee.document_viewed"),
      },
    };
  }
  const employeeAttendanceMatch = path.match(/^\/api\/employees\/(\d+)\/attendance$/);
  if (method === "GET" && employeeAttendanceMatch) {
    const user = requireUser(context);
    const employeeRowId = requiredPositiveInteger(employeeAttendanceMatch[1], "Employee ID");
    return {
      status: 200,
      body: employeeAttendanceDetail(
        user,
        employeeRowId,
        url.searchParams.get("month") || currentDateInZone().slice(0, 7),
      ),
    };
  }
  /* People Intelligence endpoints temporarily commented out
  if (method === "GET" && path === "/api/skills-map") {
    const user = requireUser(context);
    const visible = listVisibleEmployees(user);
    if (!visible.length) return { status: 200, body: [] };
    const marks = visible.map(() => "?").join(",");
    return { status: 200, body: db.prepare(`
      SELECT e.id AS employeeId, e.full_name AS name, e.employee_id AS employeeCode,
             e.position, d.name AS department, t.name AS team, s.skill
      FROM employees e JOIN users u ON u.id = e.user_id AND u.active = 1
      LEFT JOIN departments d ON d.id = e.department_id
      LEFT JOIN teams t ON t.id = e.team_id
      LEFT JOIN employee_skills s ON s.employee_id = e.id
      WHERE e.id IN (${marks}) ORDER BY e.full_name COLLATE NOCASE, s.skill COLLATE NOCASE
    `).all(...visible.map((employee) => employee.id)) };
  }
  if (path === "/api/me/skills") {
    const user = requireUser(context);
    const employee = getEmployeeForUser(user);
    if (method === "GET") {
      return { status: 200, body: db.prepare("SELECT skill FROM employee_skills WHERE employee_id = ? ORDER BY skill COLLATE NOCASE").all(employee.id).map((row) => row.skill) };
    }
    if (method === "POST") {
      if (!Array.isArray(body.skills) || body.skills.length > 30) fail(400, "Enter up to 30 skills.");
      const skills = [...new Set(body.skills.map((item) => requiredString(item, "Skill", 60, 2).replace(/\s+/g, " ").trim()))];
      if (skills.some((skill) => /[<>\u0000-\u001f]/.test(skill))) fail(400, "Skills contain unsupported characters.");
      withTransaction(() => {
        db.prepare("DELETE FROM employee_skills WHERE employee_id = ?").run(employee.id);
        const insert = db.prepare("INSERT INTO employee_skills(employee_id, skill) VALUES (?, ?)");
        for (const skill of skills) insert.run(employee.id, skill);
        audit(user.user_id, "employee.skills_updated", "employee", employee.id);
      });
      return { status: 200, body: { ok: true, skills } };
    }
  }
  if (path === "/api/attendance/corrections") {
    const user = requireUser(context);
    if (method === "GET") {
      const visible = listVisibleEmployees(user).map((employee) => employee.id);
      if (user.role === "employee") {
        const employee = getEmployeeForUser(user);
        return { status: 200, body: db.prepare(`
          SELECT c.id, c.attendance_record_id AS attendanceRecordId, r.attendance_date AS date,
                 r.check_in AS currentCheckIn, r.check_out AS currentCheckOut,
                 c.proposed_check_in AS proposedCheckIn, c.proposed_check_out AS proposedCheckOut,
                 c.reason, c.status, c.reviewed_at AS reviewedAt
          FROM attendance_corrections c JOIN attendance_records r ON r.id = c.attendance_record_id
          WHERE r.employee_id = ? ORDER BY c.id DESC LIMIT 100
        `).all(employee.id) };
      }
      if (!visible.length) return { status: 200, body: [] };
      const marks = visible.map(() => "?").join(",");
      return { status: 200, body: db.prepare(`
        SELECT c.id, c.attendance_record_id AS attendanceRecordId, e.full_name AS employeeName,
               e.employee_id AS employeeCode, e.photo_url AS photoUrl, r.attendance_date AS date, r.check_in AS currentCheckIn,
               r.check_out AS currentCheckOut, c.proposed_check_in AS proposedCheckIn,
               c.proposed_check_out AS proposedCheckOut, c.reason, c.status, c.reviewed_at AS reviewedAt
        FROM attendance_corrections c JOIN attendance_records r ON r.id = c.attendance_record_id
        JOIN employees e ON e.id = r.employee_id
        WHERE r.employee_id IN (${marks}) ORDER BY CASE c.status WHEN 'pending' THEN 0 ELSE 1 END, c.id DESC LIMIT 200
      `).all(...visible) };
    }
    if (method === "POST") {
      const employee = getEmployeeForUser(user);
      const attendanceId = Number(body.attendanceRecordId);
      if (!Number.isSafeInteger(attendanceId) || attendanceId < 1) fail(400, "Choose a valid attendance record.");
      const reason = requiredString(body.reason, "Reason", 500, 10).trim();
      const current = db.prepare("SELECT id, attendance_date, check_in, check_out FROM attendance_records WHERE id = ? AND employee_id = ?").get(attendanceId, employee.id);
      if (!current) fail(404, "Attendance record was not found in your account.");
      const proposedIn = body.checkIn ? requiredString(body.checkIn, "Proposed check-in", 40, 1) : null;
      const proposedOut = body.checkOut ? requiredString(body.checkOut, "Proposed check-out", 40, 1) : null;
      const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
      if (!proposedIn && !proposedOut) fail(400, "Provide at least one proposed time.");
      for (const value of [proposedIn, proposedOut]) if (value && (!iso.test(value) || !Number.isFinite(Date.parse(value)))) fail(400, "Use a valid date and time with a timezone.");
      const checkIn = proposedIn || current.check_in;
      const checkOut = proposedOut || current.check_out;
      if (Date.parse(checkIn) > Date.now() || (checkOut && Date.parse(checkOut) > Date.now())) fail(400, "Attendance corrections cannot be in the future.");
      if (checkOut && Date.parse(checkOut) <= Date.parse(checkIn)) fail(400, "Check-out must be after check-in.");
      const duplicate = db.prepare("SELECT id FROM attendance_corrections WHERE attendance_record_id = ? AND status = 'pending'").get(attendanceId);
      if (duplicate) fail(409, "A correction request for this record is already awaiting review.");
      const result = db.prepare(`INSERT INTO attendance_corrections(attendance_record_id, requested_by, reason, proposed_check_in, proposed_check_out) VALUES (?, ?, ?, ?, ?)`)
        .run(attendanceId, user.user_id, reason, proposedIn, proposedOut);
      audit(user.user_id, "attendance.correction_requested", "attendance_correction", result.lastInsertRowid);
      return { status: 201, body: { ok: true, id: Number(result.lastInsertRowid) } };
    }
  }
  const correctionAction = path.match(/^\/api\/attendance\/corrections\/(\d+)\/(approve|reject)$/);
  if (method === "POST" && correctionAction) {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr", "team_lead");
    const correctionId = requiredPositiveInteger(correctionAction[1], "Correction ID");
    const correction = db.prepare(`SELECT c.*, r.employee_id, r.check_in, r.check_out, r.break_minutes, r.attendance_date FROM attendance_corrections c JOIN attendance_records r ON r.id = c.attendance_record_id WHERE c.id = ? AND c.status = 'pending'`).get(correctionId);
    if (!correction) fail(404, "Pending correction request not found.");
    if (correction.requested_by === user.user_id) fail(403, "You cannot review your own correction request.");
    if (!canAccessEmployee(user, correction.employee_id)) fail(403, "This employee is outside your assigned team.");
    const decision = correctionAction[2] === "approve" ? "approved" : "rejected";
    const nextIn = correction.proposed_check_in || correction.check_in;
    const nextOut = correction.proposed_check_out || correction.check_out;
    if (decision === "approved" && nextOut && Date.parse(nextOut) <= Date.parse(nextIn)) fail(409, "The proposed check-out must be after check-in.");
    withTransaction(() => {
      const updated = db.prepare("UPDATE attendance_corrections SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'").run(decision, user.user_id, timestamp(), correction.id);
      if (updated.changes !== 1) fail(409, "This correction has already been reviewed.");
      if (decision === "approved") {
        const minutes = nextOut ? workedMinutes(nextIn, nextOut, correction.break_minutes ?? 0) : null;
        db.prepare("UPDATE attendance_records SET check_in = ?, check_out = ?, worked_minutes = ? WHERE id = ?").run(nextIn, nextOut, minutes, correction.attendance_record_id);
      }
      audit(user.user_id, `attendance.correction_${decision}`, "attendance_correction", correction.id);
    });
    return { status: 200, body: { ok: true, status: decision } };
  }
  */
  if (method === "GET" && path === "/api/attendance") {
    const user = requireUser(context);
    return { status: 200, body: attendanceRecordsFor(user, url.searchParams.get("month") || currentDateInZone().slice(0, 7), url.searchParams.get("scope")) };
  }
  if (method === "GET" && path === "/api/policy") {
    requireUser(context);
    const settings = settingsObject();
    const zone = settings.timezone || "Asia/Kolkata";
    const today = currentDateInZone(zone, undefined, context);
    const holidaysMap = getCompanyHolidaysMap();
    const attendanceDayPolicy = evaluateAttendanceDayPolicy(today, holidaysMap);
    return { status: 200, body: {
      timezone: settings.timezone,
      today,
      attendanceDayPolicy,
      expectedWorkingMinutes: ATTENDANCE_TARGET_MINUTES,
    } };
  }
  if (method === "POST" && path === "/api/attendance/check-in") {
    const user = requireUser(context);
    const employee = getEmployeeForUser(user);
    requireMobileAttendanceAccess(employee, context.req);
    const settings = settingsObject();
    const zone = settings.timezone || "Asia/Kolkata";
    const date = currentDateInZone(zone, undefined, context);

    const now = timestamp();
    return withTransaction(() => {
      const existingOpen = db.prepare("SELECT id FROM attendance_records WHERE employee_id = ? AND check_out IS NULL LIMIT 1").get(employee.id);
      if (existingOpen) fail(409, "You are already checked in to an active session. Complete or correct it before checking in again.");
      try {
        db.prepare("INSERT INTO attendance_records(employee_id, attendance_date, check_in, status) VALUES (?, ?, ?, 'active')").run(employee.id, date, now);
      } catch (error) {
        if (error.code === "ERR_SQLITE_ERROR") fail(409, "You have already checked in for today.");
        throw error;
      }
      db.prepare("UPDATE attendance_exceptions SET status = 'resolved', resolved_at = ? WHERE employee_id = ? AND attendance_date = ? AND status != 'resolved'").run(now, employee.id, date);
      const dueAt = new Date(Date.parse(now) + 48 * 60 * 60 * 1000).toISOString();
      const agreementsStarting = db.prepare(`
        SELECT id FROM employee_agreements
        WHERE employee_id = ? AND status = 'sent'
      `).all(employee.id);
      db.prepare(`
        UPDATE employee_agreements
        SET status = 'pending', deadline_started_at = ?, due_at = ?
        WHERE employee_id = ? AND status = 'sent'
      `).run(now, dueAt, employee.id);
      for (const agreement of agreementsStarting) {
        const priorAgreementNotifications = db.prepare(`
          SELECT id, metadata_json AS metadataJson
          FROM notifications
          WHERE user_id = ? AND category = 'agreement'
        `).all(user.user_id);
        for (const notification of priorAgreementNotifications) {
          let metadata = null;
          try { metadata = JSON.parse(notification.metadataJson || "null"); } catch {}
          if (Number(metadata?.agreementId) === Number(agreement.id)) {
            db.prepare("DELETE FROM notifications WHERE id = ? AND user_id = ?")
              .run(notification.id, user.user_id);
          }
        }
        notifyUser(
          user.user_id,
          "agreement",
          "Company agreement policy ready",
          "Your 48-hour completion window has started. Please review and complete your company agreement.",
          null,
          { kind: "company_agreement", agreementId: agreement.id },
        );
      }
      audit(user.user_id, "attendance.check_in", "attendance_record", `${employee.id}:${date}`);
      publishRealtimeUpdate(["dashboard", "attendance"]);
      return { status: 201, body: { checkIn: now, date, status: "active" } };
    });
  }
  if (method === "POST" && path === "/api/attendance/break/start") {
    const user = requireUser(context);
    const employee = getEmployeeForUser(user);
    const settings = settingsObject();
    const zone = settings.timezone || "Asia/Kolkata";
    const date = currentDateInZone(zone, undefined, context);
    return withTransaction(() => {
      let record = db.prepare("SELECT * FROM attendance_records WHERE employee_id = ? AND attendance_date = ?").get(employee.id, date);
      if (!record || record.check_out) {
        const openRecord = db.prepare("SELECT * FROM attendance_records WHERE employee_id = ? AND check_out IS NULL ORDER BY attendance_date DESC, check_in DESC LIMIT 1").get(employee.id);
        if (openRecord) {
          record = openRecord;
        }
      }
      if (!record) fail(409, "Check in before starting a break.");
      if (record.check_out) fail(409, "Attendance session is already completed.");

      const openBreak = db.prepare("SELECT * FROM attendance_breaks WHERE attendance_record_id = ? AND break_end IS NULL").get(record.id);
      if (openBreak || record.status === "on_break") {
        fail(409, "You are already on a break.");
      }

      const now = timestamp();
      db.prepare("INSERT INTO attendance_breaks(attendance_record_id, break_start) VALUES (?, ?)").run(record.id, now);
      db.prepare("UPDATE attendance_records SET status = 'on_break' WHERE id = ?").run(record.id);
      audit(user.user_id, "attendance.break_start", "attendance_record", record.id);
      publishRealtimeUpdate(["dashboard", "attendance"]);
      return { status: 200, body: { breakStart: now, status: "on_break" } };
    });
  }
  if (method === "POST" && path === "/api/attendance/break/resume") {
    const user = requireUser(context);
    const employee = getEmployeeForUser(user);
    const settings = settingsObject();
    const zone = settings.timezone || "Asia/Kolkata";
    const date = currentDateInZone(zone, undefined, context);
    return withTransaction(() => {
      let record = db.prepare("SELECT * FROM attendance_records WHERE employee_id = ? AND attendance_date = ?").get(employee.id, date);
      if (!record || record.check_out) {
        const openRecord = db.prepare("SELECT * FROM attendance_records WHERE employee_id = ? AND check_out IS NULL ORDER BY attendance_date DESC, check_in DESC LIMIT 1").get(employee.id);
        if (openRecord) {
          record = openRecord;
        }
      }
      if (!record) fail(409, "Check in before resuming work.");
      if (record.check_out) fail(409, "Attendance session is already completed.");

      const openBreak = db.prepare("SELECT * FROM attendance_breaks WHERE attendance_record_id = ? AND break_end IS NULL ORDER BY break_start DESC LIMIT 1").get(record.id);
      if (!openBreak) {
        fail(409, "No active break found to resume.");
      }

      const now = timestamp();
      db.prepare("UPDATE attendance_breaks SET break_end = ? WHERE id = ?").run(now, openBreak.id);

      const breakSumRow = db.prepare(`
        SELECT SUM(MAX(0, CAST((julianday(break_end) - julianday(break_start)) * 1440 AS INTEGER))) AS total
        FROM attendance_breaks WHERE attendance_record_id = ? AND break_end IS NOT NULL
      `).get(record.id);
      const totalBreakMinutes = breakSumRow?.total || 0;

      db.prepare("UPDATE attendance_records SET status = 'active', break_minutes = ? WHERE id = ?").run(totalBreakMinutes, record.id);
      audit(user.user_id, "attendance.break_resume", "attendance_record", record.id);
      publishRealtimeUpdate(["dashboard", "attendance"]);
      return { status: 200, body: { breakEnd: now, breakMinutes: totalBreakMinutes, status: "active" } };
    });
  }
  if (method === "POST" && path === "/api/attendance/check-out") {
    const user = requireUser(context);
    const employee = getEmployeeForUser(user);
    requireMobileAttendanceAccess(employee, context.req);
    const settings = settingsObject();
    const zone = settings.timezone || "Asia/Kolkata";
    const date = currentDateInZone(zone, undefined, context);
    let record = db.prepare("SELECT * FROM attendance_records WHERE employee_id = ? AND attendance_date = ?").get(employee.id, date);
    if (!record || record.check_out) {
      const openRecord = db.prepare("SELECT * FROM attendance_records WHERE employee_id = ? AND check_out IS NULL ORDER BY attendance_date DESC, check_in DESC LIMIT 1").get(employee.id);
      if (openRecord) {
        record = openRecord;
      }
    }
    if (!record) fail(409, "Check in before checking out.");
    if (record.check_out) fail(409, "You have already checked out for today.");

    const validReasons = ["workday_complete", "leaving_early", "other"];
    if (typeof body.reason !== "string" || !validReasons.includes(body.reason)) {
      fail(400, "Select a valid check-out reason.");
    }
    const reason = body.reason;

    let workSummary = null;
    let projectReference = null;
    let blockers = null;
    let note = null;
    let workCompletionLevel = null;
    let assignedTaskId = null;

    if (body.workCompletionLevel !== undefined && body.workCompletionLevel !== null && body.workCompletionLevel !== "") {
      const parsedCompletion = Number(body.workCompletionLevel);
      if (!Number.isInteger(parsedCompletion) || parsedCompletion < 0 || parsedCompletion > 100) {
        fail(400, "Work completion level must be a whole percentage between 0 and 100.");
      }
      workCompletionLevel = parsedCompletion;
    }

    if (body.assignedTaskId !== undefined && body.assignedTaskId !== null && body.assignedTaskId !== "") {
      const parsedTaskId = requiredPositiveInteger(body.assignedTaskId, "Assigned task");
      const taskRow = db.prepare("SELECT id, assigned_to AS assigneeId FROM team_tasks WHERE id = ?").get(parsedTaskId);
      if (!taskRow || taskRow.assigneeId !== employee.id) {
        fail(404, "Selected assigned task was not found for your account.");
      }
      assignedTaskId = taskRow.id;
    }

    if (reason === "workday_complete") {
      workSummary = requiredString(body.workSummary, "Daily work summary", 2000, 20);
      if (typeof body.projectReference === "string" && body.projectReference.trim()) {
        projectReference = body.projectReference.trim().slice(0, 255);
      }
      if (typeof body.blockers === "string" && body.blockers.trim()) {
        blockers = body.blockers.trim().slice(0, 1000);
      }
      note = workSummary;
    } else if (reason === "leaving_early") {
      note = requiredString(body.note, "Early departure reason", 500, 3);
    } else if (reason === "other") {
      note = requiredString(body.note, "Explanation note", 500, 3);
    }

    const now = timestamp();
    let minutes = 0;
    let totalBreakMinutes = 0;

    withTransaction(() => {
      // Auto-close any unfinalized break interval
      db.prepare("UPDATE attendance_breaks SET break_end = ? WHERE attendance_record_id = ? AND break_end IS NULL").run(now, record.id);

      const breakSumRow = db.prepare(`
        SELECT SUM(MAX(0, CAST((julianday(break_end) - julianday(break_start)) * 1440 AS INTEGER))) AS total
        FROM attendance_breaks WHERE attendance_record_id = ? AND break_end IS NOT NULL
      `).get(record.id);
      totalBreakMinutes = breakSumRow?.total || 0;

      minutes = workedMinutes(record.check_in, now, totalBreakMinutes);
      const checkoutResult = db.prepare(`
        UPDATE attendance_records
        SET check_out = ?, worked_minutes = ?, break_minutes = ?, checkout_reason = ?, checkout_note = ?, work_completion_level = ?, status = 'completed'
        WHERE id = ? AND check_out IS NULL
      `).run(now, minutes, totalBreakMinutes, reason, note, workCompletionLevel, record.id);
      if (checkoutResult.changes !== 1) fail(409, "Attendance session is already completed.");

      if (reason === "workday_complete" && workSummary) {
        db.prepare(`
          INSERT INTO daily_work_reports (employee_id, attendance_record_id, work_date, work_summary, project_reference, blockers, work_completion_level, assigned_task_id, submitted_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(attendance_record_id) DO UPDATE SET
            work_summary = excluded.work_summary,
            project_reference = excluded.project_reference,
            blockers = excluded.blockers,
            work_completion_level = excluded.work_completion_level,
            assigned_task_id = excluded.assigned_task_id,
            updated_at = excluded.submitted_at
        `).run(employee.id, record.id, record.attendance_date, workSummary, projectReference, blockers, workCompletionLevel, assignedTaskId, now);
      }

      if (assignedTaskId && workCompletionLevel !== null) {
        const linkedTask = db.prepare("SELECT id, status, team_id AS teamId, project_id AS projectId, title, created_by AS createdBy FROM team_tasks WHERE id = ?").get(assignedTaskId);
        if (linkedTask) {
          if (workCompletionLevel === 100 && linkedTask.status !== "completed") {
            db.prepare(`
              UPDATE team_tasks
              SET status = 'completed', updated_at = ?, completed_at = ?, employee_submitted_at = ?,
                  tl_reaction = NULL, tl_points = NULL, tl_review_note = NULL,
                  tl_reviewed_by = NULL, tl_reviewed_at = NULL,
                  admin_points = NULL, admin_reaction = NULL, admin_review_note = NULL,
                  admin_reviewed_by = NULL, admin_reviewed_at = NULL,
                  verified_score = NULL, verified_by = NULL, verified_at = NULL
              WHERE id = ?
            `).run(now, now, now, linkedTask.id);
            if (linkedTask.createdBy && linkedTask.createdBy !== user.user_id) {
              notifyUser(linkedTask.createdBy, "task", "Employee work submitted", `Work for "${linkedTask.title}" was submitted and is waiting for review.`);
            }
            if (linkedTask.teamId) {
              const teamLeadUsers = db.prepare(`
                SELECT DISTINCT account.id
                FROM team_assignments assignment
                JOIN employees lead ON lead.id = assignment.employee_id
                JOIN users account ON account.id = lead.user_id AND account.active = 1
                WHERE assignment.team_id = ? AND assignment.assignment_role = 'lead'
                  AND assignment.start_date <= ? AND assignment.end_date >= ?
                UNION
                SELECT account.id
                FROM team_lead_coverage coverage
                JOIN employees lead ON lead.id = coverage.employee_id
                JOIN users account ON account.id = lead.user_id AND account.active = 1
                WHERE coverage.team_id = ? AND coverage.coverage_date = ?
              `).all(linkedTask.teamId, record.attendance_date, record.attendance_date, linkedTask.teamId, record.attendance_date);
              for (const lead of teamLeadUsers) {
                if (lead.id !== user.user_id && lead.id !== linkedTask.createdBy) {
                  notifyUser(lead.id, "task", "Employee work submitted", `${employee.full_name} submitted work for "${linkedTask.title}". Review it in Team Work.`);
                }
              }
            }
          } else if (workCompletionLevel > 0 && linkedTask.status === "assigned") {
            db.prepare("UPDATE team_tasks SET status = 'in_progress', updated_at = ? WHERE id = ?").run(now, linkedTask.id);
          }
          if (linkedTask.projectId) syncProjectStatus(linkedTask.projectId);
        }
      }
    });

    audit(user.user_id, "attendance.check_out", "attendance_record", `${record.id}:${reason}`);
    publishRealtimeUpdate(["dashboard", "attendance", "tasks", "projects"]);
    return {
      status: 200,
      body: {
        checkOut: now,
        workedMinutes: minutes,
        breakMinutes: totalBreakMinutes,
        checkoutReason: reason,
        workSummary,
        workCompletionLevel,
        assignedTaskId,
        status: "completed",
      },
    };
  }
  if (method === "POST" && path === "/api/attendance/auto-report") {
    const user = requireUser(context);
    const employee = getEmployeeForUser(user);
    const attendanceId = Number(body.attendanceRecordId);
    if (!Number.isSafeInteger(attendanceId) || attendanceId <= 0) fail(400, "Select a valid attendance record.");
    const summary = requiredString(body.workSummary, "Daily work summary", 2000, 20);
    const projectReference = typeof body.projectReference === "string" ? body.projectReference.trim().slice(0, 255) || null : null;
    const blockers = typeof body.blockers === "string" ? body.blockers.trim().slice(0, 1000) || null : null;
    const record = db.prepare(`
      SELECT r.id, r.employee_id, r.attendance_date, r.checkout_reason,
             a.auto_closed_at, a.report_submitted_at
      FROM attendance_records r
      JOIN attendance_automation a ON a.attendance_record_id = r.id
      WHERE r.id = ? AND r.employee_id = ?
    `).get(attendanceId, employee.id);
    if (!record || record.checkout_reason !== "automatic_timeout" || !record.auto_closed_at) {
      fail(404, "An automatic check-out report was not found for your account.");
    }
    if (record.report_submitted_at) fail(409, "This daily work report has already been submitted.");
    const submittedAt = timestamp();
    withTransaction(() => {
      const updated = db.prepare(`
        UPDATE attendance_automation SET report_submitted_at = ?
        WHERE attendance_record_id = ? AND report_submitted_at IS NULL
      `).run(submittedAt, record.id);
      if (updated.changes !== 1) fail(409, "This daily work report has already been submitted.");
      db.prepare(`
        INSERT INTO daily_work_reports(employee_id, attendance_record_id, work_date,
          work_summary, project_reference, blockers, submitted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(employee.id, record.id, record.attendance_date, summary, projectReference, blockers, submittedAt);
      audit(user.user_id, "attendance.auto_work_report_submitted", "attendance_record", record.id);
    });
    return { status: 201, body: { ok: true, attendanceRecordId: record.id, submittedAt } };
  }
  if (method === "GET" && path === "/api/attendance/auto-reports") {
    const user = requireUser(context);
    const today = currentDateInZone(settingsObject().timezone || "Asia/Kolkata", undefined, context);
    const visibleIds = user.role === "ceo" || user.role === "hr" ? null : listVisibleEmployees(user).map((employee) => employee.id);
    if (visibleIds && !visibleIds.length) return { status: 200, body: [] };
    const placeholders = visibleIds ? visibleIds.map(() => "?").join(",") : "";
    const scope = visibleIds ? `AND r.employee_id IN (${placeholders})` : "";
    const rows = db.prepare(`
      SELECT r.id AS attendanceRecordId, r.attendance_date AS workDate,
             e.id AS employeeRowId,
             e.full_name AS employeeName, e.employee_id AS employeeCode, e.photo_url AS photoUrl,
             r.check_in AS checkIn, r.check_out AS checkOut,
             r.worked_minutes AS activeWorkMinutes, r.break_minutes AS breakMinutes,
             a.report_due_at AS dueAt, a.report_submitted_at AS submittedAt,
             CASE WHEN a.report_submitted_at IS NOT NULL THEN 'submitted'
                  WHEN a.report_due_at < ? THEN 'overdue' ELSE 'pending' END AS status
      FROM attendance_automation a
      JOIN attendance_records r ON r.id = a.attendance_record_id
      JOIN employees e ON e.id = r.employee_id
      JOIN users u ON u.id = e.user_id
      WHERE a.auto_closed_at IS NOT NULL AND u.restricted_at IS NULL AND e.archived_at IS NULL
        AND r.attendance_date = ? ${scope}
      ORDER BY r.attendance_date DESC LIMIT 100
    `).all(timestamp(), today, ...(visibleIds ?? []));
    return { status: 200, body: rows };
  }
  const workReportUpdateMatch = path.match(/^\/api\/daily-work-reports\/(\d+)$/);
  if (method === "POST" && workReportUpdateMatch) {
    const user = requireUser(context);
    requireRole(user, "employee");
    const employee = getEmployeeForUser(user);
    const reportId = requiredPositiveInteger(workReportUpdateMatch[1], "Report ID");
    const existing = db.prepare(`
      SELECT id FROM daily_work_reports
      WHERE id = ? AND employee_id = ?
    `).get(reportId, employee.id);
    if (!existing) fail(404, "Daily work report not found.");
    const workSummary = requiredString(body.workSummary, "Daily work summary", 2000, 20);
    const projectReference = typeof body.projectReference === "string"
      ? body.projectReference.trim().slice(0, 255) || null
      : null;
    const blockers = typeof body.blockers === "string"
      ? body.blockers.trim().slice(0, 1000) || null
      : null;
    const updatedAt = timestamp();
    withTransaction(() => {
      const update = db.prepare(`
        UPDATE daily_work_reports
        SET work_summary = ?, project_reference = ?, blockers = ?, updated_at = ?
        WHERE id = ? AND employee_id = ?
      `).run(workSummary, projectReference, blockers, updatedAt, reportId, employee.id);
      if (update.changes !== 1) fail(404, "Daily work report not found.");
      audit(user.user_id, "attendance.daily_work_report_updated", "daily_work_report", reportId);
    });
    const report = db.prepare(`
      SELECT r.id, r.employee_id AS employeeId, r.attendance_record_id AS attendanceRecordId,
             r.work_date AS workDate, r.work_summary AS workSummary,
             r.project_reference AS projectReference, r.blockers,
             r.work_completion_level AS workCompletionLevel, r.assigned_task_id AS assignedTaskId, t.title AS assignedTaskTitle,
             r.submitted_at AS submittedAt, r.updated_at AS updatedAt,
             e.full_name AS employeeName, e.employee_id AS companyEmployeeId, e.photo_url AS photoUrl,
             d.name AS department, a.worked_minutes AS workedMinutes,
             a.checkout_reason AS checkoutReason
      FROM daily_work_reports r
      JOIN employees e ON e.id = r.employee_id
      LEFT JOIN departments d ON d.id = e.department_id
      LEFT JOIN attendance_records a ON a.id = r.attendance_record_id
      LEFT JOIN team_tasks t ON t.id = r.assigned_task_id
      WHERE r.id = ? AND r.employee_id = ?
    `).get(reportId, employee.id);
    return { status: 200, body: report };
  }
  if (method === "GET" && (path === "/api/daily-work-reports" || path === "/api/attendance/reports")) {
    const user = requireUser(context);
    const fromParam = url.searchParams.get("from");
    const toParam = url.searchParams.get("to");
    const fromDate = fromParam ? validDate(fromParam, "Start date") : null;
    const toDate = toParam ? validDate(toParam, "End date") : null;
    if (fromDate && toDate && fromDate > toDate) fail(400, "Start date must be on or before end date.");

    if (user.role === "employee") {
      const employee = getEmployeeForUser(user);
      let sql = `
        SELECT r.id, r.employee_id AS employeeId, r.attendance_record_id AS attendanceRecordId,
               r.work_date AS workDate, r.work_summary AS workSummary,
               r.project_reference AS projectReference, r.blockers,
               r.work_completion_level AS workCompletionLevel, r.assigned_task_id AS assignedTaskId, t.title AS assignedTaskTitle,
               r.submitted_at AS submittedAt, r.updated_at AS updatedAt,
               e.full_name AS employeeName, e.employee_id AS companyEmployeeId, e.photo_url AS photoUrl,
               d.name AS department, a.worked_minutes AS workedMinutes,
               a.checkout_reason AS checkoutReason
        FROM daily_work_reports r
        JOIN employees e ON e.id = r.employee_id
        LEFT JOIN departments d ON d.id = e.department_id
        LEFT JOIN attendance_records a ON a.id = r.attendance_record_id
        LEFT JOIN team_tasks t ON t.id = r.assigned_task_id
        WHERE r.employee_id = ?
      `;
      const params = [employee.id];
      if (fromDate) {
        sql += " AND r.work_date >= ?";
        params.push(fromDate);
      }
      if (toDate) {
        sql += " AND r.work_date <= ?";
        params.push(toDate);
      }
      sql += " ORDER BY r.work_date DESC, r.submitted_at DESC";
      const reports = db.prepare(sql).all(...params);
      return { status: 200, body: reports };
    }

    if (user.role === "ceo" || user.role === "hr") {
      let sql = `
        SELECT r.id, r.employee_id AS employeeId, r.attendance_record_id AS attendanceRecordId,
               r.work_date AS workDate, r.work_summary AS workSummary,
               r.project_reference AS projectReference, r.blockers,
               r.work_completion_level AS workCompletionLevel, r.assigned_task_id AS assignedTaskId, t.title AS assignedTaskTitle,
               r.submitted_at AS submittedAt, r.updated_at AS updatedAt,
               e.full_name AS employeeName, e.employee_id AS companyEmployeeId, e.photo_url AS photoUrl,
               d.name AS department, a.worked_minutes AS workedMinutes,
               a.checkout_reason AS checkoutReason
        FROM daily_work_reports r
        JOIN employees e ON e.id = r.employee_id
        JOIN users u ON u.id = e.user_id
        LEFT JOIN departments d ON d.id = e.department_id
        LEFT JOIN attendance_records a ON a.id = r.attendance_record_id
        LEFT JOIN team_tasks t ON t.id = r.assigned_task_id
        WHERE u.restricted_at IS NULL AND e.archived_at IS NULL
      `;
      const params = [];
      if (fromDate) {
        sql += " AND r.work_date >= ?";
        params.push(fromDate);
      }
      if (toDate) {
        sql += " AND r.work_date <= ?";
        params.push(toDate);
      }
      const dateParam = url.searchParams.get("date");
      if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        sql += " AND r.work_date = ?";
        params.push(dateParam);
      }
      const monthParam = url.searchParams.get("month");
      if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
        sql += " AND r.work_date LIKE ?";
        params.push(`${monthParam}%`);
      }
      const empParam = url.searchParams.get("employeeId");
      if (empParam) {
        sql += " AND (e.employee_id = ? OR e.full_name LIKE ? OR r.work_summary LIKE ? OR COALESCE(r.project_reference, '') LIKE ? OR COALESCE(r.blockers, '') LIKE ?)";
        const pattern = `%${empParam}%`;
        params.push(empParam, pattern, pattern, pattern, pattern);
      }
      const deptParam = url.searchParams.get("department");
      if (deptParam) {
        sql += " AND d.name = ?";
        params.push(deptParam);
      }
      sql += " ORDER BY r.work_date DESC, r.submitted_at DESC LIMIT 100";
      const reports = db.prepare(sql).all(...params);
      return { status: 200, body: reports };
    }

    if (user.role === "team_lead") {
      const visible = listVisibleEmployees(user);
      const employeeIds = visible.map((emp) => emp.id);
      if (!employeeIds.length) return { status: 200, body: [] };
      const placeholders = employeeIds.map(() => "?").join(",");
      let sql = `
        SELECT r.id, r.employee_id AS employeeId, r.attendance_record_id AS attendanceRecordId,
               r.work_date AS workDate, r.work_summary AS workSummary,
               r.project_reference AS projectReference, r.blockers,
               r.work_completion_level AS workCompletionLevel, r.assigned_task_id AS assignedTaskId, t.title AS assignedTaskTitle,
               r.submitted_at AS submittedAt, r.updated_at AS updatedAt,
               e.full_name AS employeeName, e.employee_id AS companyEmployeeId, e.photo_url AS photoUrl,
               d.name AS department, a.worked_minutes AS workedMinutes,
               a.checkout_reason AS checkoutReason
        FROM daily_work_reports r
        JOIN employees e ON e.id = r.employee_id
        LEFT JOIN departments d ON d.id = e.department_id
        LEFT JOIN attendance_records a ON a.id = r.attendance_record_id
        LEFT JOIN team_tasks t ON t.id = r.assigned_task_id
        WHERE r.employee_id IN (${placeholders})
      `;
      const params = [...employeeIds];
      if (fromDate) {
        sql += " AND r.work_date >= ?";
        params.push(fromDate);
      }
      if (toDate) {
        sql += " AND r.work_date <= ?";
        params.push(toDate);
      }
      const dateParam = url.searchParams.get("date");
      if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
        sql += " AND r.work_date = ?";
        params.push(dateParam);
      }
      sql += " ORDER BY r.work_date DESC, r.submitted_at DESC LIMIT 100";
      const reports = db.prepare(sql).all(...params);
      return { status: 200, body: reports };
    }

    fail(403, "You are not authorized to view daily work reports.");
  }
  const selfServiceResponse = employeeSelfService({
    method, path, body, context, db, requireUser, getEmployeeForUser, fail,
    validDate, countWorkingDays, withTransaction, audit, notifyUser, queueEmail,
    currentDateInZone, timestamp, searchParams: url.searchParams,
  });
  if (selfServiceResponse) {
    if (method === "POST" && selfServiceResponse.status >= 200 && selfServiceResponse.status < 300) {
      publishRealtimeUpdate(["dashboard", "leave"]);
    }
    return selfServiceResponse;
  }

  if (method === "POST" && path === "/api/leave") {
    requireUser(context);
    fail(410, "This leave form has been replaced. Submit a reason-based personal leave request.");
  }
  if (method === "GET" && path === "/api/leave/balance") {
    const user = requireUser(context);
    const employee = getEmployeeForUser(user);
    const year = currentDateInZone().slice(0, 4);
    const configured = process.env.ANNUAL_PAID_LEAVE_DAYS || getSetting("annual_paid_leave_days");
    const entitled = /^\d{1,3}$/.test(configured) ? Number(configured) : null;
    if (entitled === null || entitled > 365) {
      fail(503, "Paid leave balances are unavailable until the company approves and configures its annual paid-leave entitlement.");
    }
    const approvedRow = db.prepare(`
      SELECT COALESCE(SUM(CASE
        WHEN lr.pay_treatment = 'half_pay' THEN lr.working_days_count * 0.5
        WHEN lr.pay_treatment = 'unpaid' THEN 0
        ELSE lr.working_days_count
      END), 0) AS used
      FROM leave_requests lr
      JOIN leave_types lt ON lt.id = lr.leave_type_id
      WHERE lr.employee_id = ? AND lr.status = 'approved' AND lt.paid = 1
        AND strftime('%Y', lr.start_date) = ?
    `).get(employee.id, year);
    const used = approvedRow?.used ?? 0;
    return { status: 200, body: { entitled, used, remaining: Math.max(0, entitled - used), year: Number(year) } };
  }
  if (method === "GET" && path === "/api/leave") {
    const user = requireUser(context);
    if (user.role === "ceo" || user.role === "hr") {
      return { status: 200, body: db.prepare(`
        SELECT lr.id, lr.employee_id AS employeeRowId, e.full_name AS name, e.employee_id AS employeeId,
               e.photo_url AS photoUrl, e.position, d.name AS department,
               lt.name AS leaveType, lr.start_date AS startDate, lr.end_date AS endDate, lr.reason, lr.status,
               lr.working_days_count AS workingDays, lr.pay_treatment AS payTreatment,
               lr.requires_ceo_approval AS requiresCeoApproval, lr.excess_days AS excessDays,
               lr.ceo_decision_notes AS ceoDecisionNotes, lr.policy_mode AS policyMode, lr.reason_category AS reasonCategory, lr.exemption_day AS exemptionDay, lr.created_at AS createdAt
        FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id
        JOIN users u ON u.id = e.user_id
        LEFT JOIN departments d ON d.id = e.department_id
        JOIN leave_types lt ON lt.id = lr.leave_type_id
        WHERE u.restricted_at IS NULL AND e.archived_at IS NULL
        ORDER BY lr.id DESC
      `).all() };
    }
    if (user.role === "team_lead") {
      const visible = listVisibleEmployees(user).map((employee) => employee.id);
      if (!visible.length) return { status: 200, body: [] };
      const placeholders = visible.map(() => "?").join(",");
      return { status: 200, body: db.prepare(`
        SELECT lr.id, lr.employee_id AS employeeRowId, e.full_name AS name, e.employee_id AS employeeId,
               e.photo_url AS photoUrl, e.position, d.name AS department,
               lt.name AS leaveType, lr.start_date AS startDate, lr.end_date AS endDate, lr.reason, lr.status,
               lr.working_days_count AS workingDays, lr.pay_treatment AS payTreatment,
               lr.requires_ceo_approval AS requiresCeoApproval, lr.excess_days AS excessDays,
               lr.ceo_decision_notes AS ceoDecisionNotes, lr.policy_mode AS policyMode, lr.reason_category AS reasonCategory, lr.exemption_day AS exemptionDay, lr.created_at AS createdAt
        FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id
        LEFT JOIN departments d ON d.id = e.department_id
        JOIN leave_types lt ON lt.id = lr.leave_type_id
        WHERE e.id IN (${placeholders}) ORDER BY lr.id DESC
      `).all(...visible) };
    }
    const employee = getEmployeeForUser(user);
    return { status: 200, body: db.prepare(`
      SELECT lr.id, lt.name AS leaveType, lr.start_date AS startDate, lr.end_date AS endDate, lr.reason, lr.status,
             lr.working_days_count AS workingDays, lr.pay_treatment AS payTreatment,
             lr.requires_ceo_approval AS requiresCeoApproval, lr.excess_days AS excessDays,
             lr.ceo_decision_notes AS ceoDecisionNotes, lr.policy_mode AS policyMode, lr.reason_category AS reasonCategory, lr.exemption_day AS exemptionDay, lr.created_at AS createdAt
      FROM leave_requests lr JOIN leave_types lt ON lt.id = lr.leave_type_id WHERE lr.employee_id = ? ORDER BY lr.id DESC
    `).all(employee.id) };
  }
  const leaveRevoke = path.match(/^\/api\/leave\/(\d+)\/revoke$/);
  if (method === "POST" && leaveRevoke) {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr");
    const requestId = requiredPositiveInteger(leaveRevoke[1], "Leave request ID");
    const request = db.prepare("SELECT * FROM leave_requests WHERE id = ? AND status = 'approved'").get(requestId);
    if (!request) fail(404, "Approved leave request not found.");
    const reason = body.reason
      ? requiredString(body.reason, "Revocation reason", 500, 3)
      : null;
    const employeeUser = db.prepare(`
      SELECT u.id, u.email FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id = ?
    `).get(request.employee_id);
    if (!employeeUser) fail(404, "Employee account for this leave request was not found.");
    withTransaction(() => {
      const updated = db.prepare(`
        UPDATE leave_requests
        SET status = 'cancelled', reviewed_by = ?, reviewed_at = ?
        WHERE id = ? AND status = 'approved'
      `).run(user.user_id, timestamp(), request.id);
      if (updated.changes !== 1) fail(409, "This approved leave was already changed.");
      const dateLabel = request.start_date === request.end_date
        ? request.start_date
        : `${request.start_date} to ${request.end_date}`;
      const reasonSuffix = reason ? ` Reason: ${reason}` : "";
      notifyUser(
        employeeUser.id,
        "leave",
        "Approved leave revoked",
        `Management revoked your approved leave for ${dateLabel}.${reasonSuffix}`,
        user.employee_row_id ?? null,
        {
          leaveRequestId: request.id,
          decision: "revoked",
          startDate: request.start_date,
          endDate: request.end_date,
        },
      );
      queueEmail(
        employeeUser.email,
        "Approved leave revoked",
        `Management revoked your approved leave for ${dateLabel}.${reasonSuffix} Sign in to the people portal to view your leave calendar.`,
      );
      audit(user.user_id, "leave.revoked", "leave_request", request.id);
    });
    return { status: 200, body: { ok: true, status: "cancelled" } };
  }
  const leaveAction = path.match(/^\/api\/leave\/(\d+)\/(approve|reject)$/);
  if (method === "POST" && leaveAction) {
    const user = requireUser(context);
    requireRole(user, "ceo", "team_lead");
    const requestId = requiredPositiveInteger(leaveAction[1], "Leave request ID");
    const request = db.prepare("SELECT * FROM leave_requests WHERE id = ? AND status = 'pending'").get(requestId);
    if (!request) fail(404, "Pending leave request not found.");
    if (user.employee_row_id === request.employee_id) fail(403, "You cannot approve your own leave request.");
    if (!canAccessEmployee(user, request.employee_id)) fail(403, "This employee is outside your assigned team.");
    const leaveType = db.prepare("SELECT paid FROM leave_types WHERE id = ?").get(request.leave_type_id);
    if (!leaveType) fail(409, "The leave type for this request is no longer available.");
    if (request.policy_mode === "personal" && user.role !== "ceo") fail(403, "Only HR can review personal leave requests.");
    if (request.requires_ceo_approval && user.role !== "ceo") {
      fail(403, "This request exceeds the configured annual paid-leave entitlement and requires HR authorization.");
    }
    const decision = leaveAction[2] === "approve" ? "approved" : "rejected";
    const reason = decision === "rejected" && body.reason
      ? requiredString(body.reason, "Rejection reason", 500, 3)
      : null;
    // Personal leave approval is not a payroll decision. Keep pay treatment unset.
    let finalPayTreatment = request.policy_mode === "personal"
      ? null
      : leaveType.paid ? (request.pay_treatment || "full_paid") : "unpaid";
    if (decision === "approved" && leaveType.paid) {
      const configured = process.env.ANNUAL_PAID_LEAVE_DAYS || getSetting("annual_paid_leave_days");
      if (!/^\d{1,3}$/.test(configured) || Number(configured) > 365) {
        fail(503, "Paid leave approval is unavailable until the company configures its annual paid-leave entitlement.");
      }
      if (user.role === "ceo" && body.payTreatment && ["full_paid", "half_pay", "unpaid"].includes(body.payTreatment)) {
        finalPayTreatment = body.payTreatment;
      }
    }
    const ceoNotes = body.notes ? String(body.notes).slice(0, 500) : null;
    const employeeUser = db.prepare("SELECT u.id, u.email FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id = ?").get(request.employee_id);
    withTransaction(() => {
      if (decision === "approved") {
        const attendanceConflict = db.prepare(`
          SELECT attendance_date FROM attendance_records
          WHERE employee_id = ? AND attendance_date BETWEEN ? AND ?
          LIMIT 1
        `).get(request.employee_id, request.start_date, request.end_date);
        if (attendanceConflict) {
          fail(409, `Leave cannot be approved because attendance is already recorded on ${attendanceConflict.attendance_date}.`);
        }
      }
      if (decision === "approved" && request.exemption_day) {
        const alreadyUsed = db.prepare(`SELECT 1 FROM leave_requests
          WHERE employee_id = ? AND id != ? AND exemption_day = 1 AND status = 'approved'
            AND substr(start_date, 1, 4) = ? LIMIT 1`
        ).get(request.employee_id, request.id, request.start_date.slice(0, 4));
        if (alreadyUsed) fail(409, "The annual one-day personal leave allowance has already been approved for this year.");
      }
      const leaveUpdate = db.prepare(`
        UPDATE leave_requests
        SET status = ?, pay_treatment = ?, ceo_decision_notes = ?, reviewed_by = ?, reviewed_at = ?
        WHERE id = ? AND status = 'pending'
      `).run(decision, finalPayTreatment, ceoNotes, user.user_id, timestamp(), request.id);
      if (leaveUpdate.changes !== 1) fail(409, "This leave request has already been reviewed.");
      db.prepare("INSERT INTO leave_approvals(leave_request_id, reviewer_user_id, decision, reason) VALUES (?, ?, ?, ?)")
        .run(request.id, user.user_id, decision, reason || ceoNotes);
      // Remove reviewer notification(s) for this specific employee leave request once reacted to.
      db.prepare(`
        DELETE FROM notifications
        WHERE category = 'leave'
          AND user_id != ?
          AND json_extract(metadata_json, '$.leaveRequestId') = ?
      `).run(employeeUser.id, request.id);
      const remainingPendingForEmployee = db.prepare(
        "SELECT COUNT(*) AS count FROM leave_requests WHERE employee_id = ? AND status = 'pending'",
      ).get(request.employee_id)?.count ?? 0;
      if (remainingPendingForEmployee === 0) {
        db.prepare(`
          DELETE FROM notifications
          WHERE category = 'leave'
            AND user_id != ?
            AND metadata_json IS NULL
            AND actor_employee_id = ?
        `).run(employeeUser.id, request.employee_id);
      }
      const treatmentLabel = request.policy_mode === "personal"
        ? ""
        : finalPayTreatment === "half_pay"
          ? " (Approved at 50% Half Pay)"
          : finalPayTreatment === "full_paid"
            ? " (Approved as 100% Paid Leave)"
            : " (Approved as Unpaid Leave)";
      notifyUser(
        employeeUser.id,
        "leave",
        `Leave request ${decision}`,
        decision === "approved"
          ? `Your leave request was approved${treatmentLabel}.`
          : `Your leave request was not approved.${reason ? ` ${reason}` : ""}`,
        user.employee_row_id ?? null,
        {
          leaveRequestId: request.id,
          decision,
          startDate: request.start_date,
          endDate: request.end_date,
          workingDays: request.working_days_count,
        },
      );
      queueEmail(employeeUser.email, `Leave request ${decision}`, decision === "approved"
        ? `Your leave request was approved${treatmentLabel}. Sign in to the people portal to view the details.`
        : `Your leave request was not approved.${reason ? ` Reason: ${reason}` : ""}`);
      audit(user.user_id, `leave.${decision}`, "leave_request", request.id);
    });
    publishRealtimeUpdate(["dashboard", "leave"]);
    return { status: 200, body: { ok: true, status: decision, payTreatment: finalPayTreatment } };
  }
  // Single server-authoritative calendar snapshot: date follows the company timezone.
  if (method === "GET" && path === "/api/company-calendar") {
    requireUser(context);
    return { status: 200, body: {
      today: currentDateInZone(),
      timezone: getSetting("timezone") || "Asia/Kolkata",
      holidays: db.prepare(`
        SELECT id, holiday_date AS holidayDate, name, kind,
               source_url AS sourceUrl, note
        FROM company_holidays ORDER BY holiday_date
      `).all(),
      observances: db.prepare(`
        SELECT observance_date AS date, name, icon, source_url AS sourceUrl
        FROM calendar_observances ORDER BY observance_date, name
      `).all(),
    } };
  }
  if (method === "GET" && path === "/api/events") {
    const user = requireUser(context);
    const timezone = getSetting("timezone") || "Asia/Kolkata";
    if (user.role === "ceo" || user.role === "hr") {
      const rows = db.prepare(`
        SELECT id, title, description, event_date AS eventDate,
               start_time AS startTime, end_time AS endTime, audience,
               created_by AS createdBy, created_at AS createdAt
        FROM company_events
        ORDER BY event_date ASC, start_time ASC
      `).all();
      return {
        status: 200,
        body: rows.map((row) => ({ ...row, startAtUtc: safeEventStartIso(row.eventDate, row.startTime, timezone) })),
      };
    }
    const teamRow = user.employee_row_id
      ? db.prepare("SELECT team_id AS teamId FROM team_members WHERE employee_id = ?").get(user.employee_row_id)
      : null;
    const teamAudience = teamRow?.teamId ? `team:${teamRow.teamId}` : "";
    const rows = db.prepare(`
      SELECT id, title, description, event_date AS eventDate,
             start_time AS startTime, end_time AS endTime, audience,
             created_by AS createdBy, created_at AS createdAt
      FROM company_events
      WHERE audience = 'all' OR created_by = ? OR (? != '' AND audience = ?)
      ORDER BY event_date ASC, start_time ASC
    `).all(user.user_id, teamAudience, teamAudience);
    return {
      status: 200,
      body: rows.map((row) => ({ ...row, startAtUtc: safeEventStartIso(row.eventDate, row.startTime, timezone) })),
    };
  }
  if (method === "POST" && path === "/api/events") {
    const user = requireUser(context);
    requireRole(user, "ceo", "team_lead");
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const eventDate = typeof body.eventDate === "string" ? body.eventDate.trim() : "";
    const startTime = typeof body.startTime === "string" ? body.startTime.trim() : "";
    const endTime = typeof body.endTime === "string" ? body.endTime.trim() : "";
    if (title.length < 2 || title.length > 120) fail(400, "Event title must be 2 to 120 characters.");
    if (!validDate(eventDate)) fail(400, "Choose a valid event date.");
    if (!/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) fail(400, "Use HH:MM time format.");
    const info = withTransaction(() => {
      let audience = "all";
      let teamId = null;
      if (user.role === "team_lead" && user.employee_row_id) {
        const teamRow = db.prepare("SELECT team_id AS teamId FROM team_members WHERE employee_id = ?").get(user.employee_row_id);
        if (teamRow?.teamId) {
          teamId = teamRow.teamId;
          audience = `team:${teamRow.teamId}`;
        }
      }
      const inserted = db.prepare(`
        INSERT INTO company_events (title, description, event_date, start_time, end_time, audience, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(title, description.slice(0, 300), eventDate, startTime, endTime, audience, user.user_id);

      const recipients = teamId
        ? db.prepare(`
            SELECT DISTINCT u.id
            FROM team_members tm
            JOIN employees e ON e.id = tm.employee_id
            JOIN users u ON u.id = e.user_id AND u.active = 1
            WHERE tm.team_id = ? AND u.id != ?
          `).all(teamId, user.user_id)
        : db.prepare(`
            SELECT id FROM users
            WHERE active = 1 AND id != ? AND role IN ('employee', 'team_lead', 'hr')
          `).all(user.user_id);
      const eventTitle = teamId ? "New team event scheduled" : "New future event scheduled";
      const eventMsg = `${title} scheduled for ${eventDate} (${startTime}–${endTime}).`;
      for (const row of recipients) {
        notifyUser(row.id, "event", eventTitle, eventMsg, user.employee_row_id ?? null);
      }

      audit(user.user_id, "event.created", "company_event", Number(inserted.lastInsertRowid), { title, eventDate, audience });
      return inserted;
    });
    const eventId = Number(info.lastInsertRowid);
    const triggeredIds = processUpcomingMeetingAlarms(context);
    publishRealtimeUpdate(["dashboard", "events"]);
    return { status: 201, body: { ok: true, id: eventId, startingSoon: triggeredIds.includes(eventId) } };
  }
  if (method === "DELETE" && path.startsWith("/api/events/")) {
    const user = requireUser(context);
    requireRole(user, "ceo", "team_lead");
    const id = Number(path.split("/").pop());
    if (!Number.isInteger(id) || id <= 0) fail(400, "Invalid event ID.");
    const existing = db.prepare("SELECT id, title, created_by AS createdBy FROM company_events WHERE id = ?").get(id);
    if (!existing) fail(404, "Event not found.");
    if (user.role === "team_lead" && existing.createdBy !== user.user_id) {
      fail(403, "You can delete only events you created.");
    }
    withTransaction(() => {
      db.prepare("DELETE FROM company_events WHERE id = ?").run(id);
      audit(user.user_id, "event.deleted", "company_event", id, { title: existing.title });
    });
    publishRealtimeUpdate(["dashboard", "events"]);
    return { status: 200, body: { ok: true } };
  }
  if (method === "GET" && path === "/api/company-holidays") {
    requireUser(context);
    return { status: 200, body: db.prepare(`
      SELECT id, holiday_date AS holidayDate, name, kind,
             source_url AS sourceUrl, note, revised_at AS revisedAt
      FROM company_holidays ORDER BY holiday_date
    `).all() };
  }
  // Single-day company closure: existing compatibility endpoint, HR-only.
  if (method === "POST" && path === "/api/company-holidays") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const holidayDate = validDate(body.date, "Holiday date");
    if (holidayDate < currentDateInZone()) fail(400, "New company holidays must be today or a future date.");
    const name = requiredString(body.name, "Holiday name", 120, 2);
    if (db.prepare("SELECT 1 FROM company_holidays WHERE holiday_date = ?").get(holidayDate))
      fail(409, "A company holiday already exists on that date.");
    const result = withTransaction(() => {
      const inserted = db.prepare(`
        INSERT INTO company_holidays(holiday_date, name, kind, created_by)
        VALUES (?, ?, 'ceo', ?)
      `).run(holidayDate, name, user.user_id);
      audit(user.user_id, "company_holiday.created", "company_holiday", inserted.lastInsertRowid);
      return inserted;
    });
    return { status: 201, body: { id: Number(result.lastInsertRowid), holidayDate, name, kind: "ceo" } };
  }
  // HR can declare any unplanned future multi-day closure, including today.
  if (method === "POST" && path === "/api/company-holidays/declare") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const startDate = validDate(body.startDate, "Start date");
    const endDate = validDate(body.endDate, "End date");
    const name = requiredString(body.name, "Closure name", 120, 2);
    const note = typeof body.note === "string" ? body.note.trim() : "";
    if (note.length > 500) fail(400, "Closure note must not exceed 500 characters.");
    if (startDate < currentDateInZone()) fail(400, "The closure must start today or later.");
    if (endDate < startDate) fail(400, "End date cannot precede start date.");
    const startMs = Date.parse(startDate + "T12:00:00.000Z");
    const endMs = Date.parse(endDate + "T12:00:00.000Z");
    const days = Math.round((endMs - startMs) / 86400000) + 1;
    if (!Number.isSafeInteger(days) || days < 1 || days > 31)
      fail(400, "Declare up to 31 consecutive days per request.");
    const collision = db.prepare(`
      SELECT holiday_date, name FROM company_holidays
      WHERE holiday_date BETWEEN ? AND ? LIMIT 1
    `).get(startDate, endDate);
    if (collision) fail(409, `A holiday is already configured on ${collision.holiday_date}. Review the calendar first.`);
    const inserted = withTransaction(() => {
      const rows = [];
      for (let day = 0; day < days; day += 1) {
        const date = new Date(startMs + day * 86400000).toISOString().slice(0,10);
        const row = db.prepare(`
          INSERT INTO company_holidays(holiday_date,name,kind,note,created_by)
          VALUES (?,?,'ceo',?,?)
        `).run(date,name,note || null,user.user_id);
        rows.push({ id: Number(row.lastInsertRowid), holidayDate: date });
        audit(user.user_id, "company_holiday.declared", "company_holiday", row.lastInsertRowid);
      }
      for (const person of db.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('employee','hr','team_lead')").all()) {
        notifyUser(person.id, "holiday", "Company day off declared",
          `${name}: ${startDate}${endDate !== startDate ? " to " + endDate : ""}. ${note}`.trim());
      }
      return rows;
    });
    return { status: 201, body: { dates: inserted, name, count: inserted.length } };
  }
  // Verified changes to a festival's officially announced date are HR controlled.
  if (method === "POST" && path === "/api/company-holidays/reschedule") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const id = requiredPositiveInteger(body.id, "Notification ID");
    if (!Number.isSafeInteger(id) || id <= 0) fail(400, "A valid holiday is required.");
    const existing = db.prepare("SELECT * FROM company_holidays WHERE id = ?").get(id);
    if (!existing) fail(404, "Holiday not found.");
    const nextDate = validDate(body.date, "Corrected holiday date");
    if (existing.holiday_date <= currentDateInZone() || nextDate <= currentDateInZone())
      fail(409, "Past and current company holiday dates are locked; only future dates can be moved.");
    const existingTarget = db.prepare("SELECT id FROM company_holidays WHERE holiday_date = ? AND id <> ?")
      .get(nextDate,id);
    if (existingTarget) fail(409, "A different company holiday already exists on the selected date.");
    const sourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl.trim() : "";
    if (sourceUrl.length > 500 || (sourceUrl && !/^https:\/\//i.test(sourceUrl)))
      fail(400, "Provide an HTTPS official source URL of up to 500 characters.");
    if (existing.kind === "government" && !sourceUrl)
      fail(400, "Provide the updated official notice URL before changing a government holiday.");
    const nextName = body.name === undefined ? existing.name : requiredString(body.name, "Holiday name", 120, 2);
    const note = typeof body.note === "string" ? body.note.trim() : existing.note;
    if (note?.length > 500) fail(400, "The note is too long.");
    withTransaction(() => {
      db.prepare(`
        UPDATE company_holidays SET holiday_date=?, name=?, source_url=?,
          note=?, revised_at=? WHERE id=?
      `).run(nextDate,nextName,sourceUrl || existing.source_url,note || null,timestamp(),id);
      audit(user.user_id,"company_holiday.rescheduled","company_holiday",id);
      for (const person of db.prepare("SELECT id FROM users WHERE active=1 AND role IN ('employee','hr','team_lead')").all()) {
        notifyUser(person.id,"holiday","Company holiday date updated",
          `${nextName}: moved from ${existing.holiday_date} to ${nextDate}.`);
      }
    });
    return { status:200,body:{ ok:true,id, holidayDate:nextDate,name:nextName } };
  }
  if (method === "POST" && path === "/api/company-holidays/remove") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const id = requiredPositiveInteger(body.id, "Holiday ID");
    if (!Number.isSafeInteger(id) || id <= 0) fail(400, "A valid holiday ID is required.");
    const holiday = db.prepare("SELECT id,holiday_date,name,kind FROM company_holidays WHERE id = ?").get(id);
    if (!holiday) fail(404, "Company holiday not found.");
    if (holiday.holiday_date <= currentDateInZone()) fail(409, "Past and current company holidays cannot be removed.");
    if (holiday.kind === "government")
      fail(403, "Verified government holidays cannot be deleted. Use a new official notification to correct future dates.");
    withTransaction(() => {
      db.prepare("DELETE FROM company_holidays WHERE id = ?").run(id);
      audit(user.user_id, "company_holiday.removed", "company_holiday", id);
    });
    return { status: 200, body: { ok: true } };
  }
  if (method === "GET" && path === "/api/leave-types") {
    requireUser(context);
    return { status: 200, body: db.prepare("SELECT id, name, paid FROM leave_types WHERE active = 1 ORDER BY name").all() };
  }
  if (method === "POST" && path === "/api/leave-types") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const name = requiredString(body.name, "Leave type", 80, 2);
    const paid = body.paid === true;
    try {
      db.prepare("INSERT INTO leave_types(name, paid) VALUES (?, ?)").run(name, paid ? 1 : 0);
    } catch (error) {
      if (error.code === "ERR_SQLITE_ERROR") fail(409, "A leave type with that name already exists.");
      throw error;
    }
    audit(user.user_id, "leave_type.created", "leave_type", name);
    return { status: 201, body: { ok: true } };
  }
  if (method === "GET" && path === "/api/team-formations") {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr");
    const teams = db.prepare("SELECT id, name FROM teams ORDER BY name").all();
    const employees = db.prepare(`
      SELECT e.id, e.full_name AS name, e.employee_id AS employeeId, e.position, u.role
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE u.active = 1 AND u.restricted_at IS NULL AND e.archived_at IS NULL AND u.role IN ('employee', 'team_lead')
      ORDER BY e.full_name
    `).all();
    const assignments = db.prepare(`
      SELECT assignment.id, assignment.team_id AS teamId, team.name AS teamName,
             assignment.employee_id AS employeeId, employee.full_name AS employeeName,
             assignment.assignment_role AS role, assignment.start_date AS startDate,
             assignment.end_date AS endDate
      FROM team_assignments assignment
      JOIN teams team ON team.id = assignment.team_id
      JOIN employees employee ON employee.id = assignment.employee_id
      ORDER BY team.name, assignment.start_date DESC, employee.full_name
    `).all();
    const coverage = db.prepare(`
      SELECT coverage.id, coverage.team_id AS teamId, team.name AS teamName,
             coverage.employee_id AS employeeId, employee.full_name AS employeeName,
             coverage.coverage_date AS date
      FROM team_lead_coverage coverage
      JOIN teams team ON team.id = coverage.team_id
      JOIN employees employee ON employee.id = coverage.employee_id
      ORDER BY coverage.coverage_date DESC, team.name
      LIMIT 100
    `).all();
    return { status: 200, body: { teams, employees, assignments, coverage } };
  }
  if (method === "POST" && path === "/api/team-formations/bulk") {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr");
    const teamId = requiredPositiveInteger(body.teamId, "Team");
    const leadEmployeeId = requiredPositiveInteger(body.leadEmployeeId, "Team Lead");
    if (!Array.isArray(body.memberEmployeeIds) || body.memberEmployeeIds.length === 0) {
      fail(400, "Select at least one team member.");
    }
    const memberEmployeeIds = body.memberEmployeeIds.map((id) => requiredPositiveInteger(id, "Team member"));
    const employeeIds = [leadEmployeeId, ...memberEmployeeIds];
    if (new Set(employeeIds).size !== employeeIds.length) {
      fail(400, "The Team Lead must be excluded from the team member selection.");
    }
    const startDate = validDate(body.startDate, "From date");
    const endDate = validDate(body.endDate, "To date");
    if (startDate > endDate) fail(400, "The end date must be on or after the start date.");
    const team = db.prepare("SELECT id, name FROM teams WHERE id = ?").get(teamId);
    if (!team) fail(404, "Team not found.");
    let replacedAssignments = [];
    if (body.replacePeriod) {
      if (Number(body.replacePeriod.teamId) !== teamId) fail(400, "The team formation being edited does not match the selected team.");
      const oldStartDate = validDate(body.replacePeriod.startDate, "Current from date");
      const oldEndDate = validDate(body.replacePeriod.endDate, "Current to date");
      replacedAssignments = db.prepare(`
        SELECT id, employee_id AS employeeId, assignment_role AS role
        FROM team_assignments
        WHERE team_id = ? AND start_date = ? AND end_date = ?
      `).all(teamId, oldStartDate, oldEndDate);
      if (!replacedAssignments.length) fail(404, "The team formation could not be found.");
    }
    const replacedIds = replacedAssignments.map((assignment) => assignment.id);
    const excludeReplaced = replacedIds.length
      ? `AND id NOT IN (${replacedIds.map(() => "?").join(", ")})`
      : "";
    const employees = db.prepare(`
      SELECT e.id, e.full_name AS name, e.user_id AS userId,
             u.role AS accountRole, u.active, u.restricted_at AS restrictedAt,
             e.archived_at AS archivedAt
      FROM employees e
      JOIN users u ON u.id = e.user_id
      WHERE e.id IN (${employeeIds.map(() => "?").join(", ")})
    `).all(...employeeIds);
    if (employees.length !== employeeIds.length) fail(404, "One or more selected employees were not found.");
    if (employees.some((employee) =>
      !employee.active ||
      employee.restrictedAt ||
      employee.archivedAt ||
      !["employee", "team_lead"].includes(employee.accountRole)
    )) {
      fail(409, "Only active, unrestricted employees can be assigned to a team.");
    }
    if (db.prepare(`
      SELECT 1 FROM team_assignments
      WHERE team_id = ? AND assignment_role = 'lead'
        AND start_date <= ? AND end_date >= ? ${excludeReplaced}
    `).get(teamId, endDate, startDate, ...replacedIds)) {
      fail(409, "This team already has a lead assigned during part of that period.");
    }
    if (db.prepare(`
      SELECT 1 FROM team_assignments
      WHERE team_id = ? AND employee_id IN (${employeeIds.map(() => "?").join(", ")})
        AND start_date <= ? AND end_date >= ? ${excludeReplaced}
    `).get(teamId, ...employeeIds, endDate, startDate, ...replacedIds)) {
      fail(409, "A selected employee already has an assignment to this team during that period.");
    }
    withTransaction(() => {
      if (replacedIds.length) {
        db.prepare(`DELETE FROM team_assignments WHERE id IN (${replacedIds.map(() => "?").join(", ")})`).run(...replacedIds);
      }
      const insertAssignment = db.prepare(`
        INSERT INTO team_assignments(team_id, employee_id, assignment_role, start_date, end_date, assigned_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const employeeId of employeeIds) {
        const role = employeeId === leadEmployeeId ? "lead" : "member";
        const employee = employees.find((candidate) => candidate.id === employeeId);
        const result = insertAssignment.run(teamId, employeeId, role, startDate, endDate, user.user_id);
        notifyUser(
          employee.userId,
          "access",
          role === "lead" ? "Team Lead assignment" : "Team membership updated",
          `You have been assigned as ${role === "lead" ? "Team Lead" : "a team member"} for ${team.name} from ${startDate} to ${endDate}.${role === "lead" ? " Reload the portal to activate Team Lead tools." : ""}`,
        );
        audit(user.user_id, "team.formation_assigned", "team_assignment", result.lastInsertRowid, {
          role, teamId, employeeId, startDate, endDate, updated: replacedIds.length > 0,
        });
      }
      for (const removed of replacedAssignments.filter((assignment) => !employeeIds.includes(assignment.employeeId))) {
        const account = db.prepare("SELECT user_id AS userId FROM employees WHERE id = ?").get(removed.employeeId);
        if (account) notifyUser(account.userId, "access", "Team membership updated", `Your assignment to ${team.name} from ${body.replacePeriod.startDate} to ${body.replacePeriod.endDate} has been updated.`);
      }
    });
    publishRealtimeUpdate(["teams", "employees", "dashboard"]);
    return { status: 201, body: { ok: true, assigned: employeeIds.length } };
  }
  if (method === "POST" && path === "/api/team-formations") {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr");
    const teamId = requiredPositiveInteger(body.teamId, "Team");
    const employeeId = requiredPositiveInteger(body.employeeId, "Employee");
    const role = body.role;
    if (!["lead", "member"].includes(role)) fail(400, "Choose team lead or team member.");
    const startDate = validDate(body.startDate, "From date");
    const endDate = validDate(body.endDate, "To date");
    if (startDate > endDate) fail(400, "The end date must be on or after the start date.");
    const team = db.prepare("SELECT id, name FROM teams WHERE id = ?").get(teamId);
    const employee = db.prepare(`
      SELECT e.id, e.full_name AS name, e.user_id AS userId, u.role AS accountRole,
             u.active, u.restricted_at AS restrictedAt, e.archived_at AS archivedAt
      FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id = ?
    `).get(employeeId);
    if (!team || !employee) fail(404, "Team or employee not found.");
    if (!employee.active || employee.restrictedAt || employee.archivedAt || employee.accountRole === "ceo" || employee.accountRole === "hr") {
      fail(409, "Only active, unrestricted staff can be assigned to a team.");
    }
    if (role === "lead" && db.prepare(`
      SELECT 1 FROM team_assignments
      WHERE team_id = ? AND assignment_role = 'lead'
        AND start_date <= ? AND end_date >= ?
    `).get(teamId, endDate, startDate)) {
      fail(409, "This team already has a lead assigned during part of that period.");
    }
    const now = currentDateInZone();
    if (db.prepare(`
      SELECT 1 FROM team_assignments
      WHERE team_id = ? AND employee_id = ? AND start_date <= ? AND end_date >= ?
    `).get(teamId, employeeId, endDate, startDate)) {
      fail(409, "This employee already has an assignment to this team during that period.");
    }
    const result = withTransaction(() => {
      const info = db.prepare(`
        INSERT INTO team_assignments(team_id, employee_id, assignment_role, start_date, end_date, assigned_by)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(teamId, employeeId, role, startDate, endDate, user.user_id);
      notifyUser(
        employee.userId,
        "access",
        role === "lead" ? "Team Lead assignment" : "Team membership updated",
        `You have been assigned as ${role === "lead" ? "Team Lead" : "a team member"} for ${team.name} from ${startDate} to ${endDate}.${role === "lead" ? " Reload the portal to activate Team Lead tools." : ""}`,
      );
      audit(user.user_id, "team.formation_assigned", "team_assignment", info.lastInsertRowid, { role, teamId, employeeId, startDate, endDate });
      return Number(info.lastInsertRowid);
    });
    publishRealtimeUpdate(["teams", "employees", "dashboard"]);
    return { status: 201, body: { ok: true, id: result } };
  }
  if (method === "POST" && path === "/api/teams/coverage") {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr");
    const teamId = requiredPositiveInteger(body.teamId, "Team");
    const employeeId = requiredPositiveInteger(body.employeeId, "Acting team lead");
    const coverageDate = validDate(body.date, "Coverage date");
    const employee = db.prepare(`
      SELECT employee.id, employee.full_name AS name, employee.user_id AS userId,
             account.active, account.restricted_at AS restrictedAt, employee.archived_at AS archivedAt
      FROM employees employee
      JOIN users account ON account.id = employee.user_id
      WHERE employee.id = ? AND account.role IN ('employee', 'team_lead')
    `).get(employeeId);
    const team = db.prepare("SELECT name FROM teams WHERE id = ?").get(teamId);
    if (!team || !employee) fail(404, "Choose an active employee for Team Lead coverage.");
    const scheduledLead = db.prepare(`
      SELECT 1 FROM team_assignments
      WHERE team_id = ? AND assignment_role = 'lead' AND start_date <= ? AND end_date >= ?
    `).get(teamId, coverageDate, coverageDate);
    if (!scheduledLead) fail(409, "Lead coverage must fall within a scheduled Team Lead assignment.");
    if (!employee.active || employee.restrictedAt || employee.archivedAt) fail(409, "The acting team lead must have an active staff account.");
    withTransaction(() => {
      db.prepare(`
        INSERT INTO team_lead_coverage(team_id, employee_id, coverage_date, assigned_by)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(team_id, coverage_date)
        DO UPDATE SET employee_id = excluded.employee_id, assigned_by = excluded.assigned_by,
                      created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      `).run(teamId, employeeId, coverageDate, user.user_id);
      notifyUser(employee.userId, "access", "Acting Team Lead assignment", `You are covering ${team.name} as Team Lead on ${coverageDate}. Reload the portal on that date to access lead tools.`);
      audit(user.user_id, "team.lead_coverage_assigned", "team_lead_coverage", `${teamId}:${coverageDate}`, { employeeId });
    });
    publishRealtimeUpdate(["teams", "employees", "dashboard"]);
    return { status: 200, body: { ok: true } };
  }
  if (method === "GET" && path === "/api/teams") {
    const user = requireUser(context);
    if (user.role === "ceo" || user.role === "hr") return { status: 200, body: db.prepare("SELECT id, name FROM teams ORDER BY name").all() };
    const today = currentDateInZone(undefined, undefined, context);
    const teamIds = db.prepare(`
      SELECT team_id AS teamId
      FROM team_assignments
      WHERE employee_id = ? AND assignment_role = 'lead' AND end_date >= ?
      UNION
      SELECT team_id AS teamId
      FROM team_lead_coverage
      WHERE employee_id = ? AND coverage_date >= ?
      ORDER BY teamId
    `).all(user.employee_row_id, today, user.employee_row_id, today).map((row) => Number(row.teamId));
    if (!teamIds.length) return { status: 200, body: [] };
    return { status: 200, body: db.prepare(`
      SELECT id, name FROM teams WHERE id IN (${teamIds.map(() => "?").join(", ")}) ORDER BY name
    `).all(...teamIds) };
  }
  const teamMembersMatch = method === "GET" && path.match(/^\/api\/teams\/(\d+)\/members$/);
  if (teamMembersMatch) {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr", "team_lead");
    const teamId = requiredPositiveInteger(teamMembersMatch[1], "Team");
    const workDate = validDate(url.searchParams.get("date"), "Work date");
    if (!db.prepare("SELECT 1 FROM teams WHERE id = ?").get(teamId)) fail(404, "Team not found.");
    if (user.role === "team_lead" && !getLeadTeamIds(user.employee_row_id, workDate).includes(teamId)) {
      fail(403, "You can assign work only to a team you lead on the selected date.");
    }
    const members = db.prepare(`
      SELECT employee.id, employee.employee_id AS employeeId, employee.full_name AS name,
             employee.position, employee.photo_url AS photoUrl
      FROM team_assignments assignment
      JOIN employees employee ON employee.id = assignment.employee_id
      JOIN users account ON account.id = employee.user_id
      WHERE assignment.team_id = ? AND assignment.assignment_role = 'member'
        AND assignment.start_date <= ? AND assignment.end_date >= ?
        AND account.active = 1 AND account.restricted_at IS NULL AND employee.archived_at IS NULL
      ORDER BY employee.full_name
    `).all(teamId, workDate, workDate);
    return { status: 200, body: members };
  }
  if (method === "GET" && path === "/api/my-team") {
    const user = requireUser(context);
    requireRole(user, "employee", "team_lead");
    const today = currentDateInZone();
    const fromDate = url.searchParams.has("fromDate")
      ? validDate(url.searchParams.get("fromDate"), "From date")
      : today;
    const toDate = url.searchParams.has("toDate")
      ? validDate(url.searchParams.get("toDate"), "To date")
      : new Date(Date.parse(`${fromDate}T00:00:00Z`) + 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    if (Date.parse(toDate) - Date.parse(fromDate) !== 6 * 24 * 60 * 60 * 1000) {
      fail(400, "Choose a seven-day work period.");
    }
    const assignments = db.prepare(`
      SELECT assignment.team_id AS teamId, assignment.assignment_role AS role,
             assignment.start_date AS startDate, assignment.end_date AS endDate,
             team.name AS teamName
      FROM team_assignments assignment
      JOIN teams team ON team.id = assignment.team_id
      WHERE assignment.employee_id = ? AND assignment.start_date <= ? AND assignment.end_date >= ?
      ORDER BY team.name
    `).all(user.employee_row_id, toDate, fromDate);
    const teamIds = [...new Set(assignments.map((assignment) => assignment.teamId))];
    const teams = teamIds.map((teamId) => {
      const own = assignments.find((assignment) => assignment.teamId === teamId);
      const scheduledLead = db.prepare(`
        SELECT employee.id, employee.employee_id AS employeeId, employee.full_name AS name,
               employee.position, employee.photo_url AS photoUrl,
               assignment.start_date AS startDate, assignment.end_date AS endDate
        FROM team_assignments assignment
        JOIN employees employee ON employee.id = assignment.employee_id
        JOIN users account ON account.id = employee.user_id
        WHERE assignment.team_id = ? AND assignment.assignment_role = 'lead'
          AND assignment.start_date <= ? AND assignment.end_date >= ?
          AND account.active = 1 AND account.restricted_at IS NULL AND employee.archived_at IS NULL
        LIMIT 1
      `).get(teamId, toDate, fromDate);
      const actingLead = scheduledLead || db.prepare(`
        SELECT employee.id, employee.employee_id AS employeeId, employee.full_name AS name,
               employee.position, employee.photo_url AS photoUrl,
               coverage.coverage_date AS startDate, coverage.coverage_date AS endDate
        FROM team_lead_coverage coverage
        JOIN employees employee ON employee.id = coverage.employee_id
        JOIN users account ON account.id = employee.user_id
        WHERE coverage.team_id = ? AND coverage.coverage_date >= ? AND coverage.coverage_date <= ?
          AND account.active = 1 AND account.restricted_at IS NULL AND employee.archived_at IS NULL
        ORDER BY coverage.coverage_date
        LIMIT 1
      `).get(teamId, fromDate, toDate);
      const members = db.prepare(`
        SELECT employee.id, employee.employee_id AS employeeId, employee.full_name AS name,
               employee.position, employee.photo_url AS photoUrl
        FROM team_assignments assignment
        JOIN employees employee ON employee.id = assignment.employee_id
        JOIN users account ON account.id = employee.user_id
        WHERE assignment.team_id = ? AND assignment.assignment_role = 'member'
          AND assignment.start_date <= ? AND assignment.end_date >= ?
          AND account.active = 1 AND account.restricted_at IS NULL AND employee.archived_at IS NULL
        ORDER BY employee.full_name
      `).all(teamId, toDate, fromDate);
      return {
        id: teamId,
        name: own.teamName,
        role: own.role,
        startDate: scheduledLead?.startDate ?? own.startDate,
        endDate: scheduledLead?.endDate ?? own.endDate,
        lead: actingLead ?? null,
        members,
      };
    });
    const workPlan = teamIds.length ? db.prepare(`
      SELECT task.id, task.team_id AS teamId, team.name AS teamName,
             task.title, task.status, task.due_date AS dueDate,
             task.employee_submitted_at AS submittedAt,
             employee.full_name AS employeeName
      FROM team_tasks task
      JOIN teams team ON team.id = task.team_id
      JOIN employees employee ON employee.id = task.assigned_to
      JOIN users assignedAccount ON assignedAccount.id = employee.user_id
      WHERE task.team_id IN (${teamIds.map(() => "?").join(", ")})
        AND task.due_date >= ? AND task.due_date <= ?
        AND assignedAccount.active = 1 AND assignedAccount.restricted_at IS NULL
        AND employee.archived_at IS NULL
        ${user.role === "employee" ? "AND task.assigned_to = ?" : ""}
      ORDER BY task.due_date, employee.full_name, task.created_at
    `).all(...teamIds, fromDate, toDate, ...(user.role === "employee" ? [user.employee_row_id] : [])) : [];
    return { status: 200, body: { fromDate, toDate, teams, workPlan } };
  }
  if (method === "POST" && path === "/api/team-daily-assignments") {
    const user = requireUser(context);
    requireRole(user, "team_lead");
    const teamId = requiredPositiveInteger(body.teamId, "Team");
    const workDate = validDate(body.workDate, "Work date");
    if (workDate < currentDateInZone(undefined, undefined, context)) fail(400, "Work cannot be assigned for a past date.");
    const team = db.prepare("SELECT id, name FROM teams WHERE id = ?").get(teamId);
    if (!team) fail(404, "Team not found.");
    if (!getLeadTeamIds(user.employee_row_id, workDate).includes(teamId)) {
      fail(403, "You can assign work only to a team you lead on the selected date.");
    }
    const assigneeId = body.assigneeId === "self"
      ? user.employee_row_id
      : requiredPositiveInteger(body.assigneeId, "Assignee");
    const title = requiredString(body.title, "Task title", 140, 3);
    const description = requiredString(body.description, "Work details", 2000, 3);
    const assignee = db.prepare(`
      SELECT employee.id, employee.user_id AS userId, employee.full_name AS name
      FROM employees employee
      JOIN users account ON account.id = employee.user_id
      WHERE employee.id = ? AND account.active = 1 AND account.restricted_at IS NULL
        AND employee.archived_at IS NULL
    `).get(assigneeId);
    if (!assignee) fail(404, "The selected assignee is not an active employee.");
    if (assigneeId !== user.employee_row_id) {
      const membership = db.prepare(`
        SELECT 1
      FROM team_assignments assignment
        WHERE assignment.team_id = ? AND assignment.employee_id = ?
          AND assignment.assignment_role = 'member'
          AND assignment.start_date <= ? AND assignment.end_date >= ?
      `).get(teamId, assigneeId, workDate, workDate);
      if (!membership) fail(409, "The selected employee is not a team member on the work date.");
    }
    const taskId = withTransaction(() => {
      const result = db.prepare(`
        INSERT INTO team_tasks(team_id, project_id, title, description, priority, due_date, assigned_to, created_by)
        VALUES (?, NULL, ?, ?, 'normal', ?, ?, ?)
      `).run(teamId, title, description, workDate, assigneeId, user.user_id);
      const id = Number(result.lastInsertRowid);
      if (assignee.userId !== user.user_id) {
        notifyUser(
          assignee.userId,
          "task",
          "Daily team work assigned",
          `"${title}" has been assigned to you for ${workDate} on ${team.name}. Open My Work for details.`,
          user.employee_row_id,
        );
      } else {
        const admins = db.prepare("SELECT id FROM users WHERE role IN ('ceo', 'hr') AND active = 1 AND restricted_at IS NULL").all();
        for (const admin of admins) {
          notifyUser(admin.id, "task", "Team Lead work assigned", `${assignee.name} assigned "${title}" to themselves for ${workDate} on ${team.name}. Review it in Team Work.`, user.employee_row_id);
        }
      }
      audit(user.user_id, "team.daily_work_assigned", "team_task", id, {
        teamId, workDate, assigneeId,
      });
      return id;
    });
    publishRealtimeUpdate(["tasks", "teams", "dashboard"]);
    return { status: 201, body: { ok: true, taskId } };
  }
  if (method === "POST" && path === "/api/teams") {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr");
    const name = requiredString(body.name, "Team name", 80, 2);
    let departmentId = null;
    if (typeof body.department === "string" && body.department.trim()) {
      db.prepare("INSERT OR IGNORE INTO departments(name) VALUES (?)").run(body.department.trim().slice(0, 100));
      departmentId = db.prepare("SELECT id FROM departments WHERE name = ?").get(body.department.trim().slice(0, 100)).id;
    }
    try {
      const result = db.prepare("INSERT INTO teams(name, department_id) VALUES (?, ?)").run(name, departmentId);
      audit(user.user_id, "team.created", "team", result.lastInsertRowid);
      return { status: 201, body: { id: Number(result.lastInsertRowid), name } };
    } catch (error) {
      if (error.code === "ERR_SQLITE_ERROR") fail(409, "A team with that name already exists.");
      throw error;
    }
  }
  if (method === "POST" && path === "/api/teams/assign") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const teamId = requiredPositiveInteger(body.teamId, "Team ID");
    const employeeId = requiredPositiveInteger(body.employeeId, "Employee ID");
    const role = body.role;
    if (!["hr", "team_lead", "employee"].includes(role)) fail(400, "Role must be HR, Team Lead, or employee.");
    if (!db.prepare("SELECT id FROM teams WHERE id = ?").get(teamId) || !db.prepare("SELECT id FROM employees WHERE id = ?").get(employeeId)) fail(404, "Team or employee not found.");
    const targetAccount = db.prepare(`
      SELECT u.id AS user_id, u.email, u.role, u.restricted_at AS restrictedAt,
             e.full_name AS fullName, e.archived_at AS archivedAt
      FROM employees e JOIN users u ON u.id = e.user_id WHERE e.id = ?
    `).get(employeeId);
    if (targetAccount?.role === "ceo") fail(400, "Cannot reassign or downgrade the HR account via team assignment.");
    if (targetAccount?.archivedAt) fail(409, "Archived employees cannot be assigned to a team.");
    if (targetAccount?.restrictedAt) fail(409, "Restricted employees cannot be assigned to a team.");
    const teamRow = db.prepare("SELECT name FROM teams WHERE id = ?").get(teamId);
    const roleTitle = role === "hr" ? "HR" : role === "team_lead" ? "Team Lead" : "Employee";
    let roleEmailMessageId = null;
    withTransaction(() => {
      db.prepare("DELETE FROM team_members WHERE employee_id = ?").run(employeeId);
      db.prepare("INSERT INTO team_members(team_id, employee_id) VALUES (?, ?)").run(teamId, employeeId);
      const currentAssignment = db.prepare(`
        SELECT id FROM team_assignments
        WHERE team_id = ? AND employee_id = ? AND end_date >= ?
        ORDER BY start_date DESC LIMIT 1
      `).get(teamId, employeeId, currentDateInZone());
      if (currentAssignment) {
        db.prepare("UPDATE team_assignments SET assignment_role = ?, assigned_by = ? WHERE id = ?")
          .run(role === "team_lead" ? "lead" : "member", user.user_id, currentAssignment.id);
      } else {
        db.prepare(`
          INSERT INTO team_assignments(team_id, employee_id, assignment_role, start_date, end_date, assigned_by)
          VALUES (?, ?, ?, ?, '9999-12-31', ?)
        `).run(teamId, employeeId, role === "team_lead" ? "lead" : "member", currentDateInZone(), user.user_id);
      }
      db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, targetAccount.user_id);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(targetAccount.user_id);
      db.prepare("UPDATE employees SET team_id = ? WHERE id = ?").run(teamId, employeeId);
      notifyUser(
        targetAccount.user_id,
        "access",
        "Portal access updated",
        `You have been assigned to ${teamRow?.name || "your team"} with ${roleTitle} access.`,
      );
      if (targetAccount.email) {
        roleEmailMessageId = queueEmailMessage(
          targetAccount.email,
          `MetaMinds Pvt. Ltd. | ${roleTitle} Access Assigned`,
          `Hello ${targetAccount.fullName},\n\nYour MetaMinds workspace access has been updated to ${roleTitle} for team "${teamRow?.name || "Assigned Team"}". Please sign in at ${employeePortalUrl} to access your updated portal.\n`,
        );
      }
      audit(user.user_id, "team.member_assigned", "employee", employeeId);
    });
    let emailSent = false;
    if (roleEmailMessageId) {
      emailSent = await deliverOutboxMessageById(roleEmailMessageId);
    }
    return { status: 200, body: { ok: true, emailSent } };
  }
  if (path === "/api/projects") {
    const user = requireUser(context);
    if (method === "GET") {
      const projectSelect = `
        SELECT proj.id, proj.title, proj.description, proj.team_id AS teamId,
               COALESCE(team.name, 'Company-wide') AS teamName,
               proj.status, proj.due_date AS dueDate,
               COALESCE(creator_emp.full_name, CASE creator.role WHEN 'ceo' THEN 'HR' WHEN 'hr' THEN 'HR' ELSE 'Team Lead' END) AS createdByName,
               proj.created_at AS createdAt, proj.updated_at AS updatedAt, proj.completed_at AS completedAt,
               (SELECT COUNT(*) FROM team_tasks t WHERE t.project_id = proj.id) AS totalTasks,
               (SELECT COUNT(*) FROM team_tasks t WHERE t.project_id = proj.id AND t.status = 'in_progress') AS activeTasks,
               (SELECT COUNT(*) FROM team_tasks t WHERE t.project_id = proj.id
                 AND (t.status IN ('assigned', 'blocked') OR (t.status = 'completed' AND t.employee_submitted_at IS NOT NULL
                   AND t.tl_reviewed_at IS NULL AND t.admin_reviewed_at IS NULL))) AS pendingTasks,
               (SELECT COUNT(*) FROM team_tasks t WHERE t.project_id = proj.id AND t.status = 'completed'
                 AND (t.employee_submitted_at IS NULL OR t.tl_reviewed_at IS NOT NULL OR t.admin_reviewed_at IS NOT NULL)) AS completedTasks
        FROM team_projects proj
        LEFT JOIN teams team ON team.id = proj.team_id
        JOIN users creator ON creator.id = proj.created_by
        LEFT JOIN employees creator_emp ON creator_emp.user_id = creator.id
      `;
      let rows;
      if (user.role === "ceo" || user.role === "hr") {
        rows = db.prepare(`
          ${projectSelect}
          ORDER BY CASE WHEN proj.status = 'ongoing' THEN 0 ELSE 1 END, COALESCE(proj.due_date, '9999-12-31'), proj.id DESC
          LIMIT 200
        `).all();
      } else if (user.role === "team_lead") {
        const teamIds = getLeadTeamIds(user.employee_row_id);
        const teamPlaceholders = teamIds.length ? teamIds.map(() => "?").join(", ") : "-1";
        rows = db.prepare(`
          ${projectSelect}
          WHERE (proj.team_id IS NULL OR proj.team_id IN (${teamPlaceholders}))
             OR EXISTS (SELECT 1 FROM team_tasks t WHERE t.project_id = proj.id AND (t.team_id IN (${teamPlaceholders}) OR t.assigned_to = ?))
          ORDER BY CASE WHEN proj.status = 'ongoing' THEN 0 ELSE 1 END, COALESCE(proj.due_date, '9999-12-31'), proj.id DESC
          LIMIT 200
        `).all(...teamIds, ...teamIds, user.employee_row_id);
      } else {
        const employee = getEmployeeForUser(user);
        rows = db.prepare(`
          ${projectSelect}
          WHERE EXISTS (SELECT 1 FROM team_tasks t WHERE t.project_id = proj.id AND t.assigned_to = ?)
          ORDER BY CASE WHEN proj.status = 'ongoing' THEN 0 ELSE 1 END, COALESCE(proj.due_date, '9999-12-31'), proj.id DESC
          LIMIT 200
        `).all(employee.id);
      }
      return {
        status: 200,
        body: rows.map((row) => ({
          ...row,
          progressPercent: row.totalTasks > 0
            ? Math.round((Number(row.completedTasks) / Number(row.totalTasks)) * 100)
            : row.status === "completed" ? 100 : 0,
        })),
      };
    }
    if (method === "POST") {
      requireRole(user, "ceo", "hr", "team_lead");
      const title = requiredString(body.title, "Project title", 140, 2);
      const description = typeof body.description === "string" ? body.description.trim().slice(0, 2000) : "";
      const dueDate = body.dueDate ? validDate(body.dueDate, "Target date") : null;
      const requestedStatus = body.status === "completed" ? "completed" : "ongoing";
      let projectTeamId = null;
      if (user.role === "team_lead") {
        const teamIds = getLeadTeamIds(user.employee_row_id);
        if (!teamIds.length) fail(403, "You need an active Team Lead assignment before creating a project.");
        projectTeamId = teamIds[0];
      } else if (body.teamId !== undefined && body.teamId !== null && body.teamId !== "") {
        const parsedTeamId = requiredPositiveInteger(body.teamId, "Team ID");
        const teamExists = db.prepare("SELECT id FROM teams WHERE id = ?").get(parsedTeamId);
        if (!teamExists) fail(404, "Selected team not found.");
        projectTeamId = parsedTeamId;
      }
      const taskIds = Array.isArray(body.taskIds)
        ? body.taskIds.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)
        : [];
      const now = timestamp();
      const projectId = withTransaction(() => {
        const info = db.prepare(`
          INSERT INTO team_projects (title, description, team_id, status, due_date, created_by, created_at, updated_at, completed_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(title, description, projectTeamId, requestedStatus, dueDate, user.user_id, now, now, requestedStatus === "completed" ? now : null);
        const createdId = Number(info.lastInsertRowid);
        for (const taskId of taskIds) {
          if (user.role === "team_lead") {
            db.prepare("UPDATE team_tasks SET project_id = ?, updated_at = ? WHERE id = ? AND (team_id = ? OR assigned_to = ?)").run(createdId, now, taskId, projectTeamId, user.employee_row_id);
          } else {
            db.prepare("UPDATE team_tasks SET project_id = ?, updated_at = ? WHERE id = ?").run(createdId, now, taskId);
          }
        }
        if (taskIds.length > 0) syncProjectStatus(createdId);
        audit(user.user_id, "team_project.created", "team_project", createdId, { title });
        return createdId;
      });
      publishRealtimeUpdate(["projects", "tasks", "dashboard"]);
      return { status: 201, body: { ok: true, id: projectId } };
    }
  }
  const projectStatusAction = path.match(/^\/api\/projects\/(\d+)\/status$/);
  if (method === "POST" && projectStatusAction) {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr", "team_lead");
    const projectId = requiredPositiveInteger(projectStatusAction[1], "Project ID");
    const nextStatus = body.status;
    if (!["ongoing", "completed"].includes(nextStatus)) fail(400, "Choose a valid project status.");
    const project = db.prepare("SELECT id, title, team_id AS teamId FROM team_projects WHERE id = ?").get(projectId);
    if (!project) fail(404, "Project not found.");
    if (user.role === "team_lead") {
      const teamIds = getLeadTeamIds(user.employee_row_id);
      if (!teamIds.includes(Number(project.teamId))) fail(403, "This project is outside your assigned team.");
    }
    const now = timestamp();
    withTransaction(() => {
      db.prepare("UPDATE team_projects SET status = ?, updated_at = ?, completed_at = ? WHERE id = ?")
        .run(nextStatus, now, nextStatus === "completed" ? now : null, project.id);
      audit(user.user_id, "team_project.status_updated", "team_project", project.id, { status: nextStatus });
    });
    publishRealtimeUpdate(["projects", "tasks", "dashboard"]);
    return { status: 200, body: { ok: true, status: nextStatus } };
  }
  if (method === "GET" && path === "/api/tasks/daily-log") {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr", "team_lead", "employee");
    const requestedDate = url.searchParams.get("date");
    const filterDate = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? validDate(requestedDate, "Date")
      : null;

    let scopeWhere = "1=1";
    const scopeParams = [];
    if (user.role === "employee") {
      const emp = getEmployeeForUser(user);
      scopeWhere = "task.assigned_to = ?";
      scopeParams.push(emp.id);
    } else if (user.role === "team_lead") {
      const teamIds = getLeadTeamIds(user.employee_row_id, currentDateInZone(undefined, undefined, context));
      if (teamIds.length) {
        scopeWhere = `(task.team_id IN (${teamIds.map(() => "?").join(", ")}) OR task.assigned_to = ?)`;
        scopeParams.push(...teamIds, user.employee_row_id);
      } else {
        scopeWhere = "task.assigned_to = ?";
        scopeParams.push(user.employee_row_id);
      }
    }
    const reviewColumns = user.role === "employee" ? `,
             task.tl_review_note AS tlReviewNote,
             task.tl_reviewed_at AS tlReviewedAt` : `,
             task.tl_reaction AS tlReaction,
             task.tl_points AS tlPoints,
             task.tl_review_note AS tlReviewNote,
             task.tl_reviewed_at AS tlReviewedAt,
             COALESCE(tl_reviewer_emp.full_name, CASE tl_reviewer.role WHEN 'ceo' THEN 'Admin' WHEN 'hr' THEN 'HR' WHEN 'team_lead' THEN 'Team Lead' ELSE NULL END) AS reviewedByName,
             task.admin_points AS adminPoints,
             task.admin_reaction AS adminReaction,
             task.admin_review_note AS adminReviewNote,
             task.admin_reviewed_at AS adminReviewedAt,
             COALESCE(admin_reviewer_emp.full_name, CASE admin_reviewer.role WHEN 'ceo' THEN 'Admin' WHEN 'hr' THEN 'HR' ELSE NULL END) AS adminReviewedByName,
             task.verified_score AS verifiedScore,
             task.verified_at AS verifiedAt`;

    const dateWhere = filterDate
      ? " AND (substr(task.created_at, 1, 10) = ? OR task.due_date = ? OR substr(COALESCE(task.completed_at, ''), 1, 10) = ?)"
      : "";
    const dateParams = filterDate ? [filterDate, filterDate, filterDate] : [];

    const rows = db.prepare(`
      SELECT task.id AS taskId,
             task.title AS taskTitle,
             task.description AS taskDescription,
             task.priority,
             task.status,
             task.employee_submitted_at AS employeeSubmittedAt,
             task.due_date AS dueDate,
             substr(task.created_at, 1, 10) AS assignedDate,
             task.completed_at AS completedAt,
             task.team_id AS teamId,
             COALESCE(team.name, 'Direct assignment') AS teamName,
             proj.title AS projectTitle,
             assignee.id AS employeeRowId,
             assignee.full_name AS employeeName,
             assignee.employee_id AS employeeCode,
             assignee.photo_url AS photoUrl,
             assignee.position AS position,
             COALESCE(creator_emp.full_name, CASE creator.role WHEN 'ceo' THEN 'Admin' WHEN 'hr' THEN 'HR' ELSE 'Team Lead' END) AS assignedByName,
             (SELECT COUNT(*) FROM team_task_submissions s WHERE s.task_id = task.id) AS deliverableCount,
             report.id AS reportId,
             report.work_date AS reportDate,
             report.work_summary AS employeeWorkSummary,
             report.work_completion_level AS reportCompletionLevel
             ${reviewColumns}
      FROM team_tasks task
      LEFT JOIN teams team ON team.id = task.team_id
      LEFT JOIN team_projects proj ON proj.id = task.project_id
      JOIN employees assignee ON assignee.id = task.assigned_to
      JOIN users assignee_user ON assignee_user.id = assignee.user_id AND assignee_user.active = 1
      JOIN users creator ON creator.id = task.created_by
      LEFT JOIN employees creator_emp ON creator_emp.user_id = creator.id
      LEFT JOIN users tl_reviewer ON tl_reviewer.id = task.tl_reviewed_by
      LEFT JOIN employees tl_reviewer_emp ON tl_reviewer_emp.user_id = tl_reviewer.id
      LEFT JOIN users admin_reviewer ON admin_reviewer.id = task.admin_reviewed_by
      LEFT JOIN employees admin_reviewer_emp ON admin_reviewer_emp.user_id = admin_reviewer.id
      LEFT JOIN daily_work_reports report ON report.id = (
        SELECT r2.id
        FROM daily_work_reports r2
        WHERE r2.employee_id = task.assigned_to
          AND (
            r2.assigned_task_id = task.id
            OR r2.work_date = COALESCE(NULLIF(substr(COALESCE(task.completed_at, ''), 1, 10), ''), task.due_date)
            OR r2.work_date = substr(task.created_at, 1, 10)
          )
        ORDER BY CASE WHEN r2.assigned_task_id = task.id THEN 0 ELSE 1 END, r2.id DESC
        LIMIT 1
      )
      WHERE ${scopeWhere}${dateWhere}
      ORDER BY task.due_date DESC, task.id DESC
      LIMIT 200
    `).all(...scopeParams, ...dateParams);

    const safeRows = hideOwnTeamLeadReviewData(rows, user, "employeeRowId");
    const enriched = safeRows.map((row) => {
      const derivedCompletion =
        row.reportCompletionLevel !== null && row.reportCompletionLevel !== undefined
          ? Number(row.reportCompletionLevel)
          : row.status === "completed"
            ? 100
            : row.status === "in_progress"
              ? 50
              : row.status === "blocked"
                ? 25
                : 0;
      return {
        ...row,
        workDate: row.reportDate || row.dueDate || row.assignedDate,
        employeeCompletionPercent: derivedCompletion,
        ...(user.role === "employee" ? {} : { verified: Boolean(row.verifiedAt) }),
      };
    });

    return { status: 200, body: enriched };
  }
  const taskReviewAction = path.match(/^\/api\/tasks\/(\d+)\/review$/);
  if (method === "POST" && taskReviewAction) {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr", "team_lead");
    const taskId = requiredPositiveInteger(taskReviewAction[1], "Task ID");
    const task = db.prepare(`
      SELECT t.id, t.team_id AS teamId, t.assigned_to AS assigneeId, t.title, t.status,
             t.employee_submitted_at AS employeeSubmittedAt, t.due_date AS dueDate,
             t.tl_points AS tlPoints, t.tl_reviewed_at AS tlReviewedAt,
             t.admin_points AS adminPoints, t.admin_reviewed_at AS adminReviewedAt,
             e.user_id AS assigneeUserId, t.project_id AS projectId
      FROM team_tasks t
      JOIN employees e ON e.id = t.assigned_to
      WHERE t.id = ?
    `).get(taskId);
    if (!task) fail(404, "Task not found.");
    if (task.status !== "completed" || !task.employeeSubmittedAt) {
      fail(409, "This task has not been submitted for review.");
    }
    if (user.role === "team_lead") {
      if (task.assigneeId === user.employee_row_id) fail(403, "You cannot review your own work.");
      const teamIds = getLeadTeamIds(user.employee_row_id, currentDateInZone(undefined, undefined, context));
      if (task.assigneeId !== user.employee_row_id && !teamIds.includes(Number(task.teamId))) {
        fail(403, "This task is outside your assigned team.");
      }
    }
    if (user.role === "team_lead" && task.tlReviewedAt) {
      fail(409, "The Team Lead has already reviewed this submission.");
    }
    if (user.role !== "team_lead" && task.adminReviewedAt) {
      fail(409, "Admin has already reviewed this submission.");
    }
    const reaction = typeof body.reaction === "string" ? body.reaction : "";
    if (!["outstanding", "great", "good", "needs_work"].includes(reaction)) {
      fail(400, "Select a valid reaction rating.");
    }
    const points = Number(body.points);
    if (!Number.isInteger(points) || points < 0 || points > 10) {
      fail(400, "Team Lead points must be a whole number from 0 to 10.");
    }
    const reviewNote = requiredString(body.reviewNote, "Feedback remark", 500);
    if (body.verifiedScore !== undefined) {
      fail(400, "Verified score is calculated from the Team Lead and Admin scores.");
    }

    const latestReport = db.prepare(`
      SELECT id
      FROM daily_work_reports
      WHERE employee_id = ? AND (assigned_task_id = ? OR work_date = ?)
      ORDER BY CASE WHEN assigned_task_id = ? THEN 0 ELSE 1 END, id DESC
      LIMIT 1
    `).get(task.assigneeId, task.id, task.dueDate, task.id);

    const now = timestamp();
    const tlPoints = user.role === "team_lead" ? points : task.tlReviewedAt ? Number(task.tlPoints) : null;
    const adminPoints = user.role === "team_lead" ? task.adminReviewedAt ? Number(task.adminPoints) : null : points;
    const verifiedScore = tlPoints !== null && adminPoints !== null
      ? Math.round((tlPoints + adminPoints) * 5)
      : null;
    const verifiedAt = verifiedScore === null ? null : now;
    const verifiedBy = verifiedScore === null ? null : user.user_id;
    withTransaction(() => {
      if (user.role === "team_lead") {
        db.prepare(`
          UPDATE team_tasks
          SET tl_reaction = ?, tl_points = ?, tl_review_note = ?, tl_reviewed_by = ?, tl_reviewed_at = ?,
              verified_score = ?, verified_by = ?, verified_at = ?, status = ?,
              completed_at = ?, employee_submitted_at = CASE WHEN ? = 'assigned' THEN NULL ELSE employee_submitted_at END,
              updated_at = ?
          WHERE id = ?
        `).run(
          reaction, points, reviewNote || null, user.user_id, now, verifiedScore, verifiedBy, verifiedAt,
          reaction === "needs_work" ? "assigned" : "completed",
          reaction === "needs_work" ? null : now,
          reaction === "needs_work" ? "assigned" : "completed",
          now, task.id,
        );
      } else {
        db.prepare(`
          UPDATE team_tasks
          SET admin_points = ?, admin_reaction = ?, admin_review_note = ?, admin_reviewed_by = ?, admin_reviewed_at = ?,
              verified_score = ?, verified_by = ?, verified_at = ?, status = ?,
              completed_at = ?, employee_submitted_at = CASE WHEN ? = 'assigned' THEN NULL ELSE employee_submitted_at END,
              updated_at = ?
          WHERE id = ?
        `).run(
          points, reaction, reviewNote || null, user.user_id, now, verifiedScore, verifiedBy, verifiedAt,
          reaction === "needs_work" ? "assigned" : "completed",
          reaction === "needs_work" ? null : now,
          reaction === "needs_work" ? "assigned" : "completed",
          now, task.id,
        );
      }
      if (task.projectId) syncProjectStatus(task.projectId);

      if (latestReport?.id) {
        if (user.role === "team_lead") {
          db.prepare(`
            UPDATE daily_work_reports
            SET tl_reaction = ?, tl_points = ?, tl_review_note = ?,
                verified_score = ?, verified_by = ?, verified_at = ?
            WHERE id = ?
          `).run(reaction, points, reviewNote || null, verifiedScore, verifiedBy, verifiedAt, latestReport.id);
        } else {
          db.prepare(`
            UPDATE daily_work_reports
            SET verified_score = ?, verified_by = ?, verified_at = ?
            WHERE id = ?
          `).run(verifiedScore, verifiedBy, verifiedAt, latestReport.id);
        }
      }

      if (task.assigneeUserId && task.assigneeUserId !== user.user_id) {
        notifyUser(
          task.assigneeUserId,
          "task",
          reaction === "needs_work" ? "Work review: changes requested" : "Work reviewed",
          reaction === "needs_work"
            ? `"${task.title}" was returned to pending. Please complete the remaining work and submit it again.`
            : `"${task.title}" was reviewed and marked complete.`,
          user.employee_row_id ?? null,
        );
      }
      audit(user.user_id, user.role === "team_lead" ? "team_task.reviewed" : "team_task.admin_reviewed", "team_task", task.id, { reaction, points, verifiedScore });
    });
    publishRealtimeUpdate(["tasks", "projects", "dashboard"]);
    return {
      status: 200,
      body: {
        ok: true,
        ...(user.role === "team_lead" ? { tlReaction: reaction, tlPoints: points } : { adminPoints: points }),
        verifiedScore,
        verifiedAt,
      },
    };
  }
  if (path === "/api/tasks") {
    const user = requireUser(context);
    if (method === "GET") {
      const taskReviewColumns = user.role === "employee" ? `,
               task.tl_review_note AS tlReviewNote,
               task.tl_reviewed_at AS tlReviewedAt` : `,
               task.tl_reaction AS tlReaction, task.tl_points AS tlPoints, task.tl_review_note AS tlReviewNote,
               task.tl_reviewed_at AS tlReviewedAt, task.admin_points AS adminPoints,
               task.admin_reaction AS adminReaction,
               task.admin_review_note AS adminReviewNote, task.admin_reviewed_at AS adminReviewedAt,
               task.verified_score AS verifiedScore, task.verified_at AS verifiedAt`;
      const hideOwnReviews = (rows) => hideOwnTeamLeadReviewData(rows, user, "assigneeId");
      const taskSelect = `
        SELECT task.id, task.title, task.description, task.priority, task.status, task.due_date AS dueDate,
               task.created_at AS createdAt, task.updated_at AS updatedAt, task.completed_at AS completedAt,
               task.employee_submitted_at AS employeeSubmittedAt,
               task.team_id AS teamId, COALESCE(team.name, 'Direct assignment') AS teamName, task.assigned_to AS assigneeId,
               task.project_id AS projectId, proj.title AS projectTitle${taskReviewColumns},
               assignee.full_name AS assigneeName, assignee.employee_id AS assigneeCode,
               assignee.photo_url AS assigneePhotoUrl, assignee.employment_type AS assigneeEmploymentType,
               assignee.position AS assigneePosition,
               (SELECT COUNT(*) FROM team_task_submissions s WHERE s.task_id = task.id) AS submissionCount,
               task.created_by AS assignedById, creator.email AS assignedByEmail,
               creator.role AS assignedByRole,
               COALESCE(creator_emp.full_name, CASE creator.role WHEN 'ceo' THEN 'HR' WHEN 'hr' THEN 'HR' ELSE 'Team Lead' END) AS assignedByName
        FROM team_tasks task
        LEFT JOIN teams team ON team.id = task.team_id
        LEFT JOIN team_projects proj ON proj.id = task.project_id
        JOIN employees assignee ON assignee.id = task.assigned_to
        JOIN users assignee_user ON assignee_user.id = assignee.user_id AND assignee_user.active = 1
        JOIN users creator ON creator.id = task.created_by
        LEFT JOIN employees creator_emp ON creator_emp.user_id = creator.id
      `;
      const taskOrderClause = `
        ORDER BY CASE WHEN task.status = 'completed' THEN 1 ELSE 0 END,
                 CASE task.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                 CASE task.status WHEN 'blocked' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'assigned' THEN 2 ELSE 3 END,
                 task.due_date, task.id DESC
      `;
      if (url.searchParams.get("scope") === "mine") {
        requireRole(user, "team_lead", "employee");
        const employee = getEmployeeForUser(user);
        return { status: 200, body: hideOwnReviews(db.prepare(`
          ${taskSelect}
          WHERE task.assigned_to = ?
          ${taskOrderClause} LIMIT 200
        `).all(employee.id)) };
      }
      if (user.role === "ceo" || user.role === "hr") {
        return { status: 200, body: hideOwnReviews(db.prepare(`
          ${taskSelect}
          ${taskOrderClause} LIMIT 500
        `).all()) };
      }
      if (user.role === "team_lead") {
        const teamIds = getLeadTeamIds(user.employee_row_id, currentDateInZone(undefined, undefined, context));
        if (!teamIds.length) {
          return { status: 200, body: hideOwnReviews(db.prepare(`
            ${taskSelect}
            WHERE task.assigned_to = ?
            ${taskOrderClause} LIMIT 500
          `).all(user.employee_row_id)) };
        }
        return { status: 200, body: hideOwnReviews(db.prepare(`
          ${taskSelect}
          WHERE (task.team_id IN (${teamIds.map(() => "?").join(", ")}) OR task.assigned_to = ?)
          ${taskOrderClause} LIMIT 500
        `).all(...teamIds, user.employee_row_id)) };
      }
      const employee = getEmployeeForUser(user);
      return { status: 200, body: hideOwnReviews(db.prepare(`
        ${taskSelect}
        WHERE task.assigned_to = ?
        ${taskOrderClause} LIMIT 200
      `).all(employee.id)) };
    }
    if (method === "POST") {
      requireRole(user, "ceo", "hr", "team_lead");
      const title = requiredString(body.title, "Task title", 140, 3);
      const description = requiredString(body.description, "Task description", 2000, 1);
      const dueDate = validDate(body.dueDate, "Due date");
      const today = currentDateInZone(undefined, undefined, context);
      if (dueDate < today) fail(400, "Task due date must be today or later.");
      const priority = body.priority;
      if (!["low", "normal", "high", "urgent"].includes(priority)) fail(400, "Choose a valid task priority.");
      const assigneeId = requiredPositiveInteger(body.assigneeId, "Assignee ID");
      if (!Number.isSafeInteger(assigneeId) || assigneeId < 1) fail(400, "Choose a team member.");

      let taskTeamId = null;
      let member = null;
      if (user.role === "team_lead") {
        const teamIds = getLeadTeamIds(user.employee_row_id, dueDate);
        if (!teamIds.length) fail(403, "You can assign work only during an active Team Lead assignment.");
        member = db.prepare(`
          SELECT e.id, e.full_name AS name, u.id AS userId, assignment.team_id AS teamId
          FROM team_assignments assignment JOIN employees e ON e.id = assignment.employee_id
          JOIN users u ON u.id = e.user_id AND u.active = 1 AND u.restricted_at IS NULL
            AND u.role IN ('employee', 'team_lead')
          WHERE assignment.team_id IN (${teamIds.map(() => "?").join(", ")})
            AND assignment.employee_id = ? AND assignment.assignment_role = 'member'
            AND assignment.start_date <= ? AND assignment.end_date >= ?
            AND e.archived_at IS NULL
        `).get(...teamIds, assigneeId, dueDate, dueDate);
        if (!member) fail(403, "Choose an active employee on your assigned team.");
        taskTeamId = Number(member.teamId);
      } else {
        member = db.prepare(`
          SELECT e.id, e.full_name AS name,
                 COALESCE((SELECT assignment.team_id FROM team_assignments assignment
                   WHERE assignment.employee_id = e.id AND assignment.start_date <= ? AND assignment.end_date >= ?
                   ORDER BY assignment.start_date DESC, assignment.team_id LIMIT 1), e.team_id) AS teamId,
                 u.id AS userId
          FROM employees e
          JOIN users u ON u.id = e.user_id AND u.active = 1 AND u.role IN ('employee', 'team_lead', 'hr')
          WHERE e.id = ?
        `).get(dueDate, dueDate, assigneeId);
        if (!member) fail(404, "Choose an active team member.");
        taskTeamId = member.teamId ?? null;
      }

      let projectId = null;
      if (body.projectId !== undefined && body.projectId !== null && body.projectId !== "") {
        const parsedProjectId = requiredPositiveInteger(body.projectId, "Project ID");
        const projectRow = db.prepare("SELECT id, team_id AS teamId FROM team_projects WHERE id = ?").get(parsedProjectId);
        if (!projectRow) fail(404, "Selected project was not found.");
        if (user.role === "team_lead" && projectRow.teamId && projectRow.teamId !== taskTeamId) {
          fail(403, "Selected project belongs to another team.");
        }
        projectId = projectRow.id;
      }

      const taskId = withTransaction(() => {
        const result = db.prepare(`INSERT INTO team_tasks(team_id, project_id, title, description, priority, due_date, assigned_to, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(taskTeamId, projectId, title, description, priority, dueDate, member.id, user.user_id);
        if (projectId) syncProjectStatus(projectId);
        notifyUser(member.userId, "task", "New team task assigned", `${title} is due ${dueDate}. Open Team Work to view the details.`);
        if (user.role === "team_lead" && taskTeamId) {
          const fellowMembers = db.prepare(`
            SELECT DISTINCT u.id
            FROM team_members tm
            JOIN employees e ON e.id = tm.employee_id
            JOIN users u ON u.id = e.user_id AND u.active = 1
            WHERE tm.team_id = ? AND u.id != ? AND u.id != ?
          `).all(taskTeamId, user.user_id, member.userId);
          for (const fellow of fellowMembers) {
            notifyUser(fellow.id, "task", "Team task update", `${title} was assigned to ${member.name} (due ${dueDate}).`);
          }
        }
        audit(user.user_id, "team_task.created", "team_task", result.lastInsertRowid);
        return Number(result.lastInsertRowid);
      });
      publishRealtimeUpdate(["tasks", "projects", "dashboard"]);
      return { status: 201, body: { ok: true, id: taskId } };
    }
  }
  const taskSubmissionsDownload = path.match(/^\/api\/tasks\/(\d+)\/submissions\/(\d+)\/download$/);
  if (method === "GET" && taskSubmissionsDownload) {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr", "team_lead", "employee");
    const taskId = requiredPositiveInteger(taskSubmissionsDownload[1], "Task ID");
    const subId = requiredPositiveInteger(taskSubmissionsDownload[2], "Submission ID");
    const task = db.prepare("SELECT id, team_id AS teamId, assigned_to AS assigneeId FROM team_tasks WHERE id = ?").get(taskId);
    if (!task) fail(404, "Task not found.");
    if (user.role === "employee") {
      const employee = getEmployeeForUser(user);
      if (employee.id !== task.assigneeId) fail(403, "You can access deliverables only for tasks assigned to you.");
    } else if (user.role === "team_lead") {
      const teamIds = getLeadTeamIds(user.employee_row_id);
      if (task.assigneeId !== user.employee_row_id && !teamIds.includes(Number(task.teamId))) {
        fail(403, "This task is outside your assigned team.");
      }
    }
    const row = db.prepare(`
      SELECT id, file_name AS fileName, relative_path AS relativePath, mime_type AS mimeType, data_url AS dataUrl
      FROM team_task_submissions WHERE id = ? AND task_id = ?
    `).get(subId, taskId);
    if (!row) fail(404, "Deliverable file not found.");
    return { status: 200, body: row };
  }
  const taskSubmissionsAction = path.match(/^\/api\/tasks\/(\d+)\/submissions$/);
  if (taskSubmissionsAction) {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr", "team_lead", "employee");
    const taskId = requiredPositiveInteger(taskSubmissionsAction[1], "Task ID");
    const task = db.prepare("SELECT id, team_id AS teamId, assigned_to AS assigneeId, title, due_date AS dueDate, created_by AS createdBy FROM team_tasks WHERE id = ?").get(taskId);
    if (!task) fail(404, "Task not found.");
    if (user.role === "employee") {
      const employee = getEmployeeForUser(user);
      if (employee.id !== task.assigneeId) fail(403, "You can access deliverables only for tasks assigned to you.");
    } else if (user.role === "team_lead") {
      const teamIds = getLeadTeamIds(user.employee_row_id);
      if (task.assigneeId !== user.employee_row_id && !teamIds.includes(Number(task.teamId))) {
        fail(403, "This task is outside your assigned team.");
      }
    }
    if (method === "GET") {
      const rows = db.prepare(`
        SELECT s.id, s.file_name AS fileName, s.relative_path AS relativePath, s.mime_type AS mimeType,
               s.size_bytes AS sizeBytes, s.note, s.created_at AS createdAt, e.full_name AS submittedByName
        FROM team_task_submissions s
        JOIN employees e ON e.id = s.submitted_by
        WHERE s.task_id = ?
        ORDER BY s.id DESC LIMIT 200
      `).all(taskId);
      return { status: 200, body: rows };
    }
    if (method === "POST") {
      const employee = getEmployeeForUser(user);
      if (employee.id !== task.assigneeId) fail(403, "Only the assigned member can submit deliverables for this task.");
      const files = Array.isArray(body.files) ? body.files : [];
      if (files.length === 0 || files.length > 25) fail(400, "Upload between 1 and 25 files at a time.");
      const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
      const now = timestamp();
      const insertedIds = withTransaction(() => {
        const ids = [];
        const insertStmt = db.prepare(`
          INSERT INTO team_task_submissions (task_id, submitted_by, relative_path, file_name, mime_type, size_bytes, data_url, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const item of files) {
          if (!item || typeof item !== "object") fail(400, "Invalid file submission entry.");
          const fileName = requiredString(item.fileName, "File name", 180, 1);
          const relativePath = typeof item.relativePath === "string" && item.relativePath.trim()
            ? item.relativePath.trim().slice(0, 320).replace(/^\/+/, "")
            : fileName;
          const mimeType = typeof item.mimeType === "string" && item.mimeType.trim()
            ? item.mimeType.trim().slice(0, 120)
            : "application/octet-stream";
          const dataUrl = typeof item.dataUrl === "string" ? item.dataUrl : "";
          if (!dataUrl.startsWith("data:") || !dataUrl.includes(";base64,")) {
            fail(400, `File "${fileName}" must be encoded as a valid base64 data URL.`);
          }
          const base64Part = dataUrl.split(";base64,")[1] || "";
          const sizeBytes = Buffer.byteLength(base64Part, "base64");
          if (sizeBytes <= 0 || sizeBytes > 4 * 1024 * 1024) {
            fail(400, `File "${fileName}" exceeds the 4 MB per-file limit.`);
          }
          const info = insertStmt.run(task.id, employee.id, relativePath, fileName, mimeType, sizeBytes, dataUrl, note, now);
          ids.push(Number(info.lastInsertRowid));
        }
        db.prepare(`
          UPDATE team_tasks
          SET status = 'completed', completed_at = ?, employee_submitted_at = ?,
              tl_reaction = NULL, tl_points = NULL, tl_review_note = NULL,
              tl_reviewed_by = NULL, tl_reviewed_at = NULL,
              admin_points = NULL, admin_review_note = NULL, admin_reviewed_by = NULL, admin_reviewed_at = NULL,
              admin_reaction = NULL,
              verified_score = NULL, verified_by = NULL, verified_at = NULL, updated_at = ?
          WHERE id = ?
        `).run(now, now, now, task.id);
        if (task.projectId) syncProjectStatus(task.projectId);
        audit(user.user_id, "team_task.deliverables_uploaded", "team_task", task.id, { count: files.length });
        if (task.createdBy && task.createdBy !== user.user_id) {
          notifyUser(task.createdBy, "task", "Assignment deliverable uploaded", `${employee.full_name} uploaded ${files.length} file(s) for "${task.title}".`);
        }
        if (task.teamId) {
          const leads = db.prepare(`
            SELECT DISTINCT account.id
            FROM team_assignments assignment
            JOIN employees lead ON lead.id = assignment.employee_id
            JOIN users account ON account.id = lead.user_id AND account.active = 1
            WHERE assignment.team_id = ? AND assignment.assignment_role = 'lead'
              AND assignment.start_date <= ? AND assignment.end_date >= ?
            UNION
            SELECT account.id
            FROM team_lead_coverage coverage
            JOIN employees lead ON lead.id = coverage.employee_id
            JOIN users account ON account.id = lead.user_id AND account.active = 1
            WHERE coverage.team_id = ? AND coverage.coverage_date = ?
          `).all(task.teamId, task.dueDate, task.dueDate, task.teamId, task.dueDate);
          for (const lead of leads) {
            if (lead.id !== user.user_id && lead.id !== task.createdBy) {
              notifyUser(lead.id, "task", "Employee work submitted", `${employee.full_name} submitted work for "${task.title}". Review it in Team Work.`);
            }
          }
        }
        const admins = db.prepare("SELECT id FROM users WHERE role IN ('ceo', 'hr') AND active = 1 AND restricted_at IS NULL").all();
        for (const admin of admins) {
          if (admin.id !== user.user_id && admin.id !== task.createdBy) {
            notifyUser(admin.id, "task", "Employee work submitted", `${employee.full_name} submitted work for "${task.title}". Review it in Team Work.`, employee.id);
          }
        }
        return ids;
      });
      publishRealtimeUpdate(["tasks", "projects", "dashboard"]);
      return { status: 201, body: { ok: true, count: insertedIds.length } };
    }
  }
  const taskStatusAction = path.match(/^\/api\/tasks\/(\d+)\/status$/);
  if (method === "POST" && taskStatusAction) {
    const user = requireUser(context);
    requireRole(user, "ceo", "hr", "team_lead", "employee");
    const status = body.status;
    if (!["assigned", "in_progress", "blocked", "completed"].includes(status)) fail(400, "Choose a valid task status.");
    const taskId = requiredPositiveInteger(taskStatusAction[1], "Task ID");
    const task = db.prepare("SELECT id, team_id AS teamId, project_id AS projectId, assigned_to AS assigneeId, title, due_date AS dueDate, created_by AS createdBy FROM team_tasks WHERE id = ?").get(taskId);
    if (!task) fail(404, "Task not found.");
    if (status === "completed" && user.role !== "employee" &&
        !(user.role === "team_lead" && task.assigneeId === user.employee_row_id)) {
      fail(400, "Only the assigned employee or Team Lead can submit work for review.");
    }
    if (user.role === "employee") {
      const employee = getEmployeeForUser(user);
      if (employee.id !== task.assigneeId) fail(403, "You can update only tasks assigned to you.");
    } else if (user.role === "team_lead") {
      const teamIds = getLeadTeamIds(user.employee_row_id);
      if (task.assigneeId !== user.employee_row_id && !teamIds.includes(Number(task.teamId))) {
        fail(403, "This task is outside your assigned team.");
      }
    }
    const now = timestamp();
    const completedAt = status === "completed" ? now : null;
    withTransaction(() => {
      if ((user.role === "employee" || user.role === "team_lead") && status === "completed") {
        db.prepare(`
          UPDATE team_tasks
          SET status = ?, updated_at = ?, completed_at = ?, employee_submitted_at = ?,
              tl_reaction = NULL, tl_points = NULL, tl_review_note = NULL,
              tl_reviewed_by = NULL, tl_reviewed_at = NULL,
              admin_points = NULL, admin_review_note = NULL, admin_reviewed_by = NULL, admin_reviewed_at = NULL,
              admin_reaction = NULL,
              verified_score = NULL, verified_by = NULL, verified_at = ?
          WHERE id = ?
        `).run(status, now, completedAt, now, null, task.id);
      } else {
        db.prepare("UPDATE team_tasks SET status = ?, updated_at = ?, completed_at = ? WHERE id = ?")
          .run(status, now, completedAt, task.id);
      }
      if (task.projectId) syncProjectStatus(task.projectId);
      audit(user.user_id, "team_task.status_updated", "team_task", task.id);
      const creator = db.prepare("SELECT created_by FROM team_tasks WHERE id = ?").get(task.id);
      if (creator && creator.created_by !== user.user_id) {
        notifyUser(
          creator.created_by,
          "task",
          status === "completed" ? "Employee work submitted" : "Team task updated",
          status === "completed"
            ? `Work for "${task.title}" was submitted and is waiting for review.`
            : `${task.title} was marked ${status.replace("_", " ")}.`,
            user.employee_row_id ?? null,
        );
      }
      if (status === "completed") {
        const admins = db.prepare("SELECT id FROM users WHERE role IN ('ceo', 'hr') AND active = 1 AND restricted_at IS NULL").all();
        for (const admin of admins) {
            if (admin.id !== user.user_id && admin.id !== task.createdBy) {
              notifyUser(admin.id, "task", "Work submitted for review", `"${task.title}" was submitted and is waiting for review.`, user.employee_row_id ?? null);
            }
        }
        if (task.teamId) {
            const leads = db.prepare(`
              SELECT DISTINCT account.id
              FROM team_assignments assignment
              JOIN employees lead ON lead.id = assignment.employee_id
              JOIN users account ON account.id = lead.user_id AND account.active = 1 AND account.restricted_at IS NULL
              WHERE assignment.team_id = ? AND assignment.assignment_role = 'lead'
                AND assignment.start_date <= ? AND assignment.end_date >= ?
              UNION
              SELECT account.id
              FROM team_lead_coverage coverage
              JOIN employees lead ON lead.id = coverage.employee_id
              JOIN users account ON account.id = lead.user_id AND account.active = 1 AND account.restricted_at IS NULL
              WHERE coverage.team_id = ? AND coverage.coverage_date = ?
            `).all(task.teamId, task.dueDate, task.dueDate, task.teamId, task.dueDate);
            for (const lead of leads) {
              if (lead.id !== user.user_id && lead.id !== task.createdBy) {
                notifyUser(lead.id, "task", "Work submitted for review", `"${task.title}" was submitted and is waiting for review.`, user.employee_row_id ?? null);
              }
            }
        }
      }
    });
    publishRealtimeUpdate(["tasks", "projects", "dashboard"]);
    return { status: 200, body: { ok: true, status } };
  }
  if (method === "GET" && path === "/api/account/settings") {
    const user = requireUser(context);
    const company = settingsObject();
    let prefs = {};
    try {
      const saved = getSetting(`user_prefs_${user.user_id}`);
      if (saved) prefs = JSON.parse(saved);
    } catch {
      prefs = {};
    }
    const teamMemberCount = user.team_id
      ? db.prepare("SELECT COUNT(*) AS count FROM employees e JOIN users u ON u.id = e.user_id AND u.active = 1 WHERE e.team_id = ?").get(user.team_id).count
      : 0;
    return {
      status: 200,
      body: {
        preferences: {
          notifyLeaveRequests: prefs.notifyLeaveRequests !== false,
          notifyTaskUpdates: prefs.notifyTaskUpdates !== false,
          workdayReminder: prefs.workdayReminder !== false,
          compactMode: Boolean(prefs.compactMode),
          defaultChartPeriod: ["daily", "weekly", "monthly"].includes(prefs.defaultChartPeriod)
            ? prefs.defaultChartPeriod
            : "daily",
        },
        workspace: {
          role: user.role,
          employeeId: user.employee_id || null,
          name: user.full_name || user.email,
          email: user.email,
          team: user.team || null,
          teamMemberCount,
          branch: company.company_branch || "Head Office",
          timezone: company.timezone || "Asia/Kolkata",
          expectedHours: ATTENDANCE_TARGET_MINUTES / 60,
          attendancePolicyConfirmed: company.attendance_policy_confirmed === "true",
        },
      },
    };
  }
  if (method === "POST" && path === "/api/account/settings") {
    const user = requireUser(context);
    const nextPrefs = {
      notifyLeaveRequests: Boolean(body.notifyLeaveRequests),
      notifyTaskUpdates: Boolean(body.notifyTaskUpdates),
      workdayReminder: Boolean(body.workdayReminder),
      compactMode: Boolean(body.compactMode),
      defaultChartPeriod: ["daily", "weekly", "monthly"].includes(body.defaultChartPeriod)
        ? body.defaultChartPeriod
        : "daily",
    };
    withTransaction(() => {
      setSetting(`user_prefs_${user.user_id}`, JSON.stringify(nextPrefs));
      audit(user.user_id, "account.preferences_updated", "company_settings", `user_${user.user_id}`);
    });
    return { status: 200, body: { ok: true, preferences: nextPrefs, message: "Workspace preferences saved." } };
  }
  if (method === "POST" && path === "/api/auth/change-password") {
    const user = requireUser(context);
    rateLimit(req, `change-password:${user.user_id}`, 10, 15 * 60 * 1000);
    const currentPassword = requiredString(body.currentPassword, "Current password", 256, 1);
    const newPassword = requiredString(body.newPassword, "New password", 256, 12);
    if (!/[A-Z]/.test(newPassword)) fail(400, "New password must include at least one capital letter (A-Z).");
    if (!/[0-9]/.test(newPassword)) fail(400, "New password must include at least one number (0-9).");
    if (!/[^A-Za-z0-9]/.test(newPassword)) fail(400, "New password must include at least one special character (!@#$%^&*...).");
    const row = db.prepare(`
      SELECT u.id, u.email, u.password_hash, e.full_name AS fullName
      FROM users u
      LEFT JOIN employees e ON e.user_id = u.id
      WHERE u.id = ? AND u.active = 1
    `).get(user.user_id);
    if (!row || !row.password_hash || !verifyPassword(currentPassword, row.password_hash)) {
      fail(401, "Current password is incorrect.");
    }
    if (currentPassword === newPassword) fail(400, "Choose a new password that differs from your current password.");

    const rawCode = typeof body.verificationCode === "string" ? body.verificationCode.trim() : "";
    if (!rawCode) {
      const mailConfig = mailProviderConfiguration();
      if (!mailConfig.configured) {
        fail(400, "Email delivery is not configured on the server yet, so the 4-digit verification code cannot be sent.");
      }
      const code = String(randomInt(0, 10000)).padStart(4, "0");
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      const newPasswordHash = hashPassword(newPassword);
      withTransaction(() => {
        db.prepare(`
          INSERT INTO password_change_challenges(user_id, code_hash, new_password_hash, attempts, expires_at)
          VALUES (?, ?, ?, 0, ?)
          ON CONFLICT(user_id) DO UPDATE SET
            code_hash = excluded.code_hash,
            new_password_hash = excluded.new_password_hash,
            attempts = 0,
            expires_at = excluded.expires_at,
            created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        `).run(user.user_id, hash(code), newPasswordHash, expiresAt);
      });
      const mail = passwordChangeCodeEmail({
        name: row.fullName || row.email.split("@")[0],
        code,
        expiryMinutes: 10,
        appUrl: appUrl.origin,
        logoUrl: resolvedCompanyLogoUrl(),
      });
      const outboxId = queueEmailMessage(row.email, mail.subject, mail.text, mail.html, {
        kind: "password_change_code",
        fullName: row.fullName || user.role.toUpperCase(),
      });
      let sent = false;
      let browserRelay = null;
      if (outboxId) {
        const delivered = await deliverOutboxMessageDetailed(outboxId);
        const outboxRow = db.prepare("SELECT status, last_error FROM email_outbox WHERE id = ?").get(outboxId);
        sent = delivered.sent || outboxRow?.status === "sent";
        browserRelay = delivered.browserRelay;
        if (!sent && !browserRelay) {
          fail(502, outboxRow?.last_error || "Could not send the 4-digit verification email.");
        }
      }
      const [localPart = "", domainPart = ""] = row.email.split("@");
      const maskedLocal = localPart.length <= 2 ? `${localPart[0] || "*"}*` : `${localPart.slice(0, 2)}***${localPart.slice(-1)}`;
      const maskedEmail = domainPart ? `${maskedLocal}@${domainPart}` : row.email;
      return {
        status: 200,
        body: {
          ok: true,
          verificationRequired: true,
          maskedEmail,
          expiresInMinutes: 10,
          emailSent: sent,
          browserRelay,
          message: sent
            ? `A 4-digit verification code was sent to ${maskedEmail}. Enter it below to finish updating your password.`
            : `Complete sending the 4-digit verification code to ${maskedEmail}, then enter it below.`,
        },
      };
    }

    if (!/^\d{4}$/.test(rawCode)) {
      fail(400, "Enter the 4-digit verification code from your email.");
    }
    const challenge = db.prepare(`
      SELECT user_id, code_hash, new_password_hash, attempts, expires_at
      FROM password_change_challenges
      WHERE user_id = ?
    `).get(user.user_id);
    if (!challenge || challenge.expires_at <= timestamp()) {
      db.prepare("DELETE FROM password_change_challenges WHERE user_id = ?").run(user.user_id);
      fail(400, "Verification code expired or was not requested. Submit your password again to get a new 4-digit code.");
    }
    if (challenge.attempts >= 5) {
      db.prepare("DELETE FROM password_change_challenges WHERE user_id = ?").run(user.user_id);
      fail(429, "Too many incorrect codes. Request a new 4-digit verification code.");
    }
    if (!timingSafeHashEqual(challenge.code_hash, hash(rawCode))) {
      db.prepare("UPDATE password_change_challenges SET attempts = attempts + 1 WHERE user_id = ?").run(user.user_id);
      fail(401, "Incorrect 4-digit verification code.");
    }
    if (!verifyPassword(newPassword, challenge.new_password_hash)) {
      fail(400, "New password changed after requesting the code. Request a new 4-digit verification code.");
    }

    withTransaction(() => {
      db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(challenge.new_password_hash, user.user_id);
      db.prepare("DELETE FROM password_change_challenges WHERE user_id = ?").run(user.user_id);
      if (user.role === "ceo") {
        clearBootstrapPasswordPending(db);
      }
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.user_id);
      audit(user.user_id, "auth.password_changed", "user", user.user_id);
    });
    const session = makeSession(res, user.user_id);
    return { status: 200, body: { ok: true, mustChangePassword: false, message: "Password updated successfully.", csrfToken: session.csrf } };
  }
  if (method === "GET" && path === "/api/settings") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const activeMail = mailProviderConfiguration();
    const mailConfig = activeMail.smtp;
    const dbSmtp = readDbSmtpSettings();
    const dbEmailJs = readDbEmailJsSettings();
    const envSmtp = mailConfig.source === "env";
    const envEmailJs = activeMail.emailjs.source === "env";
    return { status: 200, body: {
      settings: settingsObject(),
      emailConfigured: activeMail.configured,
      mailProvider: activeMail.provider,
      ceoNotificationConfigured: Boolean(ceoNotificationEmailAddress()),
      pendingEmails: db.prepare("SELECT COUNT(*) AS count FROM email_outbox WHERE status IN ('pending', 'sending')").get().count,
      failedEmails: db.prepare("SELECT COUNT(*) AS count FROM email_outbox WHERE status = 'failed'").get().count,
      smtpConfig: {
        source: mailConfig.source || "none",
        host: envSmtp ? (process.env.SMTP_HOST?.trim() || "") : dbSmtp.host,
        port: envSmtp ? (process.env.SMTP_PORT?.trim() || "587") : (dbSmtp.port || "587"),
        secure: envSmtp ? process.env.SMTP_SECURE === "true" : dbSmtp.secure,
        user: envSmtp ? (process.env.SMTP_USER?.trim() || "") : dbSmtp.user,
        from: envSmtp ? (process.env.SMTP_FROM?.trim() || "") : dbSmtp.from,
        hasPassword: envSmtp ? Boolean(process.env.SMTP_PASSWORD) : dbSmtp.hasPassword,
        ceoNotificationEmail: ceoNotificationEmailAddress(),
      },
      resendConfig: {
        source: activeMail.resend.source || "none",
        configured: activeMail.resend.configured,
        fromEmail: activeMail.resend.fromEmail,
        fromName: activeMail.resend.fromName,
      },
      emailjsConfig: {
        source: activeMail.emailjs.source || "none",
        configured: activeMail.emailjs.configured,
        serviceId: envEmailJs ? (process.env.EMAILJS_SERVICE_ID?.trim() || "") : dbEmailJs.serviceId,
        templateId: envEmailJs ? (process.env.EMAILJS_TEMPLATE_ID?.trim() || "") : dbEmailJs.templateId,
        publicKey: envEmailJs ? (process.env.EMAILJS_PUBLIC_KEY?.trim() || "") : dbEmailJs.publicKey,
        hasPrivateKey: envEmailJs ? Boolean(process.env.EMAILJS_PRIVATE_KEY) : dbEmailJs.hasPrivateKey,
        fromName: envEmailJs ? (process.env.EMAILJS_FROM_NAME?.trim() || "MetaMinds Pvt. Ltd.") : dbEmailJs.fromName,
        fromEmail: activeMail.emailjs.fromEmail,
        replyTo: activeMail.emailjs.replyTo,
        logoUrl: envEmailJs ? (process.env.COMPANY_LOGO_URL?.trim() || process.env.EMAILJS_LOGO_URL?.trim() || "") : dbEmailJs.logoUrl,
      },
      // payrollConfigured: false,
    } };
  }
  if (method === "POST" && path === "/api/settings") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const allowed = new Set(["timezone", "attendance_policy_confirmed", "company_branch"]);
    withTransaction(() => {
    for (const [key, value] of Object.entries(body)) {
      if (!allowed.has(key) || typeof value !== "string") fail(400, "Settings contain an unsupported or invalid value.");
      const sanitized = value.trim();
      if (key === "company_branch") {
        if (sanitized.length > 80) fail(400, "Company branch name must be 80 characters or fewer.");
      } else if (key === "timezone") {
        try {
          new Intl.DateTimeFormat("en-US", { timeZone: sanitized });
        } catch {
          fail(400, "Timezone must be a supported IANA timezone.");
        }
      } else if (key === "attendance_policy_confirmed" && !["true", "false"].includes(sanitized)) {
        fail(400, "Attendance policy confirmation must be true or false.");
      }
      setSetting(key, sanitized);
    }
    const currentBeforeConfirm = settingsObject();
    const confirmed = ("attendance_policy_confirmed" in body
      ? body.attendance_policy_confirmed
      : currentBeforeConfirm.attendance_policy_confirmed) === "true";
    if (confirmed) {
      const current = settingsObject();
      if (!current.timezone) fail(400, "Choose the company timezone before confirming attendance policy.");
    }
    setSetting("expected_working_minutes", confirmed ? String(ATTENDANCE_TARGET_MINUTES) : "");
    setSetting("attendance_policy_confirmed", confirmed ? "true" : "false");
    audit(user.user_id, "company.settings_updated", "company_settings", "attendance_policy");
    });
    return { status: 200, body: { settings: settingsObject() } };
  }
  if (method === "POST" && path === "/api/settings/email/provider") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const requested = typeof body.provider === "string" ? body.provider.trim().toLowerCase() : "";
    if (!["smtp", "emailjs", "resend", "auto"].includes(requested)) {
      fail(400, "Select a valid email provider: Resend, EmailJS, Official Company SMTP, or Automatic.");
    }
    const environmentPreference = (process.env.MAIL_PROVIDER || "").trim().toLowerCase();
    if (environmentPreference && requested !== environmentPreference) {
      fail(409, `Mail delivery is controlled by MAIL_PROVIDER=${environmentPreference} in the server environment.`);
    }
    if (requested === "emailjs" && !emailJsConfiguration().configured) {
      fail(400, "Configure EmailJS Service ID, Template ID, Public Key, and Private Key before activating mail delivery.");
    }
    if (requested === "smtp" && !smtpConfiguration().configured) {
      fail(400, "Save verified company SMTP credentials before activating Official SMTP.");
    }
    if (requested === "resend" && !resendConfiguration().configured) {
      fail(400, "Configure Resend API credentials and a verified sender before activating Resend.");
    }
    withTransaction(() => {
      setSetting("mail_provider", requested);
      audit(user.user_id, "email.provider_switched", "company_settings", requested);
    });
    const resolved = mailProviderConfiguration();
    if (resolved.configured) await drainOutbox();
    return {
      status: 200,
      body: {
        ok: true,
        mailProvider: resolved.provider,
        emailConfigured: resolved.configured,
        message: requested === "auto"
          ? `Automatic mail delivery selected (${resolved.provider}).`
          : `Switched active mail delivery to ${resolved.provider}.`,
      },
    };
  }
  if (method === "POST" && path === "/api/settings/email/emailjs") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    if (body.clear === true) {
      withTransaction(() => {
        for (const k of ["emailjs_service_id", "emailjs_template_id", "emailjs_public_key", "emailjs_private_key_enc", "emailjs_from_name", "emailjs_from_email", "emailjs_reply_to", "emailjs_logo_url"]) {
          db.prepare("DELETE FROM company_settings WHERE key = ?").run(k);
        }
        if ((getSetting("mail_provider") || "") === "emailjs") {
          db.prepare("DELETE FROM company_settings WHERE key = 'mail_provider'").run();
        }
        audit(user.user_id, "email.emailjs_cleared", "company_settings", "emailjs");
      });
      const resolved = mailProviderConfiguration();
      return { status: 200, body: { ok: true, emailConfigured: resolved.configured, mailProvider: resolved.provider } };
    }
    const serviceId = requiredString(body.serviceId, "EmailJS Service ID", 120, 3);
    const templateId = requiredString(body.templateId, "EmailJS Template ID", 120, 3);
    const publicKey = requiredString(body.publicKey, "EmailJS Public Key", 120, 4);
    const privateKeyInput = typeof body.privateKey === "string" ? body.privateKey.trim().slice(0, 200) : "";
    const fromName = typeof body.fromName === "string" && body.fromName.trim()
      ? body.fromName.trim().slice(0, 120)
      : "MetaMinds Pvt. Ltd.";
    const fromEmail = body.fromEmail === undefined
      ? COMPANY_SUPPORT_EMAIL
      : getVerifiedEmail(body.fromEmail);
    const replyTo = body.replyTo === undefined
      ? fromEmail
      : getVerifiedEmail(body.replyTo);
    const rawLogoUrl = typeof body.logoUrl === "string" ? body.logoUrl.trim().slice(0, 500) : "";
    if (rawLogoUrl && !/^https:\/\/.+/i.test(rawLogoUrl)) {
      fail(400, "Company Logo URL must start with https:// so email clients can load it safely.");
    }
    const existingEmailJs = readDbEmailJsSettings();
    const effectivePrivateKey = privateKeyInput ? privateKeyInput : existingEmailJs.privateKey;
    if (!effectivePrivateKey) {
      fail(400, "EmailJS Private Key is required so invitations, verification codes, and notifications can send automatically.");
    }
    withTransaction(() => {
      setSetting("emailjs_service_id", serviceId);
      setSetting("emailjs_template_id", templateId);
      setSetting("emailjs_public_key", publicKey);
      setSetting("emailjs_private_key_enc", effectivePrivateKey ? encryptPayload({ privateKey: effectivePrivateKey }) : "");
      setSetting("emailjs_from_name", fromName);
      setSetting("emailjs_from_email", fromEmail);
      setSetting("emailjs_reply_to", replyTo);
      setSetting("emailjs_logo_url", rawLogoUrl);
      setSetting("mail_provider", "emailjs");
      audit(user.user_id, "email.emailjs_configured", "company_settings", "emailjs");
    });
    await drainOutbox();
    return {
      status: 200,
      body: {
        ok: true,
        emailConfigured: true,
        mailProvider: "emailjs",
        message: `EmailJS configuration saved and activated for outgoing emails from ${fromEmail}.`,
      },
    };
  }
  if (method === "POST" && path === "/api/settings/email/outbox-sent") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const outboxId = requiredPositiveInteger(body.outboxId, "Outbox ID");
    const updated = db.prepare("UPDATE email_outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE id = ?")
      .run(timestamp(), outboxId);
    return { status: 200, body: { ok: updated.changes > 0 } };
  }
  if (method === "POST" && path === "/api/settings/email/retry") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const mailConfiguration = mailProviderConfiguration();
    if (!mailConfiguration.configured) fail(503, mailConfiguration.message);
    const result = db.prepare("UPDATE email_outbox SET status = 'pending', attempts = 0, last_error = NULL WHERE status = 'failed'").run();
    await drainOutbox();
    audit(user.user_id, "email.failed_messages_retried", "email_outbox", result.changes);
    const pendingEmails = db.prepare("SELECT COUNT(*) AS count FROM email_outbox WHERE status IN ('pending', 'sending')").get().count;
    const failedEmails = db.prepare("SELECT COUNT(*) AS count FROM email_outbox WHERE status = 'failed'").get().count;
    return { status: 200, body: { queued: result.changes, pendingEmails, failedEmails } };
  }
  if (method === "POST" && path === "/api/settings/email/test") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const mailConfiguration = mailProviderConfiguration();
    if (!mailConfiguration.configured) fail(503, mailConfiguration.message);
    const targetRecipient = typeof body.recipient === "string" && body.recipient.trim()
      ? getVerifiedEmail(body.recipient)
      : (mailConfiguration.provider === "emailjs" && mailConfiguration.emailjs.fromEmail) || ceoNotificationEmailAddress() || user.email;
    const testSubject = mailConfiguration.provider === "smtp"
      ? "MetaMinds Pvt. Ltd. | SMTP Test Email"
      : "MetaMinds Pvt. Ltd. | Mail Delivery Test";
    const testBody = `This is a live mail verification message from MetaMinds People Portal (${employeePortalUrl}) using ${mailConfiguration.provider.toUpperCase()}. Registration invitations, verification codes, approval notifications, and password resets are ready to send.`;

    const testMail = portalNoticeEmail({
      heading: testSubject,
      preheader: "Mail delivery verification test from MetaMinds People Portal",
      message: testBody,
      ctaLabel: "Open MetaMinds Portal",
      ctaUrl: employeePortalUrl,
      appUrl: appUrl.origin,
      logoUrl: resolvedCompanyLogoUrl(),
    });

    if (mailConfiguration.provider === "resend") {
      const sent = await sendViaResend(mailConfiguration.resend, {
        to: targetRecipient,
        subject: testSubject,
        text: testMail.text,
        html: testMail.html,
      });
      if (sent.ok) {
        audit(user.user_id, "email.test_sent", "email_outbox", user.user_id);
        return {
          status: 200,
          body: { ok: true, mailProvider: "resend", recipient: targetRecipient, message: `Resend test email sent successfully to ${targetRecipient}.` },
        };
      }
      fail(502, sent.userMessage);
    }

    if (mailConfiguration.provider === "emailjs") {
      const sent = await sendViaEmailJs(mailConfiguration.emailjs, {
        to: targetRecipient,
        toName: user.full_name || "HR",
        subject: testSubject,
        text: testMail.text,
        html: testMail.html,
      });
      if (sent.ok) {
        audit(user.user_id, "email.test_sent", "email_outbox", user.user_id);
        return {
          status: 200,
          body: { ok: true, mailProvider: "emailjs", recipient: targetRecipient, message: `EmailJS test sent successfully to ${targetRecipient}.` },
        };
      }
      if (sent.browserRequired) {
        return {
          status: 200,
          body: {
            ok: false,
            mailProvider: "emailjs",
            recipient: targetRecipient,
            browserRelay: {
              provider: "emailjs",
              outboxId: null,
              serviceId: mailConfiguration.emailjs.serviceId,
              templateId: mailConfiguration.emailjs.templateId,
              publicKey: mailConfiguration.emailjs.publicKey,
              templateParams: sent.templateParams,
            },
            message: "Completing EmailJS test from browser…",
          },
        };
      }
      fail(502, sent.userMessage);
    }

    try {
      await executeSmtpOperation(mailConfiguration.smtp, async (transport) => {
        await transport.verify();
        await transport.sendMail(
          prepareSmtpMailOptions({
            from: mailConfiguration.from,
            to: targetRecipient,
            subject: testSubject,
            text: testBody,
            html: testMail.html,
          }),
        );
      });
      audit(user.user_id, "email.test_sent", "email_outbox", user.user_id);
      return {
        status: 200,
        body: { ok: true, mailProvider: "smtp", recipient: targetRecipient, message: `Test email sent successfully to ${targetRecipient}.` },
      };
    } catch (error) {
      const { safeCode, userMessage } = classifySmtpFailure(error);
      console.error("SMTP test delivery failed", { error: safeCode });
      fail(502, userMessage);
    }
  }
  if (method === "POST" && path === "/api/settings/email/config") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    if (body.clear === true) {
      withTransaction(() => {
        for (const k of ["smtp_host", "smtp_port", "smtp_secure", "smtp_user", "smtp_from", "smtp_password_enc", "ceo_notification_email"]) {
          db.prepare("DELETE FROM company_settings WHERE key = ?").run(k);
        }
        if ((getSetting("mail_provider") || "") === "smtp") {
          db.prepare("DELETE FROM company_settings WHERE key = 'mail_provider'").run();
        }
        audit(user.user_id, "email.smtp_cleared", "company_settings", "smtp");
      });
      const resolved = mailProviderConfiguration();
      return { status: 200, body: { ok: true, emailConfigured: resolved.configured, mailProvider: resolved.provider } };
    }
    const hostInput = requiredString(body.host, "SMTP host", 180, 3);
    const portInput = String(body.port ?? "587").trim();
    const portNum = Number(portInput);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) fail(400, "SMTP port must be between 1 and 65535.");
    const secureInput = Boolean(body.secure);
    const fromInput = getVerifiedEmail(body.from);
    const userInput = typeof body.user === "string" ? body.user.trim().slice(0, 254) : "";
    const passwordInput = typeof body.password === "string" ? body.password : "";
    const ceoAlertInput = typeof body.ceoNotificationEmail === "string" && body.ceoNotificationEmail.trim()
      ? getVerifiedEmail(body.ceoNotificationEmail)
      : "";
    const existingDb = readDbSmtpSettings();
    const effectivePassword = passwordInput ? passwordInput : existingDb.password;
    if (Boolean(userInput) !== Boolean(effectivePassword)) {
      fail(400, "Enter both SMTP username/email and SMTP password (for Gmail, use a Google App Password).");
    }
    const candidateConfig = getSmtpConfiguration({
      ...process.env,
      SMTP_HOST: hostInput,
      SMTP_PORT: String(portNum),
      SMTP_SECURE: secureInput ? "true" : "false",
      SMTP_USER: userInput,
      SMTP_PASSWORD: effectivePassword,
      SMTP_FROM: fromInput,
    });
    if (!candidateConfig.configured) {
      fail(400, candidateConfig.message || "SMTP configuration is incomplete.");
    }
    try {
      await executeSmtpOperation(candidateConfig, async (transport) => {
        await transport.verify();
      });
    } catch (error) {
      const { safeCode, userMessage } = classifySmtpFailure(error);
      console.error("SMTP configuration verify failed", { error: safeCode });
      fail(400, userMessage);
    }
    withTransaction(() => {
      setSetting("smtp_host", hostInput);
      setSetting("smtp_port", String(portNum));
      setSetting("smtp_secure", candidateConfig.transport.secure ? "true" : "false");
      setSetting("smtp_user", userInput);
      setSetting("smtp_from", fromInput);
      setSetting("smtp_password_enc", effectivePassword ? encryptPayload({ password: effectivePassword }) : "");
      setSetting("ceo_notification_email", ceoAlertInput);
      setSetting("mail_provider", "smtp");
      audit(user.user_id, "email.smtp_configured", "company_settings", "smtp");
    });
    await drainOutbox();
    return {
      status: 200,
      body: {
        ok: true,
        emailConfigured: true,
        mailProvider: "smtp",
        message: "Official SMTP verified and saved. Registration invitations, verification codes, and notifications are active.",
      },
    };
  }
  function computePayrollSnapshot(requestedPeriod, scopedEmployeeId = null) {
    if (!/^\d{4}-\d{2}$/.test(requestedPeriod)) fail(400, "Choose a valid YYYY-MM payroll month.");
    const [yearStr, monthStr] = requestedPeriod.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    if (month < 1 || month > 12) fail(400, "Choose a valid payroll month.");
    const monthStart = `${requestedPeriod}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthEnd = `${requestedPeriod}-${String(lastDay).padStart(2, "0")}`;
    const today = currentDateInZone();

    const holidaysSet = new Set(db.prepare("SELECT holiday_date FROM company_holidays").all().map((r) => r.holiday_date));
    const totalWorkingDays = countWorkingDays(monthStart, monthEnd, holidaysSet);
    const elapsedEnd = monthEnd < today ? monthEnd : today;
    const elapsedWorkingDays = monthStart <= today ? countWorkingDays(monthStart, elapsedEnd, holidaysSet) : 0;

    const employees = scopedEmployeeId
      ? db.prepare(`
          SELECT e.id, e.employee_id AS employeeId, e.full_name AS name, e.position,
                 e.employment_type AS employmentType, d.name AS department,
                 e.photo_url AS photoUrl, u.email, u.role
          FROM employees e
          JOIN users u ON u.id = e.user_id
          LEFT JOIN departments d ON d.id = e.department_id
          WHERE e.id = ? AND u.restricted_at IS NULL AND e.archived_at IS NULL
        `).all(scopedEmployeeId)
      : db.prepare(`
          SELECT e.id, e.employee_id AS employeeId, e.full_name AS name, e.position,
                 e.employment_type AS employmentType, d.name AS department,
                 e.photo_url AS photoUrl, u.email, u.role
          FROM employees e
          JOIN users u ON u.id = e.user_id
          LEFT JOIN departments d ON d.id = e.department_id
          WHERE u.active = 1 AND u.restricted_at IS NULL AND e.archived_at IS NULL AND u.role != 'ceo'
          ORDER BY e.full_name
        `).all();

    const existingRun = db.prepare("SELECT * FROM payroll_runs WHERE period = ?").get(requestedPeriod);

    const items = employees.map((emp) => {
      const cfg = db.prepare("SELECT * FROM payroll_employee_configs WHERE employee_id = ?").get(emp.id);
      const adj = db.prepare("SELECT * FROM payroll_period_adjustments WHERE period = ? AND employee_id = ?").get(requestedPeriod, emp.id);

      const basic = Number(cfg?.basic_amount ?? 0);
      const hra = Number(cfg?.hra_amount ?? 0);
      const special = Number(cfg?.special_amount ?? 0);
      const gross = Number(cfg?.monthly_gross ?? (basic + hra + special));
      const salaryConfigured = gross > 0;
      const pfEnabled = Boolean(cfg?.pf_enabled);
      const ptEnabled = Boolean(cfg?.pt_enabled);
      const tdsPercent = Number(cfg?.tds_percent ?? 0);
      const bonus = Number(adj?.bonus_amount ?? 0);
      const otherDeduction = Number(adj?.other_deduction ?? 0);

      const attendanceStats = db.prepare(`
        SELECT COUNT(DISTINCT attendance_date) AS daysPresent,
               COALESCE(SUM(worked_minutes), 0) AS totalWorkedMinutes
        FROM attendance_records
        WHERE employee_id = ? AND attendance_date >= ? AND attendance_date <= ? AND (worked_minutes > 0 OR check_out IS NULL)
      `).get(emp.id, monthStart, monthEnd);

      const leaves = db.prepare(`
        SELECT start_date, end_date, pay_treatment, working_days_count
        FROM leave_requests
        WHERE employee_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?
      `).all(emp.id, monthEnd, monthStart);

      let paidLeaveDays = 0;
      let halfPayLeaveDays = 0;
      for (const l of leaves) {
        const spanStart = l.start_date < monthStart ? monthStart : l.start_date;
        const spanEnd = l.end_date > monthEnd ? monthEnd : l.end_date;
        const days = countWorkingDays(spanStart, spanEnd, holidaysSet);
        if (l.pay_treatment === "half_pay") halfPayLeaveDays += days;
        else if (l.pay_treatment !== "unpaid") paidLeaveDays += days;
      }

      const presentDays = Number(attendanceStats?.daysPresent ?? 0);
      const totalWorkedMinutes = Number(attendanceStats?.totalWorkedMinutes ?? 0);
      const payableSoFar = Math.min(elapsedWorkingDays, presentDays + paidLeaveDays + halfPayLeaveDays * 0.5);
      const unpaidDays = Math.max(0, elapsedWorkingDays - payableSoFar);
      const payableDays = Math.max(0, totalWorkingDays - unpaidDays);
      const dailyRate = totalWorkingDays > 0 && gross > 0 ? gross / totalWorkingDays : 0;
      const leaveDeduction = salaryConfigured ? Math.round(unpaidDays * dailyRate) : 0;

      const pf = salaryConfigured && pfEnabled ? Math.min(1800, Math.round(basic * 0.12)) : 0;
      const pt = salaryConfigured && ptEnabled && gross >= 15000 ? 200 : 0;
      const tds = salaryConfigured && tdsPercent > 0 ? Math.round((gross + bonus) * (tdsPercent / 100)) : 0;
      const totalDeductions = leaveDeduction + pf + pt + tds + otherDeduction;
      const net = salaryConfigured ? Math.max(0, gross + bonus - totalDeductions) : 0;

      return {
        employeeId: emp.id,
        code: emp.employeeId,
        name: emp.name,
        position: emp.position,
        employmentType: emp.employmentType,
        department: emp.department || "General",
        photoUrl: emp.photoUrl,
        email: emp.email,
        salaryConfigured,
        basic,
        hra,
        special,
        gross,
        bonus,
        otherDeduction,
        pfEnabled,
        ptEnabled,
        tdsPercent,
        notes: cfg?.notes || "",
        adjustmentNote: adj?.note || "",
        totalWorkingDays,
        elapsedWorkingDays,
        presentDays,
        paidLeaveDays,
        halfPayLeaveDays,
        payableDays,
        unpaidDays,
        totalWorkedMinutes,
        leaveDeduction,
        pf,
        pt,
        tds,
        totalDeductions,
        net,
      };
    });

    const totalGross = items.reduce((s, i) => s + i.gross, 0);
    const totalBonus = items.reduce((s, i) => s + i.bonus, 0);
    const totalDeductions = items.reduce((s, i) => s + i.totalDeductions, 0);
    const totalNet = items.reduce((s, i) => s + i.net, 0);
    const configuredCount = items.filter((i) => i.salaryConfigured).length;
    const historicalRuns = db.prepare("SELECT id, period, status, finalized_at AS finalizedAt FROM payroll_runs ORDER BY period DESC LIMIT 18").all();

    return {
      period: requestedPeriod,
      totalWorkingDays,
      elapsedWorkingDays,
      items,
      run: existingRun ? {
        id: existingRun.id,
        period: existingRun.period,
        status: existingRun.status,
        finalizedAt: existingRun.finalized_at,
        finalizedBy: existingRun.finalized_by,
      } : null,
      stats: {
        totalGross,
        totalBonus,
        totalDeductions,
        totalNet,
        totalEmployees: items.length,
        configuredCount,
      },
      historicalRuns,
    };
  }

  if (method === "GET" && path === "/api/payroll") {
    const user = requireUser(context);
    requireRole(user, "ceo", "team_lead", "employee");
    const requestedPeriod = url.searchParams.get("period") || currentDateInZone().slice(0, 7);
    const snapshot = computePayrollSnapshot(requestedPeriod, user.role === "ceo" ? null : user.employee_row_id);
    return { status: 200, body: snapshot };
  }
  if (method === "POST" && path === "/api/payroll/salaries") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const employeeId = requiredPositiveInteger(body.employeeId, "Employee ID");
    const employee = db.prepare("SELECT id, full_name AS fullName FROM employees WHERE id = ?").get(employeeId);
    if (!employee) fail(404, "Employee not found.");

    const rawGross = Number(body.monthlyGross);
    if (!Number.isFinite(rawGross) || rawGross < 0 || rawGross > 10000000) {
      fail(400, "Monthly gross salary must be between 0 and 1,00,00,000.");
    }
    const monthlyGross = Math.round(rawGross);

    let basicAmount = body.basicAmount !== undefined && body.basicAmount !== "" ? Math.round(Number(body.basicAmount)) : Math.round(monthlyGross * 0.5);
    let hraAmount = body.hraAmount !== undefined && body.hraAmount !== "" ? Math.round(Number(body.hraAmount)) : Math.round(monthlyGross * 0.3);
    let specialAmount = body.specialAmount !== undefined && body.specialAmount !== ""
      ? Math.round(Number(body.specialAmount))
      : Math.max(0, monthlyGross - basicAmount - hraAmount);

    if ([basicAmount, hraAmount, specialAmount].some((val) => !Number.isFinite(val) || val < 0)) {
      fail(400, "Salary components cannot be negative.");
    }
    const componentSum = basicAmount + hraAmount + specialAmount;
    const effectiveGross = monthlyGross > 0 && body.basicAmount === undefined && body.hraAmount === undefined
      ? monthlyGross
      : componentSum;

    const pfEnabled = body.pfEnabled ? 1 : 0;
    const ptEnabled = body.ptEnabled ? 1 : 0;
    const tdsPercent = Number.isFinite(Number(body.tdsPercent))
      ? Math.min(50, Math.max(0, Math.round(Number(body.tdsPercent) * 100) / 100))
      : 0;
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 500) : "";

    withTransaction(() => {
      db.prepare(`
        INSERT INTO payroll_employee_configs (
          employee_id, monthly_gross, basic_amount, hra_amount, special_amount,
          pf_enabled, pt_enabled, tds_percent, notes, updated_by, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(employee_id) DO UPDATE SET
          monthly_gross = excluded.monthly_gross,
          basic_amount = excluded.basic_amount,
          hra_amount = excluded.hra_amount,
          special_amount = excluded.special_amount,
          pf_enabled = excluded.pf_enabled,
          pt_enabled = excluded.pt_enabled,
          tds_percent = excluded.tds_percent,
          notes = excluded.notes,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(employeeId, effectiveGross, basicAmount, hraAmount, specialAmount, pfEnabled, ptEnabled, tdsPercent, notes, user.user_id, timestamp());

      const effectiveDate = currentDateInZone();
      const existingStruct = db.prepare("SELECT id FROM salary_structures WHERE employee_id = ? AND effective_from = ?").get(employeeId, effectiveDate);
      const structId = existingStruct?.id ?? Number(
        db.prepare("INSERT INTO salary_structures (employee_id, effective_from, currency) VALUES (?, ?, 'INR')").run(employeeId, effectiveDate).lastInsertRowid,
      );
      for (const [name, amount] of [["Basic", basicAmount], ["HRA", hraAmount], ["Special Allowance", specialAmount]]) {
        db.prepare(`
          INSERT INTO salary_components (salary_structure_id, name, kind, amount_minor)
          VALUES (?, ?, 'earning', ?)
          ON CONFLICT(salary_structure_id, name) DO UPDATE SET amount_minor = excluded.amount_minor
        `).run(structId, name, amount * 100);
      }
      audit(user.user_id, "payroll.salary_configured", "employee", employeeId, { monthlyGross: effectiveGross });
    });

    publishRealtimeUpdate(["payroll", "dashboard"]);
    return { status: 200, body: { ok: true, employeeId, monthlyGross: effectiveGross } };
  }
  if (method === "POST" && path === "/api/payroll/adjustments") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const period = requiredString(body.period, "Period", 7, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) fail(400, "Period must use YYYY-MM format.");
    const employeeId = requiredPositiveInteger(body.employeeId, "Employee ID");
    const bonusAmount = Math.max(0, Math.round(Number(body.bonusAmount ?? 0)));
    const otherDeduction = Math.max(0, Math.round(Number(body.otherDeduction ?? 0)));
    if (!Number.isFinite(bonusAmount) || !Number.isFinite(otherDeduction)) {
      fail(400, "Bonus and deductions must be valid whole amounts.");
    }
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
    withTransaction(() => {
      db.prepare(`
        INSERT INTO payroll_period_adjustments (period, employee_id, bonus_amount, other_deduction, note, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(period, employee_id) DO UPDATE SET
          bonus_amount = excluded.bonus_amount,
          other_deduction = excluded.other_deduction,
          note = excluded.note,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(period, employeeId, bonusAmount, otherDeduction, note, user.user_id, timestamp());
      audit(user.user_id, "payroll.adjustment_updated", "employee", employeeId, { period, bonusAmount, otherDeduction });
    });
    publishRealtimeUpdate(["payroll"]);
    return { status: 200, body: { ok: true, period, employeeId, bonusAmount, otherDeduction } };
  }
  if (method === "POST" && path === "/api/payroll/runs/generate") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const period = requiredString(body.period, "Period", 7, 7);
    const snapshot = computePayrollSnapshot(period, null);
    const run = withTransaction(() => {
      const createdRun = db.prepare(`
        INSERT INTO payroll_runs(period, status, policy_version) VALUES (?, 'draft', 'admin-v1')
        ON CONFLICT(period) DO UPDATE SET status = CASE WHEN payroll_runs.status = 'finalized' THEN 'finalized' ELSE 'draft' END
        RETURNING id, period, status, finalized_at AS finalizedAt
      `).get(period);
      for (const item of snapshot.items) {
        if (!item.salaryConfigured) continue;
        db.prepare(`
          INSERT INTO payroll_items (payroll_run_id, employee_id, calculation_snapshot, gross_minor, deductions_minor, net_minor)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(payroll_run_id, employee_id) DO UPDATE SET
            calculation_snapshot = excluded.calculation_snapshot,
            gross_minor = excluded.gross_minor,
            deductions_minor = excluded.deductions_minor,
            net_minor = excluded.net_minor
        `).run(createdRun.id, item.employeeId, JSON.stringify(item), (item.gross + item.bonus) * 100, item.totalDeductions * 100, item.net * 100);
      }
      audit(user.user_id, "payroll.generated", "payroll_run", createdRun.id);
      return createdRun;
    });
    publishRealtimeUpdate(["payroll"]);
    return { status: 200, body: run };
  }
  if (method === "POST" && path === "/api/payroll/runs/disburse") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    const period = requiredString(body.period, "Period", 7, 7);
    const snapshot = computePayrollSnapshot(period, null);
    if (snapshot.stats.configuredCount === 0) {
      fail(400, "Set a monthly salary for at least one active employee before disbursing payroll.");
    }
    const now = timestamp();
    const run = withTransaction(() => {
      const finalizedRun = db.prepare(`
        INSERT INTO payroll_runs(period, status, policy_version, finalized_by, finalized_at)
        VALUES (?, 'finalized', 'admin-v1', ?, ?)
        ON CONFLICT(period) DO UPDATE SET status = 'finalized', finalized_by = excluded.finalized_by, finalized_at = excluded.finalized_at
        RETURNING id, period, status, finalized_at AS finalizedAt
      `).get(period, user.user_id, now);
      for (const item of snapshot.items) {
        if (!item.salaryConfigured) continue;
        const itemRow = db.prepare(`
          INSERT INTO payroll_items (payroll_run_id, employee_id, calculation_snapshot, gross_minor, deductions_minor, net_minor)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(payroll_run_id, employee_id) DO UPDATE SET
            calculation_snapshot = excluded.calculation_snapshot,
            gross_minor = excluded.gross_minor,
            deductions_minor = excluded.deductions_minor,
            net_minor = excluded.net_minor
          RETURNING id
        `).get(finalizedRun.id, item.employeeId, JSON.stringify(item), (item.gross + item.bonus) * 100, item.totalDeductions * 100, item.net * 100);
        db.prepare(`
          INSERT OR IGNORE INTO payslips (payroll_item_id, private_storage_key)
          VALUES (?, ?)
        `).run(itemRow.id, `payslip-${period}-${item.employeeId}-${itemRow.id}`);
        const empUser = db.prepare("SELECT user_id FROM employees WHERE id = ?").get(item.employeeId);
        if (empUser?.user_id) {
          notifyUser(empUser.user_id, "payroll", "Salary disbursed", `Your payroll and payslip for ${period} (Net: ₹${item.net.toLocaleString("en-IN")}) have been finalized.`);
        }
      }
      audit(user.user_id, "payroll.disbursed", "payroll_run", finalizedRun.id);
      return finalizedRun;
    });
    publishRealtimeUpdate(["payroll", "dashboard"]);
    return { status: 200, body: { ok: true, run } };
  }
  if (method === "GET" && path === "/api/notifications") {
    const user = requireUser(context);
    processUpcomingMeetingAlarms(context);
    const rows = db.prepare(`
      SELECT n.id, n.category, n.title, n.message, n.read_at AS readAt, n.created_at AS createdAt,
             n.metadata_json AS metadataJson,
             actor.full_name AS actorName, actor.employee_id AS actorEmployeeId,
             actor.photo_url AS actorPhotoUrl, actor.position AS actorPosition
      FROM notifications n
      LEFT JOIN employees actor ON actor.id = n.actor_employee_id
      WHERE n.user_id = ?
      ORDER BY n.id DESC LIMIT 30
    `).all(user.user_id);
    const notifications = rows.map((row) => {
      let metadata = null;
      if (row.metadataJson) {
        try { metadata = JSON.parse(row.metadataJson); } catch {}
      }
      return {
        id: row.id,
        category: row.category,
        title: row.title,
        message: row.message,
        readAt: row.readAt,
        createdAt: row.createdAt,
        metadata,
        actor: row.actorName ? {
          name: row.actorName,
          employeeId: row.actorEmployeeId ?? null,
          photoUrl: row.actorPhotoUrl ?? null,
          position: row.actorPosition ?? null,
        } : null,
      };
    });
    const visibleNotifications = notifications.filter((notification) => {
      if (notification.category !== "agreement" || !notification.metadata?.agreementId) return true;
      const agreement = db.prepare(`
        SELECT a.status, a.review_status AS reviewStatus
        FROM employee_agreements a
        JOIN employees e ON e.id = a.employee_id
        WHERE a.id = ? AND e.user_id = ?
      `).get(notification.metadata.agreementId, user.user_id);
      if (!agreement) return true;
      if (notification.metadata.kind === "company_agreement_approved") {
        return agreement.reviewStatus === "approved";
      }
      return agreement.status === "sent" || agreement.status === "pending";
    });
    return {
      status: 200,
      body: visibleNotifications,
    };
  }
  if (method === "POST" && path === "/api/notifications/read") {
    const user = requireUser(context);
    const id = requiredPositiveInteger(body.id, "Notification ID");
    db.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ?").run(timestamp(), id, user.user_id);
    return { status: 200, body: { ok: true } };
  }
  if (method === "POST" && path === "/api/notifications/read-all") {
    const user = requireUser(context);
    const result = db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL").run(timestamp(), user.user_id);
    return { status: 200, body: { ok: true, cleared: result.changes } };
  }
  if (method === "GET" && path === "/api/audit") {
    const user = requireUser(context);
    requireRole(user, "ceo");
    return { status: 200, body: db.prepare(`
      SELECT a.action, a.entity_type AS entityType, a.entity_id AS entityId, a.created_at AS createdAt, u.email AS actor
      FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.id DESC LIMIT 100
    `).all() };
  }
  fail(404, "This route does not exist.");
}

function mimeType(path) {
  return ({
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
  })[extname(path)] || "application/octet-stream";
}

function serveStatic(req, res, url) {
  const dist = resolve("dist");
  if (!existsSync(dist)) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Frontend build not found. Run npm run build.");
    return;
  }
  const portalEntry = existsSync(resolve(dist, "portal.html"))
    ? resolve(dist, "portal.html")
    : resolve(dist, "index.html");
  const marketingEntry = resolve(dist, "MetaMinds", "index.html");
  const decodedPathname = decodeURIComponent(url.pathname);
  const portalActionAtRoot = decodedPathname === "/" &&
    ["invite", "activate", "reset"].some((key) => url.searchParams.has(key));
  const employeePortalPath = decodedPathname === "/employee" || decodedPathname.startsWith("/employee/");
  const adminPortalPath = decodedPathname === "/admin" || decodedPathname.startsWith("/admin/");
  let target = decodedPathname === "/favicon.ico" || decodedPathname === "/MetaMinds/favicon.ico"
    ? resolve(dist, "MetaMinds", "METAMINDS.png")
    : decodedPathname === "/" && !portalActionAtRoot
      ? marketingEntry
      : employeePortalPath || adminPortalPath || portalActionAtRoot
        ? portalEntry
        : resolve(dist, `.${decodedPathname}`);
  if (!target.startsWith(`${dist}${sep}`) && target !== portalEntry && target !== marketingEntry) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  if (existsSync(target) && statSync(target).isDirectory()) {
    target = resolve(target, "index.html");
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    const acceptsHtml = (req.headers.accept ?? "").includes("text/html");
    if (extname(decodedPathname) || !acceptsHtml) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }).end("Not found.");
      return;
    }
    target = portalEntry;
  }
  const contentType = mimeType(target);
  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": target.endsWith(".html") ? "no-store" : "public, max-age=31536000, immutable",
  });
  if (req.method === "HEAD") return res.end();
  const stream = createReadStream(target);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end();
  });
  stream.pipe(res);
}

const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  res.setHeader("Cache-Control", "no-store");
  if (isProduction) {
    res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob: https://images.unsplash.com https://plus.unsplash.com; frame-src 'self' blob: data: https://www.google.com https://maps.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  try {
    const url = new URL(req.url ?? "/", appUrl);
    if (url.pathname.startsWith("/api/")) {
      if (!["GET", "POST", "DELETE", "HEAD"].includes(req.method ?? "")) fail(405, "Method not allowed.");
      if (req.method === "POST" && req.headers["content-type"]?.split(";")[0] !== "application/json") {
        fail(415, "Requests must use application/json.");
      }
      const context = { ...getSession(req, res), req };
      if (req.method === "GET" && url.pathname === "/api/realtime") {
        const user = requireUser(context);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          "Connection": "keep-alive",
        });
        res.write(": connected\n\n");
        const client = { res, userId: user.user_id, role: user.role };
        realtimeClients.add(client);
        const heartbeat = setInterval(() => {
          try {
            if (!res.writableEnded && !res.destroyed) res.write(": ping\n\n");
          } catch {
            clearInterval(heartbeat);
            realtimeClients.delete(client);
          }
        }, 25_000);
        heartbeat.unref();
        const cleanup = () => {
          clearInterval(heartbeat);
          realtimeClients.delete(client);
        };
        req.on("close", cleanup);
        res.on("close", cleanup);
        return;
      }
      const requestMaxBytes = req.method === "POST" && (
        url.pathname === "/api/applications" ||
        url.pathname.endsWith("/submissions") ||
        url.pathname === "/api/company-agreements/templates"
      )
        ? maxApplicationBodyBytes
        : maxBodyBytes;
      const body = req.method === "POST" ? await readBody(req, requestMaxBytes) : {};
      const result = await route(req, res, context, body, url);
      res.writeHead(result.status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(result.body));
      return;
    }
    serveStatic(req, res, url);
  } catch (error) {
    const status = error instanceof HttpError ? error.status : error instanceof URIError ? 400 : 500;
    if (status >= 500 && !(error instanceof HttpError && status === 503)) {
      console.error("Request failed", {
        method: req.method,
        path: req.url?.split("?")[0],
        message: error.message,
        stack: error.stack,
        error: error.code ?? "INTERNAL_ERROR",
      });
    }
    if (res.headersSent) return res.end();
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ error: status === 500 ? "An unexpected server error occurred. Please try again later." : error instanceof URIError ? "The request path is malformed." : error.message }));
  }
});

db.prepare("UPDATE email_outbox SET status = 'pending' WHERE status = 'sending'").run();
db.prepare("DELETE FROM application_verifications WHERE created_at <= ?").run(new Date(Date.now() - 30 * 60 * 1000).toISOString());
db.prepare("DELETE FROM sessions").run(); // Require fresh authentication after every server restart.
try {
  const bootstrapOutcome = ensureBootstrapAdminAccount({ db, hashPassword });
  if (bootstrapOutcome.created) {
    console.log(`Initial HR account ready for ${bootstrapOutcome.email}. Change the bootstrap password in Settings after setup.`);
  }
} catch (error) {
  console.error("Bootstrap HR account setup failed:", error.message);
}
try {
  processUpcomingMeetingAlarms();
} catch (error) {
  console.error("Startup meeting alarm processing failed", { error: error.code ?? "JOB_ERROR" });
}
setInterval(() => {
  void drainOutbox();
}, 60_000).unref();
setInterval(() => {
  try {
    processUpcomingMeetingAlarms();
  } catch (error) {
    console.error("Upcoming meeting alarm check failed", { error: error.code ?? "JOB_ERROR" });
  }
}, 15_000).unref();
void drainOutbox();
server.on("error", (error) => {
  if (error?.code === "EADDRINUSE") {
    console.error(`MetaMinds Pvt. Ltd. portal API cannot start because ${host}:${port} is already in use (EADDRINUSE).`);
  } else {
    console.error("MetaMinds Pvt. Ltd. portal API failed to start.", error);
  }
  try {
    db.close();
  } catch {}
  process.exit(1);
});

server.listen(port, host, () => {
  const apiUrlOrigin = `http://localhost:${port}`;
  console.log(`MetaMinds Pvt. Ltd. portal API listening on ${apiUrlOrigin}`);
  if (appUrl.origin !== apiUrlOrigin) {
    console.log(`MetaMinds Pvt. Ltd. frontend app available at ${appUrl.origin}`);
  }
  const mailConfig = mailProviderConfiguration();
  if (mailConfig.configured) {
    const providerLabel = mailConfig.provider === "resend"
      ? "Resend HTTPS API"
      : mailConfig.provider === "emailjs"
        ? "EmailJS"
        : "Official Company SMTP";
    console.log(`Mail delivery ready via ${providerLabel} (${mailConfig.from}).`);
  } else {
    console.log(mailConfig.message);
  }
});

let serverShuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM", "SIGBREAK"]) {
  process.on(signal, async () => {
    if (serverShuttingDown) return;
    serverShuttingDown = true;
    for (const client of realtimeClients) {
      try {
        client.res.end();
      } catch {}
    }
    realtimeClients.clear();
    server.close();
    server.closeAllConnections?.();
    await delay(50);
    db.close();
    process.exit(0);
  });
}
