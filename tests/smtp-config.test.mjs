import test from "node:test";
import assert from "node:assert/strict";
import { COMPANY_SUPPORT_EMAIL, WEBSITE_SUPPORT_EMAIL, getEmailJsConfiguration, getResendConfiguration, getSmtpConfiguration } from "../src/smtp-config.mjs";

test("EmailJS uses the project Gmail sender by default and supports explicit sender settings", () => {
  const incomplete = getEmailJsConfiguration({
    EMAILJS_SERVICE_ID: "service_test",
    EMAILJS_TEMPLATE_ID: "template_test",
    EMAILJS_PUBLIC_KEY: "public_test",
  });
  assert.equal(incomplete.configured, false);
  assert.match(incomplete.message, /EMAILJS_PRIVATE_KEY/);
  assert.equal(incomplete.fromEmail, COMPANY_SUPPORT_EMAIL);
  assert.equal(incomplete.replyTo, COMPANY_SUPPORT_EMAIL);

  const complete = getEmailJsConfiguration({
    EMAILJS_SERVICE_ID: "service_test",
    EMAILJS_TEMPLATE_ID: "template_test",
    EMAILJS_PUBLIC_KEY: "public_test",
    EMAILJS_PRIVATE_KEY: "private_test",
    EMAILJS_FROM_EMAIL: "onboarding@metamindspvtltd.in",
    EMAILJS_REPLY_TO: "support@metamindspvtltd.in",
  });
  assert.equal(complete.configured, true);
  assert.equal(complete.fromEmail, "onboarding@metamindspvtltd.in");
  assert.equal(complete.replyTo, "support@metamindspvtltd.in");

  const invalidSender = getEmailJsConfiguration({
    EMAILJS_SERVICE_ID: "service_test",
    EMAILJS_TEMPLATE_ID: "template_test",
    EMAILJS_PUBLIC_KEY: "public_test",
    EMAILJS_PRIVATE_KEY: "private_test",
    EMAILJS_FROM_EMAIL: "not-an-email",
  });
  assert.equal(invalidSender.configured, false);
  assert.match(invalidSender.message, /EMAILJS_FROM_EMAIL/);
});

test("SMTP setup is incomplete when Gmail credentials are missing", () => {
  const configuration = getSmtpConfiguration({
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
    SMTP_USER: "people@example.com",
    SMTP_PASSWORD: "",
    SMTP_FROM: "people@example.com",
  });

  assert.equal(configuration.configured, false);
  assert.match(configuration.message, /SMTP_USER and SMTP_PASSWORD must both be set/);
});

test("SMTP setup accepts a complete authenticated provider configuration", () => {
  const configuration = getSmtpConfiguration({
    SMTP_HOST: "smtp.gmail.com",
    SMTP_PORT: "465",
    SMTP_SECURE: "true",
    SMTP_USER: "people@example.com",
    SMTP_PASSWORD: "test-app password",
    SMTP_FROM: "people@example.com",
  });

  assert.equal(configuration.configured, true);
  assert.equal(configuration.transport.secure, true);
  assert.equal(configuration.transport.requireTLS, true);
  assert.deepEqual(configuration.transport.auth, {
    user: "people@example.com",
    pass: "test-apppassword",
  });
});

test("SMTP setup requires STARTTLS when implicit TLS is not selected", () => {
  const configuration = getSmtpConfiguration({
    SMTP_HOST: "smtp.example.com",
    SMTP_PORT: "587",
    SMTP_SECURE: "false",
    SMTP_USER: "people@example.com",
    SMTP_PASSWORD: "secret",
    SMTP_FROM: "people@example.com",
  });

  assert.equal(configuration.configured, true);
  assert.equal(configuration.transport.secure, false);
  assert.equal(configuration.transport.requireTLS, true);
  assert.equal(configuration.transport.tls.rejectUnauthorized, true);
});

test("plaintext SMTP is allowed only for unauthenticated local development tests", () => {
  const configuration = getSmtpConfiguration({
    NODE_ENV: "development",
    SMTP_ALLOW_INSECURE_LOCALHOST: "true",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "2525",
    SMTP_FROM: "portal@example.test",
  });

  assert.equal(configuration.configured, true);
  assert.equal(configuration.transport.requireTLS, false);
  assert.equal(configuration.transport.auth, undefined);
});

test("SMTP setup rejects invalid ports and partial credentials", () => {
  const configuration = getSmtpConfiguration({
    SMTP_HOST: "smtp.example.com",
    SMTP_PORT: "70000",
    SMTP_USER: "people@example.com",
    SMTP_FROM: "people@example.com",
  });

  assert.equal(configuration.configured, false);
  assert.match(configuration.message, /SMTP_PORT must be a valid port/);
  assert.match(configuration.message, /SMTP_USER and SMTP_PASSWORD must both be set/);
});

test("Resend HTTPS mail configuration validates key, verified sender, and defaults", () => {
  const missing = getResendConfiguration({});
  assert.equal(missing.configured, false);
  assert.match(missing.message, /RESEND_API_KEY/);
  assert.equal(missing.fromEmail, WEBSITE_SUPPORT_EMAIL);
  assert.equal(missing.replyTo, WEBSITE_SUPPORT_EMAIL);

  const invalidSender = getResendConfiguration({
    RESEND_API_KEY: "re_test_12345",
    RESEND_FROM_EMAIL: "not-an-email",
  });
  assert.equal(invalidSender.configured, false);
  assert.match(invalidSender.message, /RESEND_FROM_EMAIL/);

  const ready = getResendConfiguration({
    RESEND_API_KEY: "re_live_example_key",
    RESEND_FROM_EMAIL: "support@metamindspvtltd.in",
    RESEND_FROM_NAME: "MetaMinds HR",
  });
  assert.equal(ready.configured, true);
  assert.equal(ready.fromEmail, "support@metamindspvtltd.in");
  assert.equal(ready.fromHeader, "MetaMinds HR <support@metamindspvtltd.in>");
  assert.equal(ready.replyTo, "support@metamindspvtltd.in");
  assert.equal(ready.apiBaseUrl, "https://api.resend.com");
});
