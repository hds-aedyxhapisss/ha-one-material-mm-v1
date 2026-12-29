# HA ONE GLOBAL | Material Management V1 — MP05-A Purchasing
## Install in Material repository ONLY
Extract this ZIP and upload its contents to the existing ha-one-material-mm-v1 GitHub repository preserving folders. This contains prior working login and database connection files plus the new purchasing pilot. Do not upload the ZIP itself, real service-account JSON, .env or secrets. No new environment variables are required; keep all MP04A and MP04B variables. Redeploy.
New: api/purchasing.js, lib/purchasing.js, public/purchasing.html, public/purchasing.css, public/purchasing-ui.js.
Updated: public/staff.js/css link, package.json version, vercel.json function/CSP, local-server.js. Existing API connection and login retained.

Open /staff.html, sign in using the V5 account and existing admin test token, then click Buka Purchasing pilot (from an ADMIN role) or Buka Purchasing Portal (from a PURCHASING role). Direct link: /purchasing.html. Other roles are denied by the API; do not distribute MM_TEST_TOKEN to staff.

### Pilot test
1. Confirm catalog counts: 704 material candidates (216 raw, 488 packaging), 40 supplier candidates, 617 historic PO. Exact values reflect current database if changes were made.
2. Filter Packaging or Raw material and search by name/ID. Initial 0 stock-summary rows means availability is unknown (not zero). Low stock cannot be assessed.
3. Choose a supplier. Select a material using Pilih. Specify positive proposed quantity and unit. If mapping is not available, the UI flags UNVERIFIED; active mapping is only offered for active material and supplier with valid positive conversion.
4. Add more items for the same supplier. Enter required date and optional estimated time (Malaysia). Download draft CSV, or clear the draft. DRAFT_NOT_SUBMITTED means not an official PO; it is only in browser memory and the downloaded CSV, not Google Sheets. Changing supplier requires removing/clearing draft lines.
5. Check historical PO is separate from actual PO records and delivery schedule. Any displayed available quantities come ONLY from matching STOCK_SUMMARY rows and are staging data. Historic or exported balances never become live stock.
6. Verify /api/db-test and staff login still work.

MP05-A deliberately stays STAGING / LIVE_ENABLED FALSE. No server-side purchase draft creation, approval, order sending, notification, stock posting or any financial fields. Before MP05-B purchasing writes, review supplier/material masters, confirmed base and order units, verified supplier-item mapping, receiving locations and opening stock separately. Design an atomic/idempotent write path (or controlled serialized posting), audit, and live write authorization; no real PO should be issued based on unverified catalog data. 
Validation: 39 automated local tests pass, including auth and database regression checks. MP03 workbook verified: 704/40/617, zero stock summary, zero supplier item mappings, zero PO records. Static page checks pass. Browser rendering was not available in the environment; verify desktop/mobile on deployed pilot. No Production V5 code or sheet changed.
