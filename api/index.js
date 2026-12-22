'use strict';

// Vercel serverless entry point. vercel.json rewrites every request here;
// the Express app itself serves the API and the static frontend in
// public/ (bundled into the function via includeFiles in vercel.json).
// State persists in Neon Postgres when DATABASE_URL is set (see
// src/store.js); sessions are stateless signed cookies (see src/auth.js),
// so nothing depends on a single long-lived instance.

module.exports = require('../src/server');
