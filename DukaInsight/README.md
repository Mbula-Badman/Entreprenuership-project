# DukaInsight

DukaInsight is a PostgreSQL-backed sales analytics MVP for Kenyan retailers. It includes account registration and sign-in, isolated sales records per account, CSV import and validation, interactive analysis, forecasts, recommendations, and downloadable CSV/printable reports. Clients land on their business dashboard; administrators land on the system overview.

## Run locally

Requirements: Node.js 20+ and Docker Desktop (or another PostgreSQL server).

1. Copy `.env.example` to `.env`.
2. Replace `SESSION_SECRET` with a random value of at least 32 characters. On PowerShell:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
   ```

3. Start the local database:

   ```powershell
   docker compose up -d db
   ```

4. Install dependencies and start DukaInsight:

   ```powershell
   npm install
   npm start
   ```

5. Open <http://localhost:3000> and create an account.

The server creates the required PostgreSQL tables before handling its first request. Sales imports replace the signed-in account's existing sales dataset, after an in-app confirmation. Use **Settings → Clear all sales data** to delete that account's records. Clients and administrators can change their password from **Settings → Change password** after signing in.

## Administrator access

Set both `ADMIN_EMAIL` and `ADMIN_PASSWORD` in the deployment environment to provision the administrator account. Use a unique password of at least 12 characters (maximum 72 bytes); the email address may also be used as the password if both values are identical. Never commit the real password to `.env.example` or source control. Generate a unique password with `node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))"`. The server stores its bcrypt hash in PostgreSQL. The configured password initializes the account but does not overwrite a password changed in the app on later starts. If the configured email already belongs to a regular account, initialization fails instead of silently promoting it. Removing both variables disables existing admin roles.

After adding or changing these variables in Vercel, redeploy the app and sign in with that email and password. Administrators land in a separate **System control center** rather than a member's sales workspace. It summarizes platform-wide member accounts, sales and revenue, charts the last 12 months of combined revenue, lists recent member transactions, and provides account search, suspension/restoration, and permanent account deletion (including that member's sales data). Only admins can call the admin API; suspended accounts cannot sign in or continue using an existing session.

Clients land on the **Client dashboard** and can download their sales analysis as CSV. The **Business reports** page also lets clients choose a report and download it as CSV or use the browser's print dialog to save a PDF.

## Android app

The native Android app in `android-app` opens the deployed DukaInsight site and uses its existing API and database. It needs an internet connection, supports CSV file selection, and saves exported CSV reports through Android's file picker. To build and install a release APK from PowerShell:

```powershell
cd android-app\android
.\gradlew.bat assembleRelease
adb install -r app\build\outputs\apk\release\app-release.apk
```

The app's start URL is configured in `android-app/android/app/src/main/java/com/dukainsight/dukainsight_app/MainActivity.java`. Its launcher icon uses DukaInsight's forest-green, mint, and amber colors. The APK is debug-signed for direct testing; configure a release signing key before publishing.

## Deploy to Vercel with Neon

The root `server.js` exports the Express app for Vercel Functions and also supports `npm start` for local development.

### 1. Push the project to GitHub

This app is in the existing repository's `DukaInsight` folder. From the repository root, stage and push the app:

```powershell
git add DukaInsight
git commit -m "Deploy DukaInsight full-stack app"
git push origin main
```

Do not add `.env` to GitHub. It is ignored by `.gitignore`.

### 2. Create a Neon database

1. Sign in at [Neon](https://console.neon.tech/) and create a project in a region close to the Vercel function region.
2. Keep the default branch for production. The application creates its `users` and `sales` tables automatically on its first request.
3. If you already have a Neon project, use its existing branch, database, and role.

### 3. Import the repository into Vercel

1. Sign in at [Vercel](https://vercel.com/), choose **Add New → Project**, and import the GitHub repository.
2. Leave the project root as the repository root. Framework preset detection should identify Express; no separate build command is required.
3. Before deploying, connect the existing Neon project using the Neon integration steps below, or add its connection string as an environment variable.

### 4. Connect your existing Neon account

For an existing Neon project, the managed connection is easiest and can create separate Neon branches for Vercel previews:

1. In Neon Console, open **Integrations → Add → Vercel → Install from Vercel Marketplace**. In the Vercel Marketplace, choose Neon under **Connectable Accounts**, then select **Link Existing Neon Account**.
2. Authorize the Vercel team/project you imported.
3. Select your Neon project, production branch, database, and database role. Connect the integration.
4. Confirm Vercel has a `DATABASE_URL` environment variable for Production (and Preview if you plan to use preview deployments). The integration supplies the pooled connection string. This app's PostgreSQL pool reads `DATABASE_URL`.
5. Add a `SESSION_SECRET` environment variable in **Vercel → Project → Settings → Environment Variables**. Generate it locally with:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
   ```

   Add it as a secret for **Production** and **Preview**. You can use the same randomly generated value for both environments; never put it in source control or expose it with a `NEXT_PUBLIC_` prefix.

6. To enable the admin panel, add `ADMIN_EMAIL` and `ADMIN_PASSWORD` as **Production** environment variables. Choose a unique password of at least 12 characters and keep it secret. Add Preview values only if preview deployments should also have admin access.
7. If needed, set `NODE_ENV` to `production` for Production. Vercel normally sets this automatically for production deployments.

Neon's managed integration can set `DATABASE_URL` for you; avoid adding a duplicate value. If your account doesn't offer the integration, open the Neon project's **Connect** dialog, copy the **pooled** connection string (the hostname contains `-pooler`), and add it as the `DATABASE_URL` secret in Vercel. The URI includes Neon TLS settings. Add it separately to Production, Preview, and Development if those environments need database access. The direct/unpooled URI is for admin tasks and migrations, not the app's runtime queries.

### 5. Deploy and verify

1. Click **Deploy**, or push the `main` branch after connecting the Vercel project to deploy.
2. Open the Vercel deployment URL and create a DukaInsight account.
3. Open `<your-vercel-url>/api/health`. A successful response is `{"status":"ok","database":"connected"}`.
4. Sign in, import sales, reload the page, and confirm the records remain available. The PostgreSQL tables are initialized on the first request.
5. In **Vercel → Functions → Logs**, check deployment logs if the health endpoint fails. Confirm the deployment has `DATABASE_URL` and `SESSION_SECRET` in its environment, then redeploy after changing variables.

### 6. Preview environments and production safety

With Neon's managed Vercel integration, preview deployments can use their own Neon branches. If setting variables manually, configure `DATABASE_URL` for both Preview and Production (use a separate Neon branch for previews if possible). Changes to Vercel environment variables apply only to new deployments, so redeploy after changing them.

Before sharing the site with real businesses, use a unique Neon database role/password and strong session secret, keep PostgreSQL credentials server-side, review Neon backups and Vercel access controls, and test registration, login, data isolation, import, and clear-data on the deployed URL. This MVP has no email verification or password-recovery flow yet.

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URI |
| `SESSION_SECRET` | Secret used to sign server-side session cookies (32+ characters) |
| `ADMIN_EMAIL` | Optional administrator sign-in email; configure together with `ADMIN_PASSWORD` |
| `ADMIN_PASSWORD` | Optional administrator password (12+ characters, max 72 bytes); stored in PostgreSQL as a bcrypt hash |
| `PORT` | HTTP port; defaults to `3000` |
| `NODE_ENV` | Set to `production` when deployed; enables secure cookies and proxy handling |
| `DB_SSL` | Set to `true` for a PostgreSQL provider requiring TLS |

Use a unique, strong database password and session secret in production. Terminate HTTPS at the hosting provider or reverse proxy. Do not expose PostgreSQL publicly. Back up the database and restrict database credentials to this application.

## Data and security

- Passwords are hashed with bcrypt; the browser receives an HTTP-only, SameSite session cookie.
- Sessions and sales data are stored in PostgreSQL. All sales queries and writes are scoped to the signed-in account.
- CSV parsing and analysis run in the browser; imports are sent to the application API and persisted in PostgreSQL.
- The server validates every imported record again and atomically replaces sales only if the entire import is valid.
- No customer personal information is required. This MVP does not include email verification, password recovery, MFA, payment processing, or cloud provider account management.
- Chart.js, Papa Parse, and web fonts are loaded from their CDNs; the application needs internet access to load those assets.

## Tests

```powershell
npm test
```

Tests cover password policy and server-side row validation/date-value edge cases. API routes can be checked with `GET /api/health`.
