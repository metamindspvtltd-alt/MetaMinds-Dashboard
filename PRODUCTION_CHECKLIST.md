# Production readiness checklist

## Before connecting/deploying

- [ ] Select Hostinger's managed Node.js Web App for this full-stack project, not static Git publishing.
- [ ] Connect the app to the repository's `main` branch and enable Hostinger auto-deploy.
- [ ] Protect GitHub `main` with PR review and the required `CI / validate` check; prevent force pushes.
- [ ] Use Node.js 24 or newer and the repository root as the app root.
- [ ] Configure `npm run build`, `npm start`, and `src/server.mjs` as build, start, and entry settings.
- [ ] Set `NODE_ENV=production`, the platform-provided `PORT`, `HOST=0.0.0.0`, and `APP_URL=https://metamindspvtltd.in`.
- [ ] Confirm the actual existing database directory and encryption key path; set a durable `DATA_DIR` outside replaceable release folders. Verify persistence in the Hostinger plan.
- [ ] Configure EmailJS credentials in the hosting environment. Never commit private keys.
- [ ] Make and verify a protected database-plus-key backup before deploying schema changes.
- [ ] Confirm a single application instance. SQLite is not a shared multi-instance database.

## After each deployment

- [ ] Build/deploy logs show dependency installation, Vite build, and custom Node process startup succeeded.
- [ ] `/` shows the company marketing page; `/employee/` opens employee login; `/admin/` opens the unlisted admin entry; `/api/health` returns JSON 200.
- [ ] `GET /api/health` returns HTTP 200 JSON with `ok: true` and `database: "connected"`.
- [ ] `GET /` serves the production marketing site and built asset paths; it does not load `/src/main.tsx`.
- [ ] `GET /MetaMinds/` serves the marketing site and `GET /employee/` serves the React portal.
- [ ] Unknown static assets return 404 rather than the SPA entry point.
- [ ] HTTPS certificate and redirect are valid; production cookies are secure.
- [ ] A test login for every role requires an authenticator code on each new sign-in. Test first-time enrollment and an already-enrolled account.
- [ ] For a new installation, create the first CEO account in the Hostinger app terminal using the same `DATA_DIR`; do not commit bootstrap credentials.
- [ ] Password change revokes other sessions, rotates the current session, and allows a fresh login with the new password.
- [ ] Invitation email delivery reaches the exact candidate address and reply-to/sender uses the company mailbox.
- [ ] Restarting/redeploying preserves the same database and key; no reset command is run.
- [ ] The database backup script creates and verifies a private backup without printing employee/user data.

## Go/no-go

Do not announce production-ready while the public root returns source `index.html`, `/api/health` is missing, the employee route is missing, or deployment/runtime logs show a startup failure. The code review cannot verify hPanel settings, deployment logs, filesystem persistence, backups, DNS, or external network isolation.
