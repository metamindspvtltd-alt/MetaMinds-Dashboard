import test from "node:test";
import assert from "node:assert/strict";
import {
  applicationInviteEmail,
  resolveEmailLogoSrc,
} from "../src/email-templates.mjs";
import {
  buildEmailJsTemplateParams,
  emailJsTemplateParamsByteLength,
  EMAILJS_TEMPLATE_PARAMS_MAX_BYTES,
} from "../src/emailjs-template-params.mjs";

test("EmailJS invitation variables stay under 50 KB and target the entered recipient", () => {
  const recipient = "candidate@example.test";
  const invitationUrl = "http://localhost:4173/employee/?invite=sample-token";
  const email = applicationInviteEmail({
    name: "Example Candidate",
    inviteUrl: invitationUrl,
    expiresAt: "Jan 1, 2027, 12:00 PM",
    appUrl: "http://localhost:4173",
  });
  const templateParams = buildEmailJsTemplateParams(
    { fromName: "MetaMinds Pvt. Ltd." },
    {
      to: recipient,
      subject: email.subject,
      text: email.text,
      html: email.html,
      meta: { fullName: "Example Candidate", inviteUrl: invitationUrl },
      logoUrl: resolveEmailLogoSrc("http://localhost:4173"),
    },
  );
  const byteLength = emailJsTemplateParamsByteLength(templateParams);

  assert.equal(templateParams.to_email, recipient);
  assert.equal(templateParams.email, recipient);
  assert.equal(templateParams.from_email, "support.metaminds@gmail.com");
  assert.equal(templateParams.reply_to, "support.metaminds@gmail.com");
  assert.ok(!templateParams.message_html.includes("data:image/"));
  assert.ok(templateParams.message_html.includes(invitationUrl));
  assert.equal(templateParams.logo_url, "");
  assert.ok(byteLength <= EMAILJS_TEMPLATE_PARAMS_MAX_BYTES);
  assert.ok(byteLength < 50 * 1024);
});

test("EmailJS uses its configured company-domain sender and reply-to", () => {
  const params = buildEmailJsTemplateParams(
    {
      fromName: "MetaMinds Pvt. Ltd.",
      fromEmail: "onboarding@metamindspvtltd.in",
      replyTo: "support@metamindspvtltd.in",
    },
    {
      to: "candidate@example.test",
      subject: "Invitation",
      text: "Complete registration.",
      html: "<p>Complete registration.</p>",
    },
  );

  assert.equal(params.from_email, "onboarding@metamindspvtltd.in");
  assert.equal(params.reply_to, "support@metamindspvtltd.in");
});

test("EmailJS preserves a public HTTPS logo URL without embedding image data", () => {
  const logoUrl = "https://example.test/Company_Logo.png";
  const templateParams = buildEmailJsTemplateParams(
    {},
    {
      to: "candidate@example.test",
      subject: "Invitation",
      text: "Complete registration.",
      html: `<table><tr><td><img src="${logoUrl}" alt="MetaMinds" /></td></tr></table>`,
      logoUrl,
    },
  );

  assert.equal(templateParams.logo_url, logoUrl);
  assert.ok(templateParams.message_html.includes(logoUrl));
});

test("EmailJS invitation uses the high-resolution website logo through its HTTPS asset path", () => {
  const appUrl = "https://portal.example.test";
  const email = applicationInviteEmail({
    name: "Example Candidate",
    inviteUrl: `${appUrl}/employee/?invite=sample-token`,
    expiresAt: "Jan 1, 2027, 12:00 PM",
    appUrl,
  });
  const logoUrl = `${appUrl}/MetaMinds/METAMINDS.png`;
  const templateParams = buildEmailJsTemplateParams(
    {},
    {
      to: "candidate@example.test",
      subject: email.subject,
      text: email.text,
      html: email.html,
      logoUrl: resolveEmailLogoSrc(appUrl),
    },
  );

  assert.equal(templateParams.logo_url, logoUrl);
  assert.ok(templateParams.message_html.includes(logoUrl));
  assert.ok(!templateParams.message_html.includes("data:image/"));
  assert.ok(emailJsTemplateParamsByteLength(templateParams) <= EMAILJS_TEMPLATE_PARAMS_MAX_BYTES);
});
