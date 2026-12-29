
import { createHash, timingSafeEqual, createPrivateKey } from 'node:crypto';
import { REQUIRED_HEADERS, GUIDE_TABS } from './schema.js';

export class ConnectionError extends Error {
  constructor(code, status, message) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const fail = (code, status, message) =>
  new ConnectionError(code, status, message);

const noCache = {
  'Cache-Control': 'no-store, private, max-age=0',
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff'
};

export function json(status, data, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...noCache, ...headers }
  });
}

const hash = (value) =>
  createHash('sha256').update(value, 'utf8').digest();

// ADMIN TEST TOKEN

export function checkAdminToken(request, env) {
  const expected = env.MM_TEST_TOKEN?.trim();

  if (!expected || expected.length < 32) {
    throw fail(
      'TEST_TOKEN_NOT_CONFIGURED',
      503,
      'Set MM_TEST_TOKEN to a private random value (at least 32 characters).'
    );
  }

  const received = request.headers.get('authorization') || '';
  const m = /^Bearer ([^\s]+)$/i.exec(received);

  if (!m || !timingSafeEqual(hash(m[1]), hash(expected))) {
    throw fail(
      'UNAUTHORIZED',
      401,
      'Invalid or missing test token.'
    );
  }
}

// MP04A-R2 GOOGLE SERVICE ACCOUNT

function readServiceAccount(env) {
  const encoded =
    env.GOOGLE_SERVICE_ACCOUNT_JSON_B64?.trim();

  const raw =
    env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();

  if (encoded || raw) {
    let account;

    try {
      if (
        encoded &&
        (
          encoded.length > 32768 ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) ||
          encoded.length % 4 !== 0
        )
      ) {
        throw new Error('invalid base64');
      }

      const jsonValue = encoded
        ? Buffer.from(encoded, 'base64').toString('utf8')
        : raw;

      account = JSON.parse(jsonValue);

      if (
        account?.type !== 'service_account' ||
        typeof account.client_email !== 'string' ||
        typeof account.private_key !== 'string'
      ) {
        throw new Error('invalid service account');
      }

    } catch {
      throw fail(
        'SERVICE_ACCOUNT_JSON_INVALID',
        503,
        'MP04A-R2: use the complete original Google service-account JSON, or its single-line Base64 encoding. Do not enter its project_id or private_key_id.'
      );
    }

    return {
      email: account.client_email.trim(),
      key: account.private_key
    };
  }

  return {
    email:
      env.GOOGLE_CLIENT_EMAIL?.trim() ||
      env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim(),

    key: env.GOOGLE_PRIVATE_KEY
  };
}

// DATABASE CONFIGURATION

export function getConfig(env) {
  const sheetId = env.MATERIAL_SHEET_ID?.trim();

  const {
    email,
    key: rawKey
  } = readServiceAccount(env);

  const key = rawKey
    ?.replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();

  const missing = [];

  if (!sheetId) missing.push('MATERIAL_SHEET_ID');
  if (!email) missing.push('GOOGLE_CLIENT_EMAIL');
  if (!key) missing.push('GOOGLE_PRIVATE_KEY');

  if (missing.length) {
    throw fail(
      'CONFIG_MISSING',
      503,
      'MP04A-R2: configure MATERIAL_SHEET_ID and GOOGLE_SERVICE_ACCOUNT_JSON_B64 (preferred), or the separate Google email and key. Missing legacy settings: ' +
      missing.join(', ') + '.'
    );
  }

  if (!/^[A-Za-z0-9_-]{20,100}$/.test(sheetId)) {
    throw fail(
      'SHEET_ID_INVALID',
      503,
      'Use only the spreadsheet ID, not the URL or gid.'
    );
  }

  if (!/^[^\s@]+@[^\s@]+\.gserviceaccount\.com$/.test(email)) {
    throw fail(
      'SERVICE_ACCOUNT_EMAIL_INVALID',
      503,
      'Use the Google service account client_email.'
    );
  }

  try {
    if (
      !key.startsWith('-----BEGIN PRIVATE KEY-----') ||
      !key.endsWith('-----END PRIVATE KEY-----')
    ) {
      throw new Error('invalid markers');
    }

    if (createPrivateKey(key).asymmetricKeyType !== 'rsa') {
      throw new Error('not RSA');
    }

  } catch {
    throw fail(
      'PRIVATE_KEY_INVALID',
      503,
      'MP04A-R2: Google private key could not be parsed. Use the original JSON file with GOOGLE_SERVICE_ACCOUNT_JSON_B64.'
    );
  }

  return {
    sheetId,
    email,
    key
  };
}

// GOOGLE SHEETS READ ONLY CONNECTION

export async function makeGoogleGet(config) {
  const { JWT } = await import('google-auth-library');

  const client = new JWT({
    email: config.email,
    key: config.key,
    scopes: [
      'https://www.googleapis.com/auth/spreadsheets.readonly'
    ]
  });

  let token;

  try {
    ({ token } = await client.getAccessToken());

    if (!token) {
      throw new Error('no access token');
    }

  } catch {
    throw fail(
      'GOOGLE_AUTH_FAILED',
      502,
      'Google could not authenticate the service account. Check the email, key and enabled Google Sheets API.'
    );
  }

  return async (path, params) => {
    const url = new URL(
      'https://sheets.googleapis.com/v4/spreadsheets/' +
      encodeURIComponent(config.sheetId) +
      path
    );

    for (const [key, value] of params || []) {
      url.searchParams.append(key, value);
    }

    let res;

    try {
      res = await fetch(url, {
        method: 'GET',

        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/json'
        },

        signal: AbortSignal.timeout(10000),
        redirect: 'error'
      });

    } catch {
      throw fail(
        'GOOGLE_NETWORK_ERROR',
        502,
        'Google Sheets could not be reached. Try again later.'
      );
    }

    if (!res.ok) {
      if (res.status === 401) {
        throw fail(
          'GOOGLE_AUTH_FAILED',
          502,
          'Google rejected the service account access token.'
        );
      }

      if (res.status === 403) {
        throw fail(
          'GOOGLE_ACCESS_DENIED',
          502,
          'Check that Google Sheets API is enabled and the spreadsheet is shared with the service account as Viewer.'
        );
      }

      if (res.status === 404) {
        throw fail(
          'GOOGLE_SHEET_NOT_FOUND',
          502,
          'Check MATERIAL_SHEET_ID and Viewer sharing permissions.'
        );
      }

      if (res.status === 429) {
        throw fail(
          'GOOGLE_RATE_LIMITED',
          503,
          'Google Sheets quota reached. Wait a moment before trying again.'
        );
      }

      throw fail(
        'GOOGLE_API_ERROR',
        502,
        'Google Sheets returned an unexpected response.'
      );
    }

    try {
      return await res.json();

    } catch {
      throw fail(
        'GOOGLE_RESPONSE_INVALID',
        502,
        'Google Sheets did not return a valid response.'
      );
    }
  };
}

// DATABASE SCHEMA VALIDATION

function column(n) {
  let out = '';

  while (n) {
    n--;

    out =
      String.fromCharCode(65 + n % 26) +
      out;

    n = Math.floor(n / 26);
  }

  return out;
}

const countTargets = {
  materialCandidates: 'MATERIAL_MASTER',
  supplierCandidates: 'SUPPLIER_MASTER',
  openingReview: 'MIGRATION_QUEUE',
  historicalPO: 'PO_HISTORY',
  dailyMatchReview: 'DAILY_MATCH_REVIEW',
  stockSummaryRows: 'STOCK_SUMMARY',
  activePORecords: 'PO_HEADER',
  userRoleAssignments: 'USER_ROLES'
};

const requiredMachine =
  Object.keys(REQUIRED_HEADERS);

const expectedAll = [
  ...GUIDE_TABS,
  ...requiredMachine
];

export async function diagnose(get) {
  const metadata = await get('', [
    [
      'fields',
      'properties(title),sheets(properties(title))'
    ]
  ]);

  const actualTabs = (metadata.sheets || [])
    .map(x => x.properties?.title)
    .filter(Boolean);

  const actual = new Set(actualTabs);

  const missingTabs = expectedAll.filter(
    x => !actual.has(x)
  );

  const machinePresent = requiredMachine.filter(
    x => actual.has(x)
  );

  const requests = machinePresent.map(tab => ({
    key: tab,
    type: 'header',
    range: "'" + tab + "'!1:1"
  }));

  for (const [key, tab] of Object.entries(countTargets)) {
    if (actual.has(tab)) {
      requests.push({
        key,
        type: 'count',
        range: "'" + tab + "'!A2:A"
      });
    }
  }

  if (actual.has('SETTINGS')) {
    requests.push({
      key: 'settings',
      type: 'settings',
      range: "'SETTINGS'!A2:B"
    });
  }

  let values = [];

  if (requests.length !== 0) {
    const body = await get('/values:batchGet', [
      ['majorDimension', 'ROWS'],
      ['valueRenderOption', 'UNFORMATTED_VALUE'],

      ...requests.map(x => [
        'ranges',
        x.range
      ])
    ]);

    if (
      !Array.isArray(body.valueRanges) ||
      body.valueRanges.length !== requests.length
    ) {
      throw fail(
        'GOOGLE_RESPONSE_INVALID',
        502,
        'The returned range count did not match the requested ranges.'
      );
    }

    values = body.valueRanges;
  }

  let headerIssues = [];
  let checked = 0;
  let counts = {};
  let settings = {};

  for (let i = 0; i < requests.length; i++) {
    const r = requests[i];
    const rows = values[i]?.values || [];

    if (r.type === 'header') {
      checked++;

      const headers = rows[0] || [];
      const expected = REQUIRED_HEADERS[r.key];
      const diffs = [];

      for (let j = 0; j < expected.length; j++) {
        if (headers[j] !== expected[j]) {
          diffs.push({
            column: column(j + 1),
            expected: expected[j]
          });
        }
      }

      if (headers.length > expected.length) {
        diffs.push({
          column: column(expected.length + 1),
          expected: 'No additional header'
        });
      }

      if (diffs.length) {
        headerIssues.push({
          tab: r.key,
          expectedColumns: expected.length,
          actualColumns: headers.length,
          mismatches: diffs
        });
      }

    } else if (r.type === 'count') {
      counts[r.key] = rows.filter(
        row =>
          row[0] !== null &&
          row[0] !== undefined &&
          String(row[0]).trim() !== ''
      ).length;

    } else {
      const allowed = [
        'SCHEMA_VERSION',
        'LIVE_ENABLED',
        'IMPORT_MODE'
      ];

      for (const row of rows) {
        if (allowed.includes(row[0])) {
          settings[row[0]] = String(row[1] ?? '');
        }
      }
    }
  }

  for (const key of Object.keys(countTargets)) {
    if (!(key in counts)) {
      counts[key] = null;
    }
  }

  const warnings = [];

  if (settings.SCHEMA_VERSION !== 'MM-V1-MP03') {
    warnings.push(
      'SCHEMA_VERSION is not MM-V1-MP03.'
    );
  }

  if (
    String(settings.LIVE_ENABLED || '')
      .toUpperCase() !== 'FALSE'
  ) {
    warnings.push(
      'LIVE_ENABLED is not FALSE. Do not post transactions before migration and API tests.'
    );
  }

  if (
    String(settings.IMPORT_MODE || '')
      .toUpperCase() !== 'STAGING'
  ) {
    warnings.push(
      'IMPORT_MODE is not STAGING.'
    );
  }

  const schemaOk =
    missingTabs.length === 0 &&
    headerIssues.length === 0 &&
    warnings.length === 0;

  return {
    success: schemaOk,
    connected: true,

    status: schemaOk
      ? 'SCHEMA_OK'
      : 'SCHEMA_REVIEW',

    mode: 'READ_ONLY',

    spreadsheetTitle:
      metadata.properties?.title || null,

    expectedTabs: expectedAll.length,
    actualTabs: actualTabs.length,

    checkedMachineHeaders: checked,
    expectedMachineHeaders: requiredMachine.length,

    missingTabs,
    headerIssues,
    warnings,
    settings,
    counts,

    checkedAt: new Date().toISOString()
  };
}

// API HANDLER

export function makeHandler({
  env = process.env,
  getFactory = makeGoogleGet
} = {}) {

  return async (request) => {

    if (request.method !== 'GET') {
      return json(
        405,
        {
          success: false,
          code: 'METHOD_NOT_ALLOWED',
          message: 'GET only. No record is written.'
        },
        {
          Allow: 'GET'
        }
      );
    }

    try {
      checkAdminToken(request, env);

      const config = getConfig(env);

      return json(
        200,
        await diagnose(
          await getFactory(config)
        )
      );

    } catch (error) {

      if (error instanceof ConnectionError) {
        return json(error.status, {
          success: false,
          connected: false,
          code: error.code,
          message: error.message
        });
      }

      return json(500, {
        success: false,
        connected: false,
        code: 'INTERNAL_ERROR',
        message: 'Unexpected internal error. Check the Vercel deployment logs without exposing credentials.'
      });
    }
  };
}
