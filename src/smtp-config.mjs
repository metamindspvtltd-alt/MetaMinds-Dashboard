export const COMPANY_SUPPORT_EMAIL = "support.metaminds@gmail.com";
export const WEBSITE_SUPPORT_EMAIL = "support@metamindspvtltd.in";

function isEmailAddress(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

/**
 * Parses and normalizes SMTP transport configuration from environment or database settings.
 */
export function getSmtpConfiguration(env = process.env) {
  const host = env.SMTP_HOST?.trim() ?? "";
  const from = env.SMTP_FROM?.trim() ?? "";
  const user = env.SMTP_USER?.trim() ?? "";
  const rawPassword = env.SMTP_PASSWORD ?? "";
  const lowerHost = host.toLowerCase();
  const isGoogleMailHost = lowerHost === "smtp.gmail.com" || lowerHost === "smtp-relay.gmail.com" || lowerHost.endsWith(".gmail.com");
  const password = isGoogleMailHost ? rawPassword.replace(/\s+/g, "") : rawPassword.trim();
  const portValue = env.SMTP_PORT?.trim() || "587";
  const port = Number(portValue);
  // Align implicit TLS with standard SMTP ports when SMTP_SECURE isn't explicitly mismatched.
  const secure = port === 465
    ? env.SMTP_SECURE !== "false"
    : port === 587
    ? false
    : env.SMTP_SECURE === "true";
  const allowInsecureLocalhost = env.SMTP_ALLOW_INSECURE_LOCALHOST === "true"
    && env.NODE_ENV !== "production"
    && ["localhost", "127.0.0.1", "::1"].includes(lowerHost)
    && !user
    && !password;
  const missing = [];

  if (!host) missing.push("SMTP_HOST");
  if (!from) missing.push("SMTP_FROM");
  if (!Number.isInteger(port) || port < 1 || port > 65535) missing.push("SMTP_PORT must be a valid port");
  if (Boolean(user) !== Boolean(password)) missing.push("SMTP_USER and SMTP_PASSWORD must both be set");

  return {
    configured: missing.length === 0,
    message: missing.length ? `SMTP setup incomplete: ${missing.join(", ")}.` : "",
    transport: {
      host,
      port,
      secure,
      requireTLS: !allowInsecureLocalhost,
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 20000,
      tls: {
        rejectUnauthorized: true,
        ...(host ? { servername: host } : {}),
      },
      ...(user ? { auth: { user, pass: password } } : {}),
      disableFileAccess: true,
      disableUrlAccess: true,
    },
    from,
  };
}

/**
 * Parses EmailJS REST API configuration for cloud email delivery.
 */
export function getEmailJsConfiguration(env = process.env) {
  const serviceId = env.EMAILJS_SERVICE_ID?.trim() ?? "";
  const templateId = env.EMAILJS_TEMPLATE_ID?.trim() ?? "";
  const publicKey = env.EMAILJS_PUBLIC_KEY?.trim() ?? "";
  const privateKey = env.EMAILJS_PRIVATE_KEY?.trim() ?? "";
  const fromName = env.EMAILJS_FROM_NAME?.trim() || "MetaMinds Pvt. Ltd.";
  const fromEmail = env.EMAILJS_FROM_EMAIL?.trim() || COMPANY_SUPPORT_EMAIL;
  const replyTo = env.EMAILJS_REPLY_TO?.trim() || fromEmail;
  const logoUrl = env.COMPANY_LOGO_URL?.trim() || env.EMAILJS_LOGO_URL?.trim() || "";
  const missing = [];

  if (!serviceId) missing.push("EMAILJS_SERVICE_ID");
  if (!templateId) missing.push("EMAILJS_TEMPLATE_ID");
  if (!publicKey) missing.push("EMAILJS_PUBLIC_KEY");
  if (!privateKey) missing.push("EMAILJS_PRIVATE_KEY");
  if (!isEmailAddress(fromEmail)) missing.push("EMAILJS_FROM_EMAIL must be a valid email address");
  if (!isEmailAddress(replyTo)) missing.push("EMAILJS_REPLY_TO must be a valid email address");

  return {
    configured: missing.length === 0,
    message: missing.length ? `EmailJS setup incomplete: ${missing.join(", ")}.` : "",
    serviceId,
    templateId,
    publicKey,
    privateKey,
    hasPrivateKey: Boolean(privateKey),
    fromName,
    fromEmail,
    replyTo,
    logoUrl,
  };
}

/**
 * Parses Resend HTTPS transactional email API configuration.
 */
export function getResendConfiguration(env = process.env) {
  const apiKey = env.RESEND_API_KEY?.trim() ?? "";
  const rawFromEmail = env.RESEND_FROM_EMAIL?.trim() ?? "";
  const fromEmail = rawFromEmail || WEBSITE_SUPPORT_EMAIL;
  const fromName = env.RESEND_FROM_NAME?.trim() || "MetaMinds Pvt. Ltd.";
  const replyTo = env.RESEND_REPLY_TO?.trim() || COMPANY_SUPPORT_EMAIL;
  const rawBaseUrl = env.RESEND_API_BASE_URL?.trim() || "https://api.resend.com";
  const apiBaseUrl = rawBaseUrl.replace(/\/+$/, "");
  const missing = [];

  if (!apiKey) missing.push("RESEND_API_KEY");
  if (!isEmailAddress(fromEmail)) missing.push("RESEND_FROM_EMAIL must be a valid email address");
  if (!isEmailAddress(replyTo)) missing.push("RESEND_REPLY_TO must be a valid email address");

  return {
    configured: missing.length === 0,
    message: missing.length ? `Resend setup incomplete: ${missing.join(", ")}.` : "",
    apiKey,
    fromEmail,
    fromName,
    fromHeader: `${fromName} <${fromEmail}>`,
    replyTo,
    apiBaseUrl,
  };
}
