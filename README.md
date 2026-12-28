# HA ONE GLOBAL — Material Management V1
## MP04-A: Read-only database connection test

This is a standalone starter for a **new** Vercel project. It will not change your existing Production V5 repository or deployment. No warehouse data, prices, transactions, passwords, or keys are bundled. The Google Sheet has 36 expected tabs (32 machine-readable header rows plus four guides). No stock or PO is written by this phase.

### Step 1 — Google Sheets
1. Open the already-created material spreadsheet in Google Sheets.
2. Share it with the selected Google Cloud service account's **client_email** as **Viewer**. Use the existing service account only if it is authorized to access this new database; a dedicated read-only service account is preferable.
3. Google Sheets API must be enabled in the service account's Google Cloud project.
4. Keep General access Restricted. Do not make it public. Do not post service account credentials into chat.

### Step 2 — GitHub / Vercel
1. Unzip this package. Create a new private GitHub repository, e.g. ha-one-material-mm-v1. Upload the contents of the extracted folder (api, lib, public, test, package.json, vercel.json, etc.) to repository root. Preserve folders; don't upload the ZIP itself as website code.
2. In Vercel choose Add New → Project, import the **new** repository. Framework preset: Other. Root Directory: repository root. Output Directory: public (configured in vercel.json). No custom build command is needed.
3. Set the environment variables below in Vercel Project Settings → Environment Variables. Create MM_TEST_TOKEN privately (at least 32 characters; e.g. run `openssl rand -hex 32` in your Mac Terminal). Values for keys and token must be entered in Vercel only. Select Production (and Preview only if needed).
4. Deploy/redeploy.

| Variable | Value |
|---|---|
| MATERIAL_SHEET_ID | 1lJD8NHv-DQEcvoV9Zqwl08Ut8ya0emSTA3_KCJ6uO7U |
| GOOGLE_CLIENT_EMAIL | Your service account client_email |
| GOOGLE_PRIVATE_KEY | Your service account private_key (entire key, real line breaks or literal `\n`) |
| MM_TEST_TOKEN | A privately generated random test token |

Never commit .env, keys or credentials. Keep test token separate from V5 staff passwords and any V5 API password. This endpoint uses a read-only Google Sheets scope and no domain-wide delegation.

### Step 3 — Test
Open the new Vercel deployment URL, enter the private MM_TEST_TOKEN and press Test connection. The browser submits an authorization header (not URL/query string). It clears the token after the request. It shows the sheet title, counts, missing tabs and exact expected header positions; supplier contact data and keys are not returned.

Expected results if the uploaded MP03 database remains unchanged:
- connected: true, success: true, status: SCHEMA_OK
- expectedTabs: 36, checkedMachineHeaders: 32
- 704 material candidates, 40 supplier candidates, 617 historical PO records, 704 opening review rows, 409 daily mapping rows
- Live enabled FALSE, import mode STAGING
- No active stock-summary or PO records.

If the status is SCHEMA_REVIEW, connection works but check missing/modified tabs, headers, and configuration. Do not insert test rows into live stock.

If HTTP 401: check MM_TEST_TOKEN. If GOOGLE_ACCESS_DENIED or GOOGLE_SHEET_NOT_FOUND: verify Viewer sharing, Sheets API and exact ID. If GOOGLE_AUTH_FAILED: verify service account email/private key. If CONFIG_MISSING: set the named environment variable and redeploy.

### Local checks (optional)
`npm test` runs offline mocks (no credentials, no network requests). To run a true local connection test after npm install, provide the same variables privately in your shell or use `node --env-file=.env local-server.js` with a private ignored .env. Open http://localhost:3000.

### Boundary and next step
MP04-A verifies connectivity and basic administrative test-token authentication only. It does not provide staff login or role authorization for production. After a successful connection test, provide redacted V5 login/auth code and the relevant USERS header layout (no secrets or passwords). Then implement MP04-B: verified staff identity and USER_ROLES server-side authorization with the existing V5 scheme. Only after testing migration and transactional safeguards should write access be considered.
