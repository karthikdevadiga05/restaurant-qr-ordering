'use strict';

// Central configuration. Everything comes from environment variables with
// demo defaults so the app runs immediately with `npm start`.
// In production ALWAYS set ADMIN_PASSWORD, KITCHEN_PASSWORD, TABLE_SECRET,
// SESSION_SECRET and UPI_ID to real values.

function publicBaseUrl() {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/$/, '');
  // Vercel: prefer the stable production domain for printed QR codes;
  // VERCEL_URL is deployment-specific and changes on every deploy.
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL.replace(/\/$/, '');
  return '';
}

const tableSecret = process.env.TABLE_SECRET || 'demo-table-secret-change-me';

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

module.exports = {
  port: Number(process.env.PORT) || 3000,
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
  kitchenUser: process.env.KITCHEN_USER || 'kitchen',
  kitchenPassword: process.env.KITCHEN_PASSWORD || 'kitchen123',
  // Secret used to sign per-table QR links so customers cannot change the
  // table number in the URL. Changing it invalidates already-printed QR
  // stands — reprint them from the admin QR tab afterwards.
  tableSecret,
  // Secret used to sign staff session cookies (stateless sessions, so they
  // work across serverless instances). If unset it is derived from
  // TABLE_SECRET so local/demo runs work with zero setup; set a real,
  // separate SESSION_SECRET in production. Changing it logs everyone out.
  sessionSecret: process.env.SESSION_SECRET || `demo-session-secret:${tableSecret}`,
  // When set (e.g. a Neon Postgres connection string), state persists in
  // Postgres instead of the local JSON file — required on Vercel, where
  // the filesystem is ephemeral. Unset = data/db.json (local/Railway).
  databaseUrl: process.env.DATABASE_URL || '',
  // JSON-file location override (tests); unset = data/db.json.
  dbPath: process.env.DB_PATH || '',
  // Public demo Table 5 QR on the home page. Loading it auto-opens the
  // demo table's session (and shows its guest PIN) so visitors can
  // always try ordering. Set DEMO_QR_ENABLED=false in a real
  // restaurant, where every table — including Table 5 — should only
  // open from the admin dashboard and its PIN stays waiter-only.
  demoQrEnabled: !['false', '0', 'no'].includes(
    String(process.env.DEMO_QR_ENABLED || 'true').toLowerCase()),
  // Guest-PIN guessing guard: after this many wrong PINs for a table
  // session, PIN ordering locks for this many seconds. Staff can
  // close + reopen the table to issue a fresh PIN immediately.
  pinMaxAttempts: positiveInt(process.env.PIN_MAX_ATTEMPTS, 5),
  pinLockSeconds: positiveInt(process.env.PIN_LOCK_SECONDS, 120),
  upiId: process.env.UPI_ID || 'manipalrasoi@okhdfcbank',
  restaurantName: process.env.RESTAURANT_NAME || 'Manipal Rasoi',
  gstPercent: Number(process.env.GST_PERCENT ?? 5),
  tableCount: Number(process.env.TABLE_COUNT) || 10,
  // Public base URL baked into table QR codes. If unset, routes fall back
  // to the origin of the incoming request (fine for local testing).
  baseUrl: publicBaseUrl(),
};
