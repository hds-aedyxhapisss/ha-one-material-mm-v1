# HA ONE GLOBAL | Material Management V1
## MP04-B — Staff Login & Department Access (admin-only pilot)

The password verifier is compatible with the Production V5 bcrypt scheme. 
Do not change Production V5 code or use its JWT secret. Material uses an independent signed, 2-hour Secure HttpOnly session cookie, checks the live V5 account status and password hash fingerprint, and checks active Material roles on every authenticated request. The API only reads Google Sheets. No stock, purchase, password or role writes occur.

### 1. GitHub
Upload the contents of this ZIP into the existing Material repository, preserving folders. It includes the tested MP04A-R2 connection code, the existing connection diagnostics, and the new pilot login files. Replace the matching files in Material only. Do not upload the ZIP itself or any service account JSON, .env, password or secret. Hidden .env.example and .gitignore are optional.

The staff login page will be at /staff.html after deployment.
New files: api/auth.js, lib/material-auth.js, public/staff.html, public/staff.css, public/staff.js.
package.json adds bcryptjs; vercel.json adds the auth function and staff page security header.

### 2. Material Vercel environment
Keep GOOGLE_SERVICE_ACCOUNT_JSON (or working existing key variables), MATERIAL_SHEET_ID and MM_TEST_TOKEN unchanged.
Add:
- V5_USER_DB_SHEET_ID: spreadsheet ID of Production V5 (not Material, not gid, not the whole URL).
- MM_SESSION_SECRET: a new random value at least 32 characters. On Mac Terminal use:
  openssl rand -hex 32 | pbcopy
  Paste the copied output directly into the Sensitive Production environment variable. Never use the V5 JWT_SECRET or the MM test token here.
Save and redeploy.

The Google service account already used by Material must be able to read V5 USERS. If it already has V5 access, do not change it. If separate access is needed, grant minimum Viewer access only after authorization; spreadsheet sharing applies to the whole file. Keep the spreadsheet private. 
The V5 USERS sheet is read only via A1:G and is expected to contain User ID, Staff Name, Username, Password Hash, Department, Role, Status in the first seven positions (common naming aliases are accepted). If live headers differ, send only the first row header names, not user records or password hashes.

### 3. Assign one test role
In Material spreadsheet USER_ROLES, keep its header unchanged. Add one row:
role_assignment_id | v5_user_id | display_name | role | active_status | assigned_by | assigned_at
MM-R001 | [actual V5 user ID] | [staff name] | PURCHASING | ACTIVE | [administrator name/ID] | [date]

Allowed roles: PURCHASING, RAW_MATERIAL, PACKAGING, MANAGEMENT, ADMIN. Use the existing V5 user_id, not username. Assign only the minimum access intended for the account. Each role gets a separate row. A V5 admin is NOT automatically a Material admin.

### 4. Test the pilot
Open Material deployment URL + /staff.html and enter your existing V5 username, password and admin MM_TEST_TOKEN. The pilot token is only for administrators. Do not distribute it to staff. You should see only the Material role(s) assigned in USER_ROLES. Verify logout and re-login, confirm /api/db-test still passes.
Common responses:
- V5_DATABASE_NOT_CONFIGURED — check V5_USER_DB_SHEET_ID.
- V5_USERS_HEADER_REVIEW — send the header row only, without data.
- GOOGLE_ACCESS_DENIED — confirm service account can read the V5 spreadsheet.
- MM_ACCESS_NOT_ASSIGNED — valid V5 credentials, no active Material role.
- SESSION_NOT_CONFIGURED — check the new secret and redeploy.
- INVALID_CREDENTIALS — check V5 username/password, status and account uniqueness.
- UNAUTHORIZED — verify MM_TEST_TOKEN.

All system data stays in STAGING and LIVE_ENABLED stays FALSE. This is NOT staff go-live: production-grade distributed login rate limiting and session operations review, authorization on every future business endpoint, and live deployment/access tests are still required. Do not give staff the admin test token. No QA approval module or price fields are added.

Validation: 29 automated local tests (including real bcrypt with synthetic hashes) pass; actual V5 header/Google/Vercel connection not yet tested. Browser visual rendering could not be run in the local environment, so verify mobile and desktop on the live deployment.
