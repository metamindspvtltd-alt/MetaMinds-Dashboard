# MetaMinds Dashboard: Pre-change Production Audit

Audit date: 2026-12-17  
Target: `https://metamindspvtltd.in/`  
Repository reviewed: `metamindspvtltd-alt/MetaMinds-Dashboard`, branch `Vijay`

## Executive summary

**Status: NOT READY for the requested Hostinger Git deployment until the runtime and deployment mode are corrected and verified.**

The public domain was reachable during this read-only audit, but it returned the repository's development `index.html`, which loads `/src/main.tsx` directly. The same domain returned 404 for `/api/health` and `/employee/`. This is direct evidence that the production site is not currently serving the built React app together with the custom Node API. The exact Hostinger product/configuration that produced this is not visible from the public site, so the report does not claim to have inspected hPanel or deployment logs.

The project also declares Node `>=26`, while Hostinger's managed Node.js Web App documentation lists Node 18, 20, 22, and 24. Hostinger documents choosing the closest supported version below an unsupported requested version; the project's requested floor is therefore incompatible with the documented runtime selection. The app uses `node:sqlite`, available in Node 24 but still marked experimental there; a clean Node 24 install, build, and startup must be verified before calling the compatibility risk resolved.

The review additionally confirmed the three security findings below. The proposed fixes are limited to authentication/session handling and production startup configuration. No production database or Hostinger settings were accessed or changed.

## Findings

| # | Severity | Evidence | Finding | Confidence |
|---|---|---|---|---|
| 1 | 🟠 HIGH | Public `GET /` returned source `index.html` referencing `/src/main.tsx`; public `GET /api/health` and `/employee/` returned 404. | The live deployment is not serving the built app and API. Most likely deployment-mode/root/output configuration, but the actual hPanel configuration and logs are unavailable. | 10/10 (observed symptoms); 7/10 (specific Hostinger misconfiguration) |
| 2 | 🟠 HIGH | `package.json` requires `node >=26`; Hostinger managed Node Web Apps document Node 18/20/22/24 and fallback to the closest supported lower version. | Declared runtime is outside the documented Hostinger support range. Node 24 compatibility of this app is not yet demonstrated. | 9/10 |
| 3 | 🟡 MEDIUM | `src/server.mjs`: login MFA condition is limited to role `employee`, within configured office hours, and only when not verified that day. | CEO/team-lead accounts bypass MFA, and employee logins outside the office-hours window or after one daily verification do not require a second factor. | 9/10 |
| 4 | 🟡 MEDIUM | `src/server.mjs`: `/api/auth/change-password` changes the password hash but does not invalidate any existing sessions. | Previously issued sessions remain usable after password change. | 9/10 |
| 5 | 🟡 MEDIUM | `src/server.mjs`: default bind host is `0.0.0.0`. | The service listens on every interface if `HOST` is unset. Whether this is externally reachable depends on Hostinger's network isolation/proxy and cannot be established from this repository or public responses. Changing to loopback without confirming Hostinger's networking could make the app unreachable. | 8/10 (configuration); 4/10 (external exploitability) |
| 6 | ⚪ LOW | `src/server.mjs` defaults `APP_URL` to localhost and production startup requires HTTPS. | Production startup depends on correctly setting `APP_URL` to the public HTTPS origin. A missing/wrong Hostinger environment value can prevent the custom server from starting; no hPanel values or logs were available to confirm this happened. | 9/10 (code behavior); 3/10 (production occurrence) |
| 7 | ⚪ LOW | `src/database.mjs` defaults database/key storage under the process user's home directory; `DATA_DIR` can override it. | Production persistence relies on the home directory being durable and shared across deployment versions. The actual Hostinger plan's filesystem behavior and configured data path were not accessible. | 8/10 (code behavior); 4/10 (Hostinger behavior) |

## Evidence and scope

- Read-only public checks: `https://metamindspvtltd.in/`, `/api/health`, and `/employee/`.
- Reviewed runtime manifest/lockfile, server startup and authentication routes, database path/key/migration setup, Vite configuration, frontend API client, existing test coverage, and deployment documentation.
- `npm audit` and `npm audit --omit=dev` reported zero advisories at audit time.
- Hostinger documentation reviewed: managed Node.js version support, Git deployment stages, and app/framework configuration guidance. Those docs do not reveal this account's selected framework, entry file, environment variables, persistent storage, build logs, or runtime logs.
- Production records, credentials, DNS, deployment settings, and server logs were not accessed.

## Confirmed causes versus unverified deployment causes

**Confirmed live-site condition:** The public root is serving the unbuilt source entry and the public API/employee routes are missing. That is sufficient to explain a blank/non-working production portal, but it does not identify which Hostinger control caused it.

**Confirmed compatibility defect:** The package's Node floor is higher than Hostinger's documented managed runtime versions. Hostinger's runtime fallback may select Node 24, but the application must be validated on that version before changing the declared engine floor.

**Not confirmed without hPanel/log access:** Whether the Git deployment used Hostinger's generic static Git publishing or the managed Node.js Web App; whether its framework was auto-detected as Vite/static instead of configured as a custom Node server; whether `src/server.mjs` is selected as entry; whether `APP_URL`, `PORT`, and `DATA_DIR` are set; and whether a deployment failed during install, build, or startup.

## Safe repair and verification plan

1. Reproduce clean install, production build, and startup under Node 24 without touching project or production data. Confirm the public app uses the production `dist` output and the custom `src/server.mjs` process serves frontend routes and `/api/health`.
2. Set the supported Node engine range only after that compatibility check. Document the Hostinger managed Node Web App configuration explicitly: project root, custom Node server entry, `npm run build`, runtime `npm start`, `process.env.PORT`, and HTTPS `APP_URL`. Do not describe generic static Git publishing as a deployment for this full-stack app.
3. Require MFA for every role and every new login session; preserve the existing authenticator setup/recovery UX and add regression coverage.
4. On password change, invalidate all prior sessions and rotate the current session so the user remains securely signed in.
5. Make the production bind policy explicit without assuming Hostinger's private networking. Keep the platform-supplied port; document and validate the expected `HOST` setting against Hostinger's managed proxy before production rollout.
6. Document durable `DATA_DIR` and key/database backup/restore. Do not initialize a new production data directory or run migrations against production during this work.
7. Run the existing automated test suite plus targeted Node 24 install/build/start checks. Record any environment-specific validation that remains unavailable.

## Pre-change state

No application source files, production settings, or production data have been changed as part of this audit. This report is the pre-change deliverable; implementation and full verification follow separately.
