'use strict';

// Staff authentication with two roles, using Node's built-in crypto —
// no auth library.
//
// - admin:   full access (tables dashboard, kitchen queue, billing,
//            menu management, QR stands).
// - kitchen: kitchen queue only. Every other staff API returns 403.
//
// Configured passwords are hashed with scrypt at startup; login attempts
// are hashed the same way and compared in constant time, so plain
// passwords are never stored or compared directly. Sessions are random
// 32-byte tokens kept server-side in memory (carrying the role), sent to
// the browser as an HttpOnly cookie. Restarting the server logs everyone
// out, which is fine for a single-restaurant deployment.

const crypto = require('crypto');
const config = require('./config');

const SALT = 'restaurant-qr-ordering-staff';
const ACCOUNTS = [
  { user: config.adminUser, role: 'admin', hash: crypto.scryptSync(config.adminPassword, SALT, 64) },
  { user: config.kitchenUser, role: 'kitchen', hash: crypto.scryptSync(config.kitchenPassword, SALT, 64) },
];
const sessions = new Map(); // token -> { user, role, createdAt }
const COOKIE = 'admin_session';

// Returns the account ({ user, role }) on success, null on failure.
function checkCredentials(user, password) {
  if (typeof user !== 'string' || typeof password !== 'string') return null;
  const attempt = crypto.scryptSync(password, SALT, 64);
  let match = null;
  for (const account of ACCOUNTS) {
    // Compare against every account so timing does not reveal which
    // username exists.
    if (user === account.user && crypto.timingSafeEqual(attempt, account.hash)) {
      match = { user: account.user, role: account.role };
    }
  }
  return match;
}

function createSession(res, account) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { user: account.user, role: account.role, createdAt: Date.now() });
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

function getSession(req) {
  const token = readCookie(req);
  return token ? sessions.get(token) || null : null;
}

// Express middleware factory: 401 when nobody is logged in, 403 when the
// logged-in role is not allowed here (e.g. kitchen hitting billing).
function requireRole(...roles) {
  return (req, res, next) => {
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: 'Login required' });
    if (!roles.includes(session.role)) {
      return res.status(403).json({ error: 'Your login does not have access to this' });
    }
    req.staffUser = session.user;
    req.staffRole = session.role;
    req.adminUser = session.user; // back-compat for existing handlers
    return next();
  };
}

const requireAdmin = requireRole('admin');
const requireKitchen = requireRole('admin', 'kitchen');
const requireStaff = requireRole('admin', 'kitchen');

module.exports = {
  checkCredentials, createSession, destroySession, getSession,
  requireRole, requireAdmin, requireKitchen, requireStaff,
};
