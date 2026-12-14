# Production deployment

The application is a full-stack Node.js app: a Vite-built React frontend and a same-origin Node API backed by SQLite. It is not deployable by copying the repository root to a static `public_html` directory.

## Hostinger managed Node.js Web App

Use Hostinger's managed **Node.js Web App** Git deployment, not its static Git-to-`public_html` publishing flow.

1. Connect the GitHub repository and deploy from its repository root (the directory containing `package.json`).
2. Select Node.js 24 or newer. Node 24 was validated locally with a clean dependency install, production build, and server smoke test.
3. Configure the app as a custom Node server (Hostinger's **Other**/custom app option where framework selection is shown), with:
   - Build command: `npm run build`
   - Start command: `npm start`
   - Entry file: `src/server.mjs`
   - Output directory: leave unset when the custom server entry is selected; the server serves the Vite `dist/` build itself.
4. Configure production environment variables as described in [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md). The host supplies `PORT`; set `HOST=0.0.0.0`, `NODE_ENV=production`, and the HTTPS public `APP_URL`.
5. Before deployment, identify the existing production `DATA_DIR` and confirm that it is outside versioned/replaced deployment directories and persists across releases. Keep `portal.sqlite` and `.application-key` together. Do not select a new empty directory if the existing database is elsewhere.
6. Confirm from Hostinger's deployment and runtime logs that install, build, and `src/server.mjs` startup all succeeded.
7. Smoke-test `/`, `/MetaMinds/`, `/employee/`, and `/api/health`. The root response must reference built assets and must not reference `/src/main.tsx`; the API health response must be JSON with HTTP 200.

The custom Node server serves both the public site and React employee portal from `dist/`, and handles `/api/*`. A static-only deployment can publish source HTML while leaving the API and SPA routes unavailable.

## Hostinger VPS with SSH

For a VPS, use the separate [HOSTINGER-VPS.md](./HOSTINGER-VPS.md) guide. It uses a private loopback bind behind an HTTPS reverse proxy and is not interchangeable with the managed Node Web App configuration.

## Safe release sequence

1. Back up the current database and encryption key using [DATABASE_BACKUP.md](./DATABASE_BACKUP.md).
2. Confirm `DATA_DIR` points to the existing database before starting a new release. Keep a second protected backup outside the release.
3. Deploy code and build output. Never commit `.env`, EmailJS private keys, SQLite files, backups, or `.application-key`.
4. Check the deployment log, `/api/health`, public home page, and employee portal routes.
5. Sign in with a test account and verify authenticator setup/challenge, logout, and one representative dashboard workflow.
6. If health or routes fail, use Hostinger's build/runtime logs to distinguish dependency, build, startup, environment, filesystem, and routing failures. Do not reset the database as a troubleshooting step.

See [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) for the complete release gate.
