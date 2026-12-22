'use strict';

// Admin-only authentication using Node's built-in crypto — no auth library.
//
// - The configured admin password is hashed with scrypt at startup; login
//   attempts are hashed the same way and compared in constant time, so the
//   plain password is never stored or compared directly.
// - Sessions are random 32-byte tokens kept server-side in memory, sent to
//   the browser as an HttpOnly cookie. Restarting the server logs everyone
//   out, which is fine for a single-restaurant deployment.

const crypto = require('crypto');
const config = require('./config');

const SALT = 'restaurant-qr-ordering-admin';
const expectedHash = crypto.scryptSync(config.adminPassword, SALT, 64);
const sessions = new Map(); // token -> { user, createdAt }
const COOKIE = 'admin_session';

function checkCredentials(user, password) {
  if (typeof user !== 'string' || typeof password !== 'string') return false;
  const attempt = crypto.scryptSync(password, SALT, 64);
  return user === config.adminUser && crypto.timingSafeEqual(attempt, expectedHash);
}

function createSession(res, user) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { user, createdAt: Date.now() });
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${12 * 60 * 60}`);
}

function destroySession(req, res) {
  const token = readCookie(req);
  if (token) sessions.delete(token);
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

function readCookie(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === COOKIE) return v;
  }
  return null;
}

// Express middleware: blocks every admin API unless a valid session cookie
// is present. Customers never log in and never pass this gate.
function requireAdmin(req, res, next) {
  const token = readCookie(req);
  if (token && sessions.has(token)) {
    req.adminUser = sessions.get(token).user;
    return next();
  }
  return res.status(401).json({ error: 'Admin login required' });
}

module.exports = { checkCredentials, createSession, destroySession, requireAdmin };
