# Security review and remediation status

This report follows the pre-change evidence in [PRODUCTION_AUDIT.md](./PRODUCTION_AUDIT.md). Code changes are local to this repository; no production deployment, Hostinger settings, production database, or credentials were accessed or changed.

| # | Severity | Area | Finding | Local remediation |
|---|---|---|---|---|
| 1 | 🟡 MEDIUM | `src/server.mjs`, `src/features/auth/Login.tsx` | MFA previously applied only to employees during office hours and once per day; CEO/team-lead roles could bypass it. | Every successful password login now requires an authenticator challenge; enrollment occurs at first sign-in and an existing TOTP code is required on every later sign-in. Regression tests cover privileged roles, same-day re-login, and an out-of-hours login. |
| 2 | 🟡 MEDIUM | `src/server.mjs` | Password changes left existing sessions valid. | Password change revokes every existing session, creates a rotated session for the current browser, and returns the new CSRF token. Regression coverage checks the current browser remains signed in and a second session is rejected. |
| 3 | 🟡 MEDIUM | `src/server.mjs` | Production silently defaulted to listening on all interfaces and a fixed development port when host settings were omitted. | Production now requires an explicit valid platform `PORT` and `HOST`; the managed Node Web App guide specifies `HOST=0.0.0.0`, while the VPS guide uses loopback behind a reverse proxy. External reachability still depends on Hostinger's isolation and firewall and must be confirmed from the account. |

## Deployment findings

- The public domain was observed serving the development `index.html` (`/src/main.tsx`) while `/api/health` and `/employee/` returned 404. This repository cannot inspect or change Hostinger's selected product, app root, custom entry file, deployment logs, or DNS. The deployment guide now distinguishes static Git publishing from the required managed Node app.
- The package engine floor is `>=24`. A clean Node 24 install, production build, and local production-server smoke test succeeded. `node:sqlite` is available but remains experimental in Node 24; keep a single app instance and validate the hosting plan's data persistence.
- npm audit reported zero advisories at audit time; that is not a guarantee against future advisories.
- No independent penetration test, external security review, privacy/legal assessment, or production backup restore was performed.

## Operational controls still required

Use TLS, protected Hostinger environment settings, a durable private `DATA_DIR`, paired database/key backups, and a tested restore procedure. Verify Hostinger's process/network isolation for `HOST=0.0.0.0`. Keep SQLite single-instance and do not expose the database, key, `.env`, backup directory, or private documents from a static web root.

The app's security fixes are not live until deployed. Production readiness remains conditional on correcting the Hostinger deployment configuration, reviewing actual deployment/runtime logs, confirming durable storage and a successful backup/restore, and verifying the production smoke checks.
