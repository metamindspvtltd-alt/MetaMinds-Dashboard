# Environment variables

Configure production variables in Hostinger's app environment. Never commit `.env`, private keys, passwords, database files, backups, or `.application-key`.

| Variable | Production setting | Notes |
|---|---|---|
| `NODE_ENV` | `production` | Enables secure cookies and production request/security policy. |
| `PORT` | Hostinger-provided value | Do not hardcode a port in the managed app; production startup rejects a missing/invalid value. |
| `HOST` | `0.0.0.0` for managed Node Web App | Explicitly required in production. For the SSH/VPS guide use `127.0.0.1` behind a reverse proxy. |
| `APP_URL` | `https://metamindspvtltd.in` | Must be the public HTTPS origin, with no trailing path. Production startup rejects HTTP. |
| `DATA_DIR` | Existing durable private absolute path | Keep outside a versioned deployment directory. Preserve the existing `portal.sqlite` and `.application-key` together; do not point at a new empty directory without an authorized data migration. |
| `COMPANY_TIMEZONE` | `Asia/Kolkata` | Optional; defaults to Asia/Kolkata. |
| `SCHEDULED_START` | `10:00` | Optional attendance schedule setting. |
| `SCHEDULED_END` | `18:00` | Optional attendance schedule setting. |
| `EXPECTED_WORKING_HOURS` | `8` | Optional; annual paid leave is a separate approved policy. |
| `ABSENCE_WARNING_HOURS` | `3` | Optional attendance warning threshold. |
| `ANNUAL_PAID_LEAVE_DAYS` | Leave blank until approved | Do not invent a company entitlement. |
| `RESEND_API_KEY` | Resend API key (`re_...`) | **Recommended** primary transactional email transport (HTTPS port 443, full HTML templates, no blocked SMTP ports). |
| `RESEND_FROM_EMAIL` | Verified sender email (e.g. `support@metamindspvtltd.in`) | Must belong to a domain verified in Resend (defaults to `support.metaminds@gmail.com`). |
| `RESEND_FROM_NAME` | `MetaMinds Pvt. Ltd.` | Optional display name shown in recipient inboxes. |
| `EMAILJS_SERVICE_ID` | Company EmailJS service ID | Fallback provider used when `RESEND_API_KEY` is not set. |
| `EMAILJS_TEMPLATE_ID` | Company EmailJS template ID | Required for configured EmailJS mail delivery. |
| `EMAILJS_PUBLIC_KEY` | Company EmailJS public key | Required for configured EmailJS mail delivery. |
| `EMAILJS_PRIVATE_KEY` | Company EmailJS private key | Secret. Set only in Hostinger's protected environment. |
| `ADMIN_BOOTSTRAP_EMAIL` | Optional initial CEO email (defaults to `support.metaminds@gmail.com`) | Used only when creating the very first CEO account on an empty database. |
| `ADMIN_BOOTSTRAP_PASSWORD` | Optional initial CEO bootstrap password (`>= 12` chars) | Creates the initial CEO account once when no CEO exists yet; change the password in Settings after sign-in and remove this variable. |
| `EMAILJS_FROM_NAME` | `MetaMinds Pvt. Ltd.` | Optional display name. Sender/reply-to is fixed in the app as `support.metaminds@gmail.com`. |
| `COMPANY_LOGO_URL` or `EMAILJS_LOGO_URL` | Optional public HTTPS logo URL | Optional email branding override. |

Legacy `SMTP_*` settings are not the production mail configuration; use EmailJS.

The tracked `.env.example` contains blank placeholders only. When importing it into a hosting panel, fill required production settings and remove unused optional blank entries if the panel refuses empty values. The panel-injected `PORT` must not be overridden by a fixed value.
