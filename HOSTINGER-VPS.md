# Hostinger VPS deployment

This project is a Node.js application, not a static-only website. The Node.js server serves both the company website and employee portal, and handles authentication, invitations, email, and SQLite persistence. Uploading the ZIP contents to `public_html` alone will not run the application.

## Requirements

- Hostinger VPS with SSH access and a domain pointed to the VPS.
- Node.js 24 or newer (`package.json` requires Node.js 24).
- A reverse proxy such as Nginx, with HTTPS enabled for the domain.
- A persistent writable data directory outside the public web root.

## Upload and install

Upload and extract the ZIP to a private application directory such as `/opt/metaminds-dashboard`. Do not extract the source into `public_html`.

```sh
cd /opt/metaminds-dashboard
node --version
npm ci --omit=dev
```

The ZIP includes the production `dist/` build, so production startup does not need Vite or the development dependencies. To rebuild after changing source code, install all dependencies with `npm ci` and run `npm run build`.

## Configure the environment

Copy `.env.example` to `.env` and set production values. Keep `.env` out of Git and prevent other users from reading it.

```dotenv
NODE_ENV=production
HOST=127.0.0.1
PORT=3001
APP_URL=https://your-domain.example
DATA_DIR=/var/lib/metaminds-portal
COMPANY_TIMEZONE=Asia/Kolkata
EMAILJS_SERVICE_ID=
EMAILJS_TEMPLATE_ID=
EMAILJS_PUBLIC_KEY=
EMAILJS_PRIVATE_KEY=
EMAILJS_FROM_NAME=MetaMinds Pvt. Ltd.
```

Use the real HTTPS domain in `APP_URL`. Configure EmailJS values in the server environment; do not put real keys in the ZIP or source control. The `DATA_DIR` must be writable by the Node.js service account and outside the public web root. The app creates its SQLite database, migrations, and encryption key there on first startup.

```sh
sudo mkdir -p /var/lib/metaminds-portal
sudo chown -R <service-user>:<service-group> /var/lib/metaminds-portal
chmod 600 .env
```

## Create the initial administrator

Start the app once or run the setup command from the project directory with the production environment loaded:

```sh
npm run setup:admin
```

Press Enter to use `support.metaminds@gmail.com`, then enter a unique temporary portal password when prompted. It is not echoed. Never reuse the mailbox password or commit the portal password to Git. Enroll an authenticator on first sign-in and change the temporary portal password after signing in. Never copy a local development database or use shared sample accounts in production.

## Run and publish

Run the app as a persistent service (for example, with systemd or PM2) using `npm start`. Configure the web server and domain so requests to the HTTPS domain are reverse-proxied to `http://127.0.0.1:3001`. Keep port 3001 private to the VPS; expose only the HTTPS web ports. Configure TLS through Hostinger or the VPS reverse proxy. The production process now requires both `HOST` and `PORT` to be set explicitly; use the VPS loopback address and a private application port as shown above.

Check `https://your-domain.example/api/health` after the service and HTTPS proxy are ready. Keep the database and `.application-key` together in `DATA_DIR` and back both up securely.
