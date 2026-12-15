import { WEBSITE_SUPPORT_EMAIL } from "./smtp-config.mjs";

export const EMAILJS_TEMPLATE_PARAMS_MAX_BYTES = 48 * 1024;

function stripInlineImageCells(html, httpsLogoUrl = "") {
  if (/^https:\/\//i.test(httpsLogoUrl)) {
    return html.replace(/(<img\b[^>]*?\bsrc=["'])data:image\/[^"']*(["'])/gi, `$1${httpsLogoUrl}$2`);
  }
  return html.replace(/<td\b[^>]*>\s*(?:<table[\s\S]*?)?<img\b[^>]*\bsrc=["']data:image\/[^"']*["'][^>]*>(?:[\s\S]*?<\/table>)?\s*<\/td>/gi, "");
}

export function buildEmailJsTemplateParams(emailjsConfig, { to, toName, subject, text, html, meta, logoUrl }) {
  const recipientName = (toName || meta?.fullName || to.split("@")[0] || "Candidate").trim();
  const safeHttpsLogo = typeof logoUrl === "string" && /^https:\/\//i.test(logoUrl) ? logoUrl.trim() : "";
  const emailHtml = stripInlineImageCells(html || text, safeHttpsLogo);
  return {
    to_email: to,
    email: to,
    recipient: to,
    to_name: recipientName,
    name: recipientName,
    from_name: emailjsConfig.fromName || "MetaMinds Pvt. Ltd.",
    from_email: emailjsConfig.fromEmail || WEBSITE_SUPPORT_EMAIL,
    reply_to: emailjsConfig.replyTo || emailjsConfig.fromEmail || WEBSITE_SUPPORT_EMAIL,
    logo_url: /^https:\/\//i.test(logoUrl) ? logoUrl : "",
    subject,
    message: text,
    message_html: emailHtml,
    html: emailHtml,
    invite_url: meta?.inviteUrl || "",
    otp_code: meta?.otpCode || "",
  };
}

export function emailJsTemplateParamsByteLength(templateParams) {
  return Buffer.byteLength(JSON.stringify(templateParams), "utf8");
}
