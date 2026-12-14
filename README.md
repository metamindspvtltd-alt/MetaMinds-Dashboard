# Meta Minds people portal

## Static company website

The supplied Meta Minds marketing website is available as a plain HTML, CSS, and JavaScript site under [public/MetaMinds/](./public/MetaMinds/). It is served from the local site root (`/`); the employee portal is available at `/employee/` on the same origin. The website files remain separate from the employee portal application.

The desktop and mobile **Employee Login** links use `employeePortalUrl` in [portal-config.js](./public/MetaMinds/portal-config.js), which points to `/employee/` for the same-origin portal. If the portal is hosted on another path or domain, change that value to its login URL. The contact form endpoint is configured in the same file as `contactApiUrl`; cross-origin hosting requires the API to allow the website origin.

## Repository audit

The workspace was empty: there was no existing frontend, backend, registration source, database, test suite, deployment configuration, or Git metadata to preserve. The public registration URL could not be inspected because the environment's TLS connection failed. The referenced dashboard screenshot was not included in the attached files, so styling follows the written design brief. No remote implementation or company data was assumed.

PHP 8.3 and Node.js 26 were present, but Composer, MySQL, and a PHP SQLite driver were not. The implementation therefore uses React, TypeScript, Vite, a same-origin Node.js API, and Node's built-in SQLite module. This is a runnable foundation for development and workflow validation; it is not a claim that SQLite or this implementation is ready to store production HR records.

## Implemented

- Responsive employee portal with CEO, Team Lead, employee, and intern-facing navigation; employment category is stored separately from account role. The supplied MetaMinds Pvt. Ltd. logo and correct company name appear across the portal's public and signed-in brand surfaces.
- Server-side authentication with scrypt password hashes, email or employee-ID/password sign-in, expiring HttpOnly session cookies, CSRF tokens, login throttling, logout, account activation, and one-time password-reset links. Portal sessions expire after 8 hours.
- Invitation-only employee/intern application flow. The CEO creates a candidate invitation after an interview; candidates need the one-time, seven-day link and must verify its invited email before submitting. Public visitors can sign in but cannot start registration.
- CEO-only application review. Employee records and IDs are created transactionally after approval; an approved applicant can then sign in using the password created during application. Approval and employee ID assignment do not depend on SMTP. If SMTP is unavailable, the decision can still be recorded and the assigned ID is available to the CEO, but email updates are not sent. Applicant access roles cannot be set in the public form.
- Applicants receive an opaque, high-entropy `MM-APP-...` reference for status checks. A separate collision-checked employee ID in the `MM-YYYY-NNNN` format is assigned only after CEO approval. Invitation, application receipt, and approval messages use branded HTML and plain-text SMTP templates.
- Sign-in accepts a work email or an assigned employee ID (`MM-YYYY-NNNN`). Application references are not sign-in credentials. Password-reset links are sent to the approved account's work email and require configured email delivery.
- Private SQLite database and versioned SQL migrations. Activation/reset email bodies are encrypted in the outbox; SMTP delivery is attempted only when configured and delivery state is tracked.
- Employee directory, CEO-controlled team and Team Lead assignment, server-timestamped check-in/check-out, attendance history, hourly attendance reminders, absence-warning exceptions, and leave request/approval records.
- The initial attendance policy is 10 AM–6 PM, eight expected work hours, Monday–Saturday, with a three-hour manager-review threshold. The CEO can adjust shift times and expected hours; the weekly off is currently Sunday.
- Attendance charts distinguish full/partial progress, approved leave, and cases needing manager review. Sample chart values are labeled and never alter live attendance or KPI records.
- Employee IDs use the fixed `MM-YYYY-NNNN` format. Paid-leave entitlements are not configured, potential unpaid leave requires CEO review, and salary deductions are never calculated or applied automatically.
- CEO audit log, notifications, live database-derived dashboard statistics, and an access-restricted payroll screen that remains disabled until approved payroll rules exist.
- People Intelligence workspace with role-scoped operations counts, an in-app assistant for supported attendance/leave/skills questions, a searchable team skills map, employee-owned skill tags, and attendance correction requests with manager review. Assistant responses are deterministic summaries of authorized portal data and are not generated by a third-party AI service.
- Team Work workspace for CEO oversight, Team Lead task assignment to active members of the lead's own team, and employee progress updates. Assignments have one owner, description, priority, due date, audit entries, and in-app notifications. The CEO creates teams and appoints/transfers Team Leads and members in People Directory; Team Leads cannot alter team membership or role access.
- Unit and end-to-end tests use synthetic data only.

## Current limitations and production blockers

This build covers the main onboarding and basic people workflows; it does **not** satisfy every acceptance criterion in the supplied brief. In particular:

- Candidate invitations remain CEO-only. The portal now has a separate HR role for people-directory and attendance review; HR does not receive CEO-only application, settings, payroll, or audit permissions. The marketing site's Employee Login links use the configurable portal URL described above.
- Storage is local SQLite via Node's `node:sqlite` module. It is suitable for a single-instance development setup, not a multi-instance HR production deployment. A reviewed MySQL adapter and a data migration plan are still required.
- Invited candidates upload required 10th, Intermediate, highest education, PAN and Aadhaar documents. They are encrypted in the private local SQLite database and only the CEO can inspect them. Define a retention and deletion policy, and complete an independent privacy/security review before using real identity documents in production.
- Paid leave requests and balances remain blocked until `ANNUAL_PAID_LEAVE_DAYS` is configured from an approved company policy. Unpaid leave requests can still use the approval workflow. The annual entitlement is never guessed or silently defaulted.
- Permission requests/reviews for an absence exception and configurable weekly-off calendars are not yet available in the UI. Attendance correction requests now require an authorized manager review. Sunday is currently treated as the weekly off.
- Payroll API reads, generation, and disbursement are explicitly blocked with HTTP 503 until company-approved salary structures, payable-day rules, statutory deductions, tax treatment, and effective dates are configured. Employee onboarding does not fabricate salary components from the discussed salary field.
- The email outbox runs in the API process. Configure and test a production mail provider, reliable job processing, delivery monitoring, and backup/restore before use.
- Dashboard KPIs and charts use database records; empty charts show a clear no-data state. No demo accounts or employee data are seeded.
- A general roles/permissions editor and account deactivation workflow are not yet available. Team assignment remains CEO-controlled; Team Leads can assign work to their own active employee members.
- Table pagination/sorting, global search, and dedicated correction/exception review screens are not implemented.
- Full database encryption at rest, production backup and restore procedures, retention/deletion automation, external security review, and a MySQL deployment have not been completed.
- Automated coverage includes core calculations, registration-to-activation, attendance, leave, authorization, password reset, Team Lead task assignment, and browser scenarios for attendance, onboarding, accessibility, responsiveness, and the new Team Work workspace. The browser suite does not replace broader security or production-readiness review.

Do not use real employee identity documents, bank details, or payroll data in this build. Previously uploaded legacy identity documents may remain in existing database files and backups until an authorized retention/deletion process is completed. Before production use, complete the blockers above, verify applicable Indian privacy/payroll obligations with qualified professionals, deploy behind HTTPS, and obtain an independent security review.

## Setup

Requirements: Node.js 24 or newer and npm. The built-in `node:sqlite` module is available in Node 24 but remains experimental in that release; the scripts suppress its runtime warning, but that does not change its support status.

```powershell
npm ci
npm run dev
```

Run `npm ci` after checking out or switching branches so Vite dependencies such as `@fontsource/poppins` are installed exactly from the lockfile. If Vite reports that it cannot resolve `@fontsource/poppins/400.css`, rerun `npm ci` from the repository root.

`npm run dev` automatically opens the company website at `http://localhost:4173/`. Click **Employee Login** in the website navigation to open the portal on the same origin at `http://localhost:4173/employee/`. Invitation links use a detected local network address when available; open that link on a phone connected to the same Wi-Fi while the development server is running. For candidates outside the local network, deploy the portal over HTTPS and set `APP_URL` to its public origin. It uses the isolated `.meta-minds-demo` database without automatically creating demo employee records. Stop it with **Ctrl+C**.

## Isolated local demo

`npm run dev` uses the separate `.meta-minds-demo` database and does not automatically create demo accounts or employee records. `npm run demo:setup` is an explicit, optional command for populating that isolated database with synthetic demo data; it clears and reseeds that demo database. Set `DEMO_ADMIN_EMAIL` and `DEMO_ADMIN_PASSWORD` in the ignored `.env` file before running it. Team Lead sample profiles remain for team relationships, but their demo accounts are disabled. The seeder does not print passwords. Do not run it if you want to preserve the current demo data, and never deploy the demo database. `npm run demo` remains an alias for the local demo launcher.

To run the API and production frontend after building:

```powershell
npm run build
npm start
```

Set `APP_URL` to the actual frontend origin. In production, use `NODE_ENV=production`, an HTTPS reverse proxy, and an `https://` `APP_URL`; the API sets `Secure` cookies in production mode.

All roles must enroll an authenticator during first sign-in and verify a current code on every new sign-in. Production startup requires the hosting platform's `PORT` and an explicitly configured `HOST`. See [DEPLOYMENT.md](./DEPLOYMENT.md), [HOSTINGER_GITHUB_SETUP.md](./HOSTINGER_GITHUB_SETUP.md), and [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) before deploying.

## Environment configuration

See [.env.example](./.env.example). Important variables:

- `DATA_DIR`: path to the private SQLite database and application encryption key. By default this is `.meta-minds-portal` under the current OS user's home directory. Keep it outside any public static-file root, restrict OS access, and back up the database and `.application-key` together.
- `APP_URL`, `PORT`, `NODE_ENV`: public origin, API port, and production cookie/security mode.
- Login cookies are browser-session-only, and server restarts invalidate active sign-in sessions. Employees must sign in again after closing the browser or restarting the server.
- `COMPANY_TIMEZONE`, `SCHEDULED_START`, `SCHEDULED_END`, `EXPECTED_WORKING_HOURS`, `ABSENCE_WARNING_HOURS`: initial attendance policy. Defaults are Asia/Kolkata, 10:00–18:00, eight expected hours, and a three-hour manager-review threshold. The scheduler sends an in-app reminder each hour from shift start until check-in or approved leave; the weekly off is Sunday.
- `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, `EMAILJS_PUBLIC_KEY`, `EMAILJS_PRIVATE_KEY`: EmailJS credentials required for all automated company email. Configure them in the server environment; never commit private credentials.
- All company mail uses the fixed sender and reply-to address `support.metaminds@gmail.com`. System alerts are sent to that mailbox; invitation and verification messages still go to their intended candidate or employee recipient. The sender is fixed in the application.
- Email delivery is managed by the server, not the Admin portal. Configure EmailJS credentials through server environment variables.
- The EmailJS template receives the candidate or employee address in `to_email`; it loads the company logo from `/MetaMinds/METAMINDS.png` over HTTPS without embedding base64, and template variables are capped at 48 KiB to stay below EmailJS's 50 KB limit. Set `COMPANY_LOGO_URL` if the asset is hosted elsewhere.
- SMTP settings UI and provider switching are disabled. The legacy SMTP transport remains only for local test runs/future reactivation; production email delivery requires EmailJS.

Application email OTPs are six characters, contain letters and digits, expire after 10 minutes, and are limited to five verification attempts. A private EmailJS key is required so invitations, OTPs, approvals, and password resets can be sent automatically in the background. The application password is activated only after CEO approval.

## Full local data reset

The explicit reset command clears all records from the default private local database, removes its application encryption key and deletes private database backups. It preserves the database schema and migration history. Ordinary `npm run dev` does not reset data. Close the local API before running this command.

```powershell
npm run reset:all
npm run reset:all -- --execute --confirm-delete-all-local-data
npm run setup:admin
```

The first command previews record counts only. The second permanently deletes local app data and private backups and rotates the document encryption key. It refuses a nonlocal configuration or a running API. Create the initial CEO account after the reset. Files exported outside the private database directory are not part of this reset.

## Database, migrations, and tests

Schema migrations live in [migrations/](./migrations/). SQLite initialization applies unapplied, numbered SQL files automatically and stores applied versions in `schema_migrations`. The key entities and relationships are summarized in [docs/database.md](./docs/database.md).

```powershell
npm test
npm run check
npm run build
npm audit
```

The integration test creates an isolated temporary database and synthetic CEO, employee, and Team Lead accounts to exercise contact verification, approval, account access, and role-specific workflows using mock SMTP and Twilio endpoints. It does not use company records or contact real providers. No demo credentials or test accounts are added to the normal application database.
