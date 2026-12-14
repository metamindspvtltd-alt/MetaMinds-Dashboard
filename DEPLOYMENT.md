# Production deployment

The application is a full-stack Node.js app: a Vite-built React frontend and a same-origin Node API backed by SQLite. It is not deployable by copying the repository root to a static `public_html` directory.

## Hostinger managed Node.js Web App

Use Hostinger's managed **Node.js Web App** Git deployment, not its static Git-to-`public_html` publishing flow.

1. Connect the GitHub repository and deploy from its repository root (the directory containing `package.json`).
2. Select `main` as the deployment branch and enable automatic deployment on updates to that branch.
3. Select Node.js 24 or newer. Node 24 is used by CI and validated with a clean install, production build, route smoke test, and application tests.
4. Configure the app as a custom Node server (Hostinger's **Other**/custom app option where framework selection is shown), with:
   - Build command: `npm run build`
   - Start command: `npm start`
   - Entry file: `src/server.mjs`
   - Output directory: leave unset when the custom server entry is selected; the server serves the Vite `dist/` build itself.
5. Configure production environment variables as described in [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md). The host supplies `PORT`; set `HOST=0.0.0.0`, `NODE_ENV=production`, and the HTTPS public `APP_URL`.
6. Before deployment, identify the existing production `DATA_DIR` and confirm that it is outside versioned/replaced deployment directories and persists across releases. Keep `portal.sqlite` and `.application-key` together. Do not select a new empty directory if the existing database is elsewhere.
7. Confirm from Hostinger's deployment and runtime logs that install, build, and `src/server.mjs` startup all succeeded.
8. Smoke-test `/`, `/MetaMinds/`, `/employee/`, `/admin/`, and `/api/health`. The root must show the marketing page, `/employee/` opens the employee login, `/admin/` opens the unlisted admin entry, and `/api/health` returns JSON with HTTP 200.

The custom Node server serves both the public site and React employee portal from `dist/`, and handles `/api/*`. A static-only deployment can publish source HTML while leaving the API and SPA routes unavailable.

The public site's **Employee Login** links go to `/employee/`. The private admin entry is `/admin/` and is not shown in public navigation; authentication and server-side role authorization—not the URL's obscurity—protect admin features.

## Main-branch release flow

The GitHub workflow [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs on pull requests to `main` and on pushes to `main`. It installs from the lockfile, type-checks, builds the app, starts the built production server for route smoke checks, and runs the test suite on Node 24.

For a protected release process:

1. In GitHub repository settings, add a ruleset for `main` that requires pull requests and the `CI / validate` check; disallow force pushes and deletion.
2. Develop on a feature branch, open a pull request to `main`, and wait for CI to pass.
3. Merge the reviewed pull request. Hostinger's Node Web App then pulls the new `main` commit and builds/starts it automatically.
4. Verify Hostinger's deployment log and public routes after deployment completes.

CI does not deploy to Hostinger itself. Hostinger's connected-app branch and auto-deploy settings must be configured in hPanel. A direct push can deploy immediately if branch protection is not enabled.

## Initial administrator

If your Hostinger deployment panel supports environment variables on first boot, you can set `ADMIN_BOOTSTRAP_EMAIL=support.metaminds@gmail.com` and a strong initial `ADMIN_BOOTSTRAP_PASSWORD` (`>= 12` characters) before starting the Node app once. The server creates the CEO account automatically only when no CEO exists yet in `DATA_DIR` (existing accounts and rotated passwords are never overwritten). After signing in and completing your first-time authenticator setup, change your CEO password in **Settings -> Identity & Security -> Account Security & Password** and remove `ADMIN_BOOTSTRAP_PASSWORD` from Hostinger's environment variables.

Alternatively, run the setup command in the Hostinger app terminal using the same `DATA_DIR` configured for the running service:

```sh
DATA_DIR=/the/existing/private/data/path npm run setup:admin
```

Press Enter at the email prompt to use `support.metaminds@gmail.com`, then enter a unique portal password at the hidden prompt. Never commit passwords or secrets to GitHub, `.env.example`, or deployment ZIPs.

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
