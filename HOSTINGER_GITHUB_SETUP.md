# Hostinger GitHub deployment setup

The dashboard repository is a Node.js full-stack application, not a static React export. Hostinger's generic Git publishing to `public_html` copies source files but does not run the Node API. That matches the observed live symptom: the public root served source HTML referencing `/src/main.tsx`, while `/api/health` and `/employee/` returned 404.

## Configure the correct Hostinger app

1. In hPanel, create or select a **Node.js Web App** and connect the GitHub repository. Do not connect this project using only the static website Git-to-`public_html` publishing feature.
2. Select the repository root as the application root; `package.json`, `src/`, `migrations/`, `public/`, and `index.html` must be at that root.
3. Set Node.js to 24 or newer. The project is validated against Node 24.
4. Select the custom/Other Node app option if Hostinger detects Vite as a static frontend. Configure:
   - Build command: `npm run build`
   - Start command: `npm start`
   - Server entry: `src/server.mjs`
   - Output directory: leave blank when the custom Node entry serves `dist/`.
5. Add environment variables in the protected Hostinger app settings:
   - `NODE_ENV=production`
   - `HOST=0.0.0.0`
   - `PORT`: leave to Hostinger's process environment; do not replace it with a fixed value.
   - `APP_URL=https://metamindspvtltd.in`
   - `DATA_DIR`: the existing durable private database path. Verify the current database/key location first.
   - EmailJS service/template/public/private keys, if production email is required.
6. Deploy and inspect build/runtime logs. Confirm the application process starts from `src/server.mjs`; a successful static asset upload alone does not mean the backend is running.
7. Verify:
   - `https://metamindspvtltd.in/` serves built marketing content and production assets, not `/src/main.tsx`.
   - `https://metamindspvtltd.in/MetaMinds/` serves the company site.
   - `https://metamindspvtltd.in/employee/` serves the React employee portal.
   - `https://metamindspvtltd.in/api/health` returns HTTP 200 JSON.

## If it still fails

Do not reset or replace the production database. Check, in order:

1. Hostinger app type and Git deployment root.
2. framework selection, build output, and custom entry file.
3. dependency/build logs and the runtime's `PORT`, `HOST`, `APP_URL`, and `DATA_DIR`.
4. whether the app process is running and whether `/api/health` is reaching it.
5. Hostinger's configured persistent path and its access permissions.

The application repository cannot inspect your hPanel settings or deployment logs. If all route checks still fail, those logs and the selected app settings are needed to identify the remaining Hostinger-side cause.
