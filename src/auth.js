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
// passwords are never stored or compared directly.
//
// Sessions are stateless signed cookies: base64url(JSON {user, role, exp})
// + '.' + base64url(HMAC-SHA256(payload, SESSION_SECRET)), sent as an
// HttpOnly cookie with a 12-hour expiry. No server-side session store, so
// logins survive restarts and work across serverless instances (Vercel).
// A tampered payload (e.g. editing role kitchen -> admin), a bad
// signature, or an expired cookie is treated as logged out. Note the
// trade-off of stateless sessions: logout clears the browser cookie, but
// a copied token stays valid until it expires — rotating SESSION_SECRET
// invalidates every outstanding session immediately.

const crypto = require('crypto');
const config = require('./config');

const SALT = 'restaurant-qr-ordering-staff';
const ACCOUNTS = [
  { user: config.adminUser, role: 'admin', hash: crypto.scryptSync(config.adminPassword, SALT, 64) },
  { user: config.kitchenUser, role: 'kitchen', hash: crypto.scryptSync(config.kitchenPassword, SALT, 64) },
];
const COOKIE = 'admin_session';
const SESSION_SECONDS = 12 * 60 * 60;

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

function sign(payloadB64) {
  return crypto.createHmac('sha256', config.sessionSecret)
    .update(payloadB64)
    .digest('base64url');
}

function createSession(res, account) {
  const payload = Buffer.from(JSON.stringify({
    user: account.user,
    role: account.role,
    exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
  })).toString('base64url');
  const token = `${payload}.${sign(payload)}`;
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_SECONDS}`);
}

function destroySession(req, res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}

function readCookie(req) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === COOKIE) return part.slice(eq + 1).trim();
  }
  return null;
}

function getSession(req) {
  const token = readCookie(req);
  if (!token) return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(payload));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return null;
  }
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!data || typeof data.user !== 'string' ||
      (data.role !== 'admin' && data.role !== 'kitchen') ||
      !Number.isFinite(data.exp) || data.exp <= Math.floor(Date.now() / 1000)) {
    return null;
  }
  return { user: data.user, role: data.role };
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
