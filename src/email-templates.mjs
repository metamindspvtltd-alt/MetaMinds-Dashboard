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
  return `<td style="width:68px;vertical-align:middle;padding-right:12px;">
      <img src="${escapeHtml(logoSrc)}" width="64" height="44" alt="MetaMinds Pvt. Ltd. Logo" style="display:block;width:64px;height:44px;border-radius:10px;border:1px solid #dbe8f8;background:#ffffff;padding:3px 5px;object-fit:contain;" />
    </td>`;
}

function emailLayout({ preheader, heading, content, appUrl = "", logoUrl = "", useCidLogo = false }) {
  return `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(heading)}</title></head>
  <body style="margin:0;padding:28px 12px;background:#f3f6fb;font-family:'Poppins','Segoe UI',Arial,Helvetica,sans-serif;color:#243247;">
    <span style="display:none!important;visibility:hidden;opacity:0;height:0;width:0;color:transparent">${escapeHtml(preheader)}</span>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #e4eaf2;border-radius:18px;overflow:hidden;">
      <tr><td style="padding:22px 32px;background:#eef5ff;border-bottom:1px solid #e1eaf5;">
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
      <tr><td style="padding:34px 32px 30px;">
        <h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;letter-spacing:-.4px;color:#193452;">${escapeHtml(heading)}</h1>
        ${content}
      </td></tr>
      <tr><td style="padding:18px 32px;border-top:1px solid #edf0f4;color:#718198;font-size:12px;line-height:1.6;">
        This message was sent by MetaMinds Pvt. Ltd. Do not forward verification codes or share them with anyone.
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
    preheader: "Official onboarding invitation from MetaMinds Pvt. Ltd. — complete your employee registration.",
    heading: "Employee Onboarding Invitation",
    appUrl: resolvedAppUrl,
    logoUrl,
    content: `<p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#53647a;">Hello ${safeName}, you have been invited by <strong>MetaMinds Pvt. Ltd.</strong> to complete your official employee onboarding and portal registration.</p>
      <div style="margin:20px 0;padding:18px 20px;border:1px solid #dbe8f8;border-radius:12px;background:#f5f9ff;">
        <div style="margin-bottom:8px;font-size:11px;font-weight:700;letter-spacing:1.3px;color:#2569b6;">WHAT THIS INVITATION IS FOR</div>
        <p style="margin:0 0 10px;font-size:14px;line-height:1.65;color:#334d6e;">This private invitation link lets you submit your official hiring &amp; verification records for CEO approval and Employee ID issuance:</p>
        <p style="margin:4px 0;font-size:13.5px;color:#40536b;">&bull; <strong>Step 1:</strong> Personal, residential &amp; emergency contact details with live camera headshot</p>
        <p style="margin:4px 0;font-size:13.5px;color:#40536b;">&bull; <strong>Step 2:</strong> Email address verification using a one-time 6-character code</p>
        <p style="margin:4px 0;font-size:13.5px;color:#40536b;">&bull; <strong>Step 3:</strong> Role, department, work mode &amp; portal password setup</p>
        <!-- <p style="margin:4px 0;font-size:13.5px;color:#40536b;">&bull; <strong>Step 3:</strong> Role, department, work mode &amp; discussed compensation confirmation</p> -->
        <p style="margin:4px 0;font-size:13.5px;color:#40536b;">&bull; <strong>Step 4:</strong> Encrypted educational certificates, PAN &amp; Aadhaar submission</p>
      </div>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.7;color:#53647a;">This private link is unique to your email address and expires on <strong>${safeExpiry}</strong>.</p>
      <p style="margin:22px 0 0;"><a href="${safeInviteUrl}" style="display:inline-block;padding:12px 22px;border-radius:9px;background:#3987e8;color:#fff;text-decoration:none;font-size:14px;font-weight:700;">Continue Registration</a></p>
      <p style="margin:18px 0 0;font-size:13px;line-height:1.6;color:#718096;">If you were not expecting this invitation from MetaMinds Pvt. Ltd., you can safely ignore this email. This link can only be used once.</p>`,
  });
  return {
    subject: "Employee Onboarding Invitation | MetaMinds Pvt. Ltd.",
    text: `Hello ${name},\n\nYou have been invited by MetaMinds Pvt. Ltd. to complete your official employee onboarding and portal registration (profile & camera headshot, email OTP verification, role/department setup, and encrypted KYC/academic documents) for CEO approval and Employee ID issuance.\n\nOpen this one-time private link by ${expiresAt}:\n${inviteUrl}\n\nIf you were not expecting this invitation, you can safely ignore this email.`,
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
        <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#53647a;">You can now sign in to the MetaMinds People Portal using this Employee ID (<strong>${safeEmployeeId}</strong>) or your registered email address (<strong>${safeEmail}</strong>), along with the password you created during registration.</p>
        <div style="margin:22px 0;padding:18px 20px;border:1px solid #dbe8f8;border-radius:12px;background:#f8fbff;">
          <div style="margin-bottom:8px;font-size:11px;font-weight:700;letter-spacing:1.3px;color:#2569b6;">AUTHENTICATOR APP SETUP REQUIRED (DAILY OFFICE-HOURS LOGIN)</div>
          <p style="margin:0 0 10px;font-size:13.5px;line-height:1.65;color:#334d6e;">When signing in during office hours, MetaMinds requires a 6-digit Authenticator verification code once per day (valid for that whole day; asked again on the next day).</p>
          <p style="margin:4px 0;font-size:13.5px;color:#40536b;"><strong>Best Authenticator Apps:</strong> <strong>Google Authenticator</strong> (recommended) or <strong>Microsoft Authenticator</strong> — any standard TOTP Authenticator app works.</p>
          <p style="margin:8px 0 4px;font-size:13.5px;color:#40536b;"><strong>Step 1 — Download:</strong> Install <strong>Google Authenticator</strong> or <strong>Microsoft Authenticator</strong> from Google Play Store (Android) or Apple App Store (iPhone).</p>
          <p style="margin:4px 0;font-size:13.5px;color:#40536b;"><strong>Step 2 — Use Company Email in App:</strong> Sign into / label the Authenticator account using your exact registered email: <strong>${safeEmail}</strong>.</p>
          <p style="margin:4px 0;font-size:13.5px;color:#40536b;"><strong>Step 3 — Link MetaMinds at First Sign-In:</strong> Sign in to the MetaMinds Portal during office hours, scan the QR code shown on screen (or enter the Manual Setup Key), and enter your 6-digit code.</p>
          <p style="margin:4px 0;font-size:13.5px;color:#40536b;"><strong>Step 4 — Whole-Day Access:</strong> Once verified, your Authenticator check stays active for the entire day and will ask again the next day during office hours.</p>
        </div>
        <div style="margin:18px 0 22px;padding:14px 16px;border:1px solid #f59e0b;border-radius:10px;background:#fffbeb;color:#92400e;">
          <strong style="display:block;margin-bottom:4px;font-size:13px;">&#9888;&#65039; WARNING: Use the exact same email given to the company</strong>
          <span style="font-size:13px;line-height:1.6;">The email used in your Authenticator app and verification prompt must match <strong>${safeEmail}</strong>. Using any other Gmail/email address will trigger a mismatch warning and prevent sign-in.</span>
        </div>
        <p style="margin:22px 0 0;"><a href="${safePortalUrl}" style="display:inline-block;padding:12px 22px;border-radius:9px;background:#3987e8;color:#fff;text-decoration:none;font-size:14px;font-weight:700;">Proceed to Sign In</a></p>`,
  });
  return {
    subject: `Employee Account Approved · Employee ID: ${employeeId} | MetaMinds Pvt. Ltd.`,
    text: `Hello ${name}, your employee account has been approved by the CEO! Your official Employee ID is ${employeeId}.\n\nAUTHENTICATOR SETUP REQUIRED (DAILY OFFICE-HOURS LOGIN):\n1. Download Google Authenticator (recommended) or Microsoft Authenticator from Google Play Store or App Store.\n2. Open the app using the exact same email given to MetaMinds: ${email || "your registered email"}.\n3. On your first office-hours sign-in at ${portalUrl}, scan the QR code or enter the Setup Key, confirm your email, and enter the 6-digit code.\n4. Once verified, it works for that whole day and asks again on the next day.\n\nWARNING: Use the exact same email given to the company (${email || "your registered email"}). If the Authenticator email and registered email do not match, login will be blocked.\n\nSign in here: ${portalUrl}`,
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
