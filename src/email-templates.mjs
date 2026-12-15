import { readFileSync } from "node:fs";

export const COMPANY_LOGO_CID = "metaminds-logo";
export const COMPANY_LOGO_BUFFER = readFileSync(new URL("../public/MetaMinds/METAMINDS.png", import.meta.url));
export const COMPANY_LOGO_DATA_URI = `data:image/png;base64,${COMPANY_LOGO_BUFFER.toString("base64")}`;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

export function resolveEmailLogoSrc(appUrl = "", logoUrl = "", useCidLogo = false) {
  if (useCidLogo) return `cid:${COMPANY_LOGO_CID}`;
  const explicit = typeof logoUrl === "string" ? logoUrl.trim() : "";
  if (/^https:\/\//i.test(explicit)) return explicit;
  const cleanOrigin = typeof appUrl === "string" ? appUrl.trim().replace(/\/$/, "") : "";
  if (/^https:\/\//i.test(cleanOrigin)) return `${cleanOrigin}/MetaMinds/METAMINDS.png`;
  return COMPANY_LOGO_DATA_URI;
}

function brandLogoCell(appUrl, logoUrl = "", useCidLogo = false) {
  const logoSrc = resolveEmailLogoSrc(appUrl, logoUrl, useCidLogo);
  return `<td style="width:80px;vertical-align:middle;padding-right:14px;">
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="background:#ffffff;border:1px solid #d5e4f7;border-radius:11px;">
        <tr>
          <td style="padding:4px 6px;vertical-align:middle;text-align:center;">
            <img data-company-logo="true" src="${escapeHtml(logoSrc)}" width="68" height="44" border="0" alt="MetaMinds logo" style="display:block;width:68px;height:44px;border:0;outline:none;text-decoration:none;font-size:11px;line-height:1.2;color:#1d4ed8;" />
          </td>
        </tr>
      </table>
    </td>`;
}

function emailLayout({ preheader, heading, content, appUrl = "", logoUrl = "", useCidLogo = false }) {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(heading)}</title></head>
  <body style="margin:0;padding:16px 8px;background:#f3f6fb;font-family:'Poppins','Segoe UI',Arial,Helvetica,sans-serif;color:#243247;">
    <span style="display:none!important;visibility:hidden;opacity:0;height:0;width:0;color:transparent">${escapeHtml(preheader)}</span>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e4eaf2;border-radius:18px;overflow:hidden;">
      <tr><td style="padding:18px 22px;background:#eef5ff;border-bottom:1px solid #e1eaf5;">
        <table role="presentation" cellspacing="0" cellpadding="0" border="0">
          <tr>
            ${brandLogoCell(appUrl, logoUrl, useCidLogo)}
            <td style="vertical-align:middle;">
              <div style="font-size:20px;font-weight:700;letter-spacing:-.4px;color:#15375f;line-height:1.15;">MetaMinds</div>
              <div style="margin-top:3px;font-size:11.5px;font-weight:600;letter-spacing:1px;color:#60748e;">PVT. LTD. &middot; PEOPLE FIRST</div>
            </td>
          </tr>
        </table>
      </td></tr>
      <tr><td style="padding:28px 22px 26px;">
        <h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;letter-spacing:-.4px;color:#193452;">${escapeHtml(heading)}</h1>
        ${content}
      </td></tr>
      <tr><td style="padding:16px 22px;border-top:1px solid #edf0f4;color:#718198;font-size:12px;line-height:1.6;">
        MetaMinds Pvt. Ltd. &middot; Mangalagiri, Andhra Pradesh, India &middot; Support: support@metamindspvtltd.in<br/>
        Official company portal notification. Do not forward private links or verification codes.
      </td></tr>
    </table>
  </body>
</html>`;
}

export function applicationOtpEmail({ name, code, expiryMinutes, appUrl = "", logoUrl = "" }) {
  const safeName = escapeHtml(name);
  const safeCode = escapeHtml(code);
  const html = emailLayout({
    preheader: "Your MetaMinds application verification code",
    heading: "Verify your email address",
    appUrl,
    logoUrl,
    content: `<p style="margin:0 0 18px;font-size:15px;line-height:1.7;color:#53647a;">Hello ${safeName}, use this one-time code to verify the email address for your MetaMinds application.</p>
        <div style="margin:24px 0;padding:20px 16px;border:1px solid #dbe8f8;border-radius:12px;background:#f5f9ff;text-align:center;">
          <div style="margin-bottom:8px;font-size:11px;font-weight:700;letter-spacing:1.4px;color:#7186a1;">YOUR VERIFICATION CODE</div>
          <div style="font-family:Consolas,monospace;font-size:34px;font-weight:700;letter-spacing:8px;color:#2569b6;">${safeCode}</div>
        </div>
        <p style="margin:0;font-size:14px;line-height:1.7;color:#53647a;">This code expires in ${Number(expiryMinutes)} minutes. If you did not request it, you can safely ignore this message.</p>`,
  });
  return {
    subject: "Verify your email | MetaMinds Pvt. Ltd.",
    text: `Hello ${name}, your MetaMinds email verification code is ${code}. It expires in ${expiryMinutes} minutes. Do not share this code with anyone.`,
    html,
  };
}

export function applicationSubmittedEmail({ name, position, employmentType, appUrl, portalUrl = appUrl, logoUrl = "" }) {
  const safeName = escapeHtml(name);
  const safePosition = escapeHtml(position);
  const safeEmploymentType = escapeHtml(employmentType);
  const safePortalUrl = escapeHtml(portalUrl);
  const html = emailLayout({
    preheader: "Your MetaMinds employee account registration has been received",
    heading: "Employee Account Created · Pending CEO Approval",
    appUrl,
    logoUrl,
    content: `<p style="margin:0 0 18px;font-size:15px;line-height:1.7;color:#53647a;">Hello ${safeName}, your employee account registration has been successfully created and submitted for executive review.</p>
        <div style="margin:24px 0;padding:18px 20px;border:1px solid #e2e9f1;border-radius:12px;background:#fafbfd;">
          <div style="margin-bottom:12px;font-size:11px;font-weight:700;letter-spacing:1.3px;color:#7186a1;">ACCOUNT DETAILS</div>
          <p style="margin:6px 0;font-size:14px;color:#40536b;"><strong>Position / Role:</strong> ${safePosition}</p>
          <p style="margin:6px 0;font-size:14px;color:#40536b;"><strong>Employment Type:</strong> ${safeEmploymentType}</p>
          <p style="margin:6px 0;font-size:14px;color:#40536b;"><strong>Status:</strong> Awaiting CEO Review &amp; Approval</p>
        </div>
        <div style="margin:24px 0;padding:18px 20px;border:1px solid #dbe8f8;border-radius:12px;background:#f5f9ff;">
          <div style="margin-bottom:6px;font-size:11px;font-weight:700;letter-spacing:1.4px;color:#2569b6;">EMPLOYEE ID DELIVERY NOTICE</div>
          <p style="margin:0;font-size:14px;line-height:1.7;color:#334d6e;">The employee ID will be sent directly to your email address once your account is reviewed and approved by the CEO. You do not need to take any further action at this time.</p>
        </div>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#53647a;">As soon as executive approval is completed, you will receive a follow-up email containing your official Employee ID, allowing you to sign in immediately using your password.</p>
        <p style="margin:22px 0 0;"><a href="${safePortalUrl}" style="display:inline-block;padding:12px 20px;border-radius:9px;background:#3987e8;color:#fff;text-decoration:none;font-size:14px;font-weight:700;">Visit MetaMinds Portal</a></p>`,
  });
  return {
    subject: "Employee Account Created · Pending CEO Approval | MetaMinds Pvt. Ltd.",
    text: `Hello ${name}, your employee account for ${position} (${employmentType}) has been created successfully and is pending CEO approval. The official employee ID will be sent directly to your email once approved. MetaMinds Portal: ${portalUrl}`,
    html,
  };
}

export function applicationInviteEmail({ name, inviteUrl, expiresAt, appUrl = "", logoUrl = "" }) {
  const safeName = escapeHtml(name);
  const safeInviteUrl = escapeHtml(inviteUrl);
  const safeExpiry = escapeHtml(expiresAt);
  let resolvedAppUrl = appUrl;
  if (!resolvedAppUrl && inviteUrl) {
    try {
      resolvedAppUrl = new URL(inviteUrl).origin;
    } catch {
      resolvedAppUrl = "";
    }
  }
  const html = emailLayout({
    preheader: "Official onboarding invitation from MetaMinds Pvt. Ltd. — keep your documents ready and complete registration.",
    heading: "Employee Onboarding Invitation",
    appUrl: resolvedAppUrl,
    logoUrl,
    content: `<p style="margin:0 0 20px;font-size:16px;line-height:1.7;color:#334155;">Hello ${safeName}, you have been invited by <strong style="color:#0f172a;">MetaMinds Pvt. Ltd.</strong> to complete your official employee onboarding and portal registration.</p>
      <div style="margin:22px 0;padding:22px 24px;border:1px solid #cde0fa;border-radius:14px;background:#f4f8ff;">
        <div style="margin:0 0 10px;font-size:13px;font-weight:700;letter-spacing:0.9px;color:#1d4ed8;text-transform:uppercase;">What This Invitation Is For</div>
        <p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:#1e3a5f;">This private, one-time link lets you submit your official hiring &amp; verification records for CEO review and Employee ID issuance:</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:14.5px;line-height:1.65;color:#283b54;">
          <tr><td style="padding:0 0 10px;vertical-align:top;"><strong style="color:#1e3a8a;">Step 1 &mdash; Personal &amp; Camera Headshot:</strong> Enter your legal name, contact details, residential address, separate emergency contact, and capture a live photo.</td></tr>
          <tr><td style="padding:0 0 10px;vertical-align:top;"><strong style="color:#1e3a8a;">Step 2 &mdash; Email Verification:</strong> Verify this email address using a 6-character one-time code.</td></tr>
          <tr><td style="padding:0 0 10px;vertical-align:top;"><strong style="color:#1e3a8a;">Step 3 &mdash; Role &amp; Portal Setup:</strong> Select your position, department, work mode, and set your portal sign-in password.</td></tr>
          <tr><td style="padding:0;vertical-align:top;"><strong style="color:#1e3a8a;">Step 4 &mdash; Encrypted Documents:</strong> Upload your academic &amp; KYC documents for CEO approval.</td></tr>
        </table>
      </div>
      <div style="margin:22px 0;padding:20px 24px;border:1px solid #dce6f2;border-radius:14px;background:#f9fbfd;">
        <div style="margin:0 0 10px;font-size:14px;font-weight:700;letter-spacing:0.4px;color:#0f2947;">Keep All Required Documents Ready Before Starting</div>
        <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#475569;">Please prepare clear scans or photos (<strong>PDF, JPG, PNG, or WebP</strong>, max 2&nbsp;MB per file) plus working camera access:</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:14.5px;line-height:1.65;color:#334155;">
          <tr><td style="padding:0 0 6px;">&bull; <strong>10th / SSC Certificate</strong> (marks memo or pass certificate)</td></tr>
          <tr><td style="padding:0 0 6px;">&bull; <strong>Intermediate / 12th Certificate</strong></td></tr>
          <tr><td style="padding:0 0 6px;">&bull; <strong>UG / Higher Education Certificate</strong> (degree or consolidated memo)</td></tr>
          <tr><td style="padding:0 0 6px;">&bull; <strong>PAN Card</strong> (Front &amp; Back)</td></tr>
          <tr><td style="padding:0 0 6px;">&bull; <strong>Aadhaar Card</strong> (Front &amp; Back)</td></tr>
          <tr><td style="padding:0 0 6px;">&bull; <strong>Experienced Interns Only:</strong> Experience Letter, Pay Slip &amp; Offer Letter</td></tr>
          <tr><td style="padding:0;">&bull; <strong>Working Camera / Webcam:</strong> Required for your live profile headshot in Step 1</td></tr>
        </table>
      </div>
      <p style="margin:0 0 20px;font-size:14.5px;line-height:1.7;color:#475569;">This private link is unique to your email address and expires on <strong style="color:#0f172a;">${safeExpiry}</strong>.</p>
      <p style="margin:22px 0 0;"><a href="${safeInviteUrl}" style="display:inline-block;padding:13px 24px;border-radius:10px;background:#2563eb;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;letter-spacing:0.2px;">Continue Registration</a></p>
      <p style="margin:20px 0 0;font-size:13.5px;line-height:1.6;color:#64748b;">If you were not expecting this invitation from MetaMinds Pvt. Ltd., you can safely ignore this email. This link can only be used once.</p>`,
  });
  return {
    subject: "Employee Onboarding Invitation | MetaMinds Pvt. Ltd.",
    text: `Hello ${name},\n\nYou have been invited by MetaMinds Pvt. Ltd. to complete your official employee onboarding and portal registration (personal details & live headshot, email OTP verification, role/department setup, and encrypted academic/KYC submission).\n\nKeep all required documents ready before starting (PDF, JPG, PNG, or WebP, max 2 MB each):\n- 10th / SSC Certificate\n- Intermediate / 12th Certificate\n- UG / Higher Education Certificate\n- PAN Card (Front & Back)\n- Aadhaar Card (Front & Back)\n- Experienced Interns Only: Experience Letter, Pay Slip & Offer Letter\n- Working Camera / Webcam for live headshot capture\n\nOpen this one-time private link by ${expiresAt}:\n${inviteUrl}\n\nIf you were not expecting this invitation, you can safely ignore this email.`,
    html,
  };
}

export function applicationApprovedEmail({ name, employeeId, email = "", appUrl, portalUrl = appUrl, logoUrl = "" }) {
  const safeName = escapeHtml(name);
  const safeEmployeeId = escapeHtml(employeeId);
  const safeEmail = escapeHtml(email || "your registered company email");
  const safePortalUrl = escapeHtml(portalUrl);
  const html = emailLayout({
    preheader: `Your MetaMinds employee account has been approved · Employee ID: ${employeeId}`,
    heading: "Employee Account Approved by CEO",
    appUrl,
    logoUrl,
    content: `<p style="margin:0 0 18px;font-size:15px;line-height:1.7;color:#53647a;">Hello ${safeName}, congratulations! Your employee account has been reviewed and approved by the CEO. Here is your official company Employee ID:</p>
        <div style="margin:24px 0;padding:22px;border:1px solid #dbe8f8;border-radius:12px;background:#f5f9ff;text-align:center;">
          <div style="margin-bottom:6px;font-size:11px;font-weight:700;letter-spacing:1.5px;color:#7186a1;">YOUR OFFICIAL EMPLOYEE ID</div>
          <div style="font-family:Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:2px;color:#2569b6;">${safeEmployeeId}</div>
        </div>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#53647a;">You can now sign in directly to the MetaMinds People Portal using this Employee ID (<strong>${safeEmployeeId}</strong>) or your registered email address (<strong>${safeEmail}</strong>), along with the password you created during registration.</p>
        <p style="margin:22px 0 0;"><a href="${safePortalUrl}" style="display:inline-block;padding:12px 22px;border-radius:9px;background:#3987e8;color:#fff;text-decoration:none;font-size:14px;font-weight:700;">Proceed to Sign In</a></p>`,
  });
  return {
    subject: `Employee Account Approved · Employee ID: ${employeeId} | MetaMinds Pvt. Ltd.`,
    text: `Hello ${name}, your employee account has been approved by the CEO! Your official Employee ID is ${employeeId}.\n\nYou can now sign in using your Employee ID (${employeeId}) or your registered email (${email || "your registered email"}) with your registration password.\n\nSign in here: ${portalUrl}`,
    html,
  };
}

export function portalNoticeEmail({ heading, preheader, message, ctaLabel, ctaUrl, appUrl = "", logoUrl = "" }) {
  const safeMessage = escapeHtml(message);
  let resolvedAppUrl = appUrl;
  if (!resolvedAppUrl && ctaUrl) {
    try {
      resolvedAppUrl = new URL(ctaUrl).origin;
    } catch {
      resolvedAppUrl = "";
    }
  }
  const ctaHtml = ctaUrl && ctaLabel
    ? `<p style="margin:22px 0 0;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:12px 20px;border-radius:9px;background:#3987e8;color:#fff;text-decoration:none;font-size:14px;font-weight:700;">${escapeHtml(ctaLabel)}</a></p>`
    : "";
  const html = emailLayout({
    preheader: preheader || heading,
    heading,
    appUrl: resolvedAppUrl,
    logoUrl,
    content: `<p style="margin:0;font-size:15px;line-height:1.7;color:#53647a;">${safeMessage}</p>${ctaHtml}`,
  });
  return {
    subject: heading,
    text: ctaUrl ? `${message}\n\n${ctaUrl}` : message,
    html,
  };
}

export function passwordChangeCodeEmail({ name, code, expiryMinutes = 10, appUrl = "", logoUrl = "" }) {
  const safeName = escapeHtml(name || "Team Member");
  const safeCode = escapeHtml(code);
  const html = emailLayout({
    preheader: "Your 4-digit MetaMinds password update verification code",
    heading: "Confirm your password update",
    appUrl,
    logoUrl,
    content: `<p style="margin:0 0 18px;font-size:15px;line-height:1.7;color:#53647a;">Hello ${safeName}, enter this 4-digit security verification code in MetaMinds Portal Settings to confirm your password update.</p>
        <div style="margin:24px 0;padding:20px 16px;border:1px solid #dbe8f8;border-radius:12px;background:#f5f9ff;text-align:center;">
          <div style="margin-bottom:8px;font-size:11px;font-weight:700;letter-spacing:1.4px;color:#7186a1;">4-DIGIT VERIFICATION CODE</div>
          <div style="font-family:Consolas,monospace;font-size:36px;font-weight:700;letter-spacing:10px;color:#2569b6;">${safeCode}</div>
        </div>
        <p style="margin:0;font-size:14px;line-height:1.7;color:#53647a;">This code expires in ${Number(expiryMinutes)} minutes. If you did not initiate a password change, cancel the request and contact your administrator.</p>`,
  });
  return {
    subject: "Confirm Password Update | MetaMinds Pvt. Ltd.",
    text: `Hello ${name || "Team Member"}, your 4-digit MetaMinds password update verification code is ${code}. It expires in ${expiryMinutes} minutes. Do not share this code with anyone.`,
    html,
  };
}

export function loginRestrictedEmail({ name, employeeId = "", appUrl = "", logoUrl = "" }) {
  const safeName = escapeHtml(name || "Team Member");
  const safeEmployeeId = escapeHtml(employeeId);
  const idDetail = safeEmployeeId ? ` (Employee ID: <strong>${safeEmployeeId}</strong>)` : "";
  const idText = employeeId ? ` (Employee ID: ${employeeId})` : "";
  const html = emailLayout({
    preheader: "Update regarding your MetaMinds portal login access",
    heading: "Portal Access Update",
    appUrl,
    logoUrl,
    content: `<p style="margin:0 0 18px;font-size:15px;line-height:1.7;color:#53647a;">Hello ${safeName},</p>
        <p style="margin:0 0 18px;font-size:15px;line-height:1.7;color:#53647a;">We are writing to inform you politely that your <strong>MetaMinds Pvt. Ltd.</strong> employee portal login access${idDetail} has been restricted by administration.</p>
        <div style="margin:22px 0;padding:18px 20px;border:1px solid #e2e9f1;border-radius:12px;background:#fafbfd;">
          <div style="margin-bottom:6px;font-size:11px;font-weight:700;letter-spacing:1.3px;color:#7186a1;">WHAT THIS MEANS</div>
          <p style="margin:0;font-size:14px;line-height:1.65;color:#40536b;">You will no longer be able to sign in to the employee portal. If you are resigning or transitioning from MetaMinds Pvt. Ltd. and need any assistance with your records or clearance, please contact HR or management at <a href="mailto:support@metamindspvtltd.in" style="color:#2569b6;text-decoration:none;font-weight:600;">support@metamindspvtltd.in</a>.</p>
        </div>
        <p style="margin:0;font-size:14px;line-height:1.7;color:#53647a;">Thank you for your contributions and time with MetaMinds Pvt. Ltd. We wish you all the very best.</p>`,
  });
  return {
    subject: "Portal Access Restricted | MetaMinds Pvt. Ltd.",
    text: `Hello ${name || "Team Member"},\n\nWe are writing to inform you politely that your MetaMinds Pvt. Ltd. employee portal login access${idText} has been restricted by administration.\n\nIf you are resigning or need assistance regarding your records or clearance, please reach out to HR or management at support@metamindspvtltd.in.\n\nThank you for your time with MetaMinds Pvt. Ltd.`,
    html,
  };
}
