'use strict';

// Table sessions + per-session guest PIN.
//
// A printed QR stand is permanent, but ordering is not. A table can
// only receive orders while staff have its session open (admin
// dashboard "Open Table"), and every order must carry that session's
// 4-digit PIN, which the waiter reads from the dashboard and tells the
// guests when seating them. Marking the bill paid closes the session
// and kills the PIN; reopening for the next guests mints a fresh PIN
// (guaranteed different from the previous session's). So a previous
// guest — or anyone holding a photo of the QR — cannot order onto a
// later group's bill: they have the link, but not today's PIN. The QR
// code itself never changes, so stands never need reprinting.
//
// PIN storage: the PIN is derived deterministically with an HMAC keyed
// by SESSION_SECRET from (table, session id, nonce), and only an HMAC
// hash of it is stored in state. The admin API re-derives it on demand
// to show the waiter; customer APIs never include the PIN or its hash.
// (If SESSION_SECRET is rotated mid-session, open sessions' PINs stop
// matching their stored hashes — close and reopen those tables.)
//
// Wrong-PIN attempts are counted in the session entry: after
// PIN_MAX_ATTEMPTS (default 5) failures, PIN ordering locks for
// PIN_LOCK_SECONDS (default 120). That makes guessing all 10,000 PINs
// take days, while a guest who mistypes just waits, or staff close +
// reopen the table to issue a fresh PIN immediately.
//
// State lives in the shared app state as:
//   db.tableSessions = { "5": { id, open, openedAt, closedAt,
//     pinHash, pinNonce, pinAttempts, pinLockedUntil, prevPinHash } }
// which works identically in the JSON-file and Postgres backends.
// Older state is migrated in ensure(): a table with unpaid orders is
// an open session (and gains a PIN), every other table starts closed.

const crypto = require('crypto');
const config = require('./config');

const SESSION_CLOSED_ERROR =
  'Session ended. Please ask a waiter to open your table.';
const PIN_REQUIRED_ERROR =
  'Enter the 4-digit PIN your waiter gave you to place this order.';
const PIN_WRONG_ERROR =
  'Wrong PIN. Check the 4-digit PIN your waiter gave you and try again.';

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function validEntry(entry) {
  return isPlainObject(entry) && typeof entry.open === 'boolean';
}

function hmac(message) {
  return crypto.createHmac('sha256', config.sessionSecret)
    .update(message).digest('hex');
}

// The guest PIN for a session. Derived, never stored in plain text.
function pinFor(table, sessionId, nonce = 0) {
  const digest = hmac(`table-pin:${table}:${sessionId}:${nonce}`);
  const n = parseInt(digest.slice(0, 8), 16) % 10000;
  return String(n).padStart(4, '0');
}

function hashPin(table, sessionId, pin) {
  return hmac(`table-pin-hash:${table}:${sessionId}:${pin}`);
}

// Fresh PIN fields for a newly opened session. The nonce walks until
// the PIN differs from the previous session's, so an old PIN is always
// rejected after reopening (never a 1-in-10000 repeat).
function freshPin(table, sessionId, prevPinHash) {
  let nonce = 0;
  let pinHash = hashPin(table, sessionId, pinFor(table, sessionId, nonce));
  while (prevPinHash && pinHash === prevPinHash) {
    nonce += 1;
    pinHash = hashPin(table, sessionId, pinFor(table, sessionId, nonce));
  }
  return { pinHash, pinNonce: nonce, pinAttempts: 0, pinLockedUntil: null };
}

function closedEntry(prevPinHash = null) {
  return {
    id: null, open: false, openedAt: null, closedAt: null,
    pinHash: null, pinNonce: 0, pinAttempts: 0, pinLockedUntil: null,
    prevPinHash,
  };
}

// Fill in any missing/malformed session entries and PIN fields. Called
// from store.normalize() on every read/mutate, so old JSON/Postgres
// state upgrades itself the first time it is touched after this deploy
// (existing open sessions gain a PIN), and tables added later
// (TABLE_COUNT raised) get entries too. Existing open/closed state is
// never overwritten — a manually closed session stays closed even
// while it still has unpaid orders awaiting a bill.
function ensure(db, tableCount) {
  if (!isPlainObject(db.tableSessions)) db.tableSessions = {};
  if (!isPlainObject(db.seq)) db.seq = { order: 0, bill: 0 };
  if (!Number.isInteger(db.seq.tableSession)) db.seq.tableSession = 0;

  // Never reuse a session id, even if seq was lost from older state.
  for (const entry of Object.values(db.tableSessions)) {
    if (validEntry(entry) && Number.isInteger(entry.id)) {
      db.seq.tableSession = Math.max(db.seq.tableSession, entry.id);
    }
  }

  const tables = new Set();
  for (let n = 1; n <= tableCount; n += 1) tables.add(n);
  // Tables beyond the current TABLE_COUNT that still hold orders
  // (count lowered since) keep a session entry too.
  for (const order of db.orders || []) {
    if (Number.isInteger(order.table)) tables.add(order.table);
  }

  for (const table of [...tables].sort((a, b) => a - b)) {
    const existing = db.tableSessions[table];
    if (validEntry(existing)) {
      if (existing.open) {
        if (!Number.isInteger(existing.id)) {
          db.seq.tableSession += 1;
          existing.id = db.seq.tableSession;
        }
        if (!existing.pinHash) {
          Object.assign(existing,
            freshPin(table, existing.id, existing.prevPinHash || null));
        }
        if (!Number.isInteger(existing.pinNonce)) existing.pinNonce = 0;
        if (!Number.isInteger(existing.pinAttempts)) existing.pinAttempts = 0;
        if (existing.pinLockedUntil !== null &&
            !Number.isFinite(existing.pinLockedUntil)) {
          existing.pinLockedUntil = null;
        }
      } else {
        // Closed: no live PIN. Remember its hash so the next session's
        // PIN is guaranteed to differ from it.
        if (existing.pinHash) existing.prevPinHash = existing.pinHash;
        existing.pinHash = null;
        existing.pinAttempts = 0;
        existing.pinLockedUntil = null;
      }
      continue;
    }
    const unpaid = (db.orders || [])
      .filter((o) => o.table === table && !o.paid)
      .sort((a, b) => a.id - b.id);
    if (unpaid.length) {
      db.seq.tableSession += 1;
      const id = db.seq.tableSession;
      db.tableSessions[table] = {
        id,
        open: true,
        openedAt: unpaid[0].createdAt || null,
        closedAt: null,
        ...freshPin(table, id, null),
        prevPinHash: null,
      };
    } else {
      db.tableSessions[table] = closedEntry();
    }
  }
  return db.tableSessions;
}

function get(db, table) {
  const entry = db.tableSessions && db.tableSessions[table];
  return validEntry(entry) ? entry : closedEntry();
}

function isOpen(db, table) {
  return get(db, table).open;
}

// The current guest PIN for an open table, or null when closed. Only
// for admin/demo display — never put this in a customer API response.
function currentPin(db, table) {
  const entry = get(db, table);
  if (!entry.open || !Number.isInteger(entry.id)) return null;
  return pinFor(table, entry.id, entry.pinNonce || 0);
}

// Open a table for ordering, minting a fresh PIN. Idempotent: opening
// an already-open table keeps its session id and PIN, so guests
// mid-meal (and the public demo auto-open) are undisturbed.
function open(db, table) {
  const current = get(db, table);
  if (current.open) {
    if (!current.pinHash && Number.isInteger(current.id)) {
      Object.assign(current,
        freshPin(table, current.id, current.prevPinHash || null));
      db.tableSessions[table] = current;
    }
    return current;
  }
  db.seq.tableSession += 1;
  const id = db.seq.tableSession;
  const entry = {
    id,
    open: true,
    openedAt: new Date().toISOString(),
    closedAt: null,
    ...freshPin(table, id, current.prevPinHash || null),
    prevPinHash: current.prevPinHash || null,
  };
  db.tableSessions[table] = entry;
  return entry;
}

// Close a table to new orders and kill its PIN. Idempotent. Unpaid
// orders are untouched: they can still be billed and paid, they just
// cannot grow. The dead PIN's hash is remembered so the next
// session's PIN differs from it.
function close(db, table) {
  const current = get(db, table);
  if (!current.open) return current;
  const entry = {
    ...current,
    open: false,
    closedAt: new Date().toISOString(),
    pinHash: null,
    pinAttempts: 0,
    pinLockedUntil: null,
    prevPinHash: current.pinHash || current.prevPinHash || null,
  };
  db.tableSessions[table] = entry;
  return entry;
}

// Check a customer-supplied PIN against the open session. Mutates the
// entry's attempt counter / lock, so callers must run this inside
// store.mutate() and COMMIT the result even on failure (return the
// failure, do not throw — throwing rolls the counter back).
// Returns { ok: true } or { ok: false, status, error, retryAfterSeconds? }.
function verifyPin(db, table, pinInput, now = Date.now()) {
  const entry = get(db, table);
  if (!entry.open) {
    return { ok: false, status: 409, error: SESSION_CLOSED_ERROR };
  }
  const pin = pinInput === undefined || pinInput === null
    ? '' : String(pinInput).trim();
  if (!pin) return { ok: false, status: 403, error: PIN_REQUIRED_ERROR };

  if (entry.pinLockedUntil && entry.pinLockedUntil > now) {
    const retryAfterSeconds = Math.ceil((entry.pinLockedUntil - now) / 1000);
    return {
      ok: false,
      status: 429,
      retryAfterSeconds,
      error: `Too many wrong PIN attempts. Wait ${retryAfterSeconds} seconds ` +
        'and try again, or ask your waiter to reopen the table for a new PIN.',
    };
  }
  if (entry.pinLockedUntil) { // lock expired: fresh set of attempts
    entry.pinLockedUntil = null;
    entry.pinAttempts = 0;
  }

  const given = Buffer.from(hashPin(table, entry.id, pin));
  const expected = Buffer.from(entry.pinHash || '');
  const matches = /^\d{4}$/.test(pin) &&
    given.length === expected.length &&
    crypto.timingSafeEqual(given, expected);
  if (matches) {
    entry.pinAttempts = 0;
    entry.pinLockedUntil = null;
    db.tableSessions[table] = entry;
    return { ok: true };
  }

  entry.pinAttempts = (entry.pinAttempts || 0) + 1;
  if (entry.pinAttempts >= config.pinMaxAttempts) {
    entry.pinAttempts = 0;
    entry.pinLockedUntil = now + config.pinLockSeconds * 1000;
  }
  db.tableSessions[table] = entry;
  return { ok: false, status: 403, error: PIN_WRONG_ERROR };
}

// Shape sent to the admin dashboard. The PIN is included only when
// includePin is set (admin routes and the public demo entry); the
// hash and previous-PIN hash never leave the server.
function view(entry, table, { includePin = false } = {}) {
  const openSession = Boolean(entry.open);
  return {
    id: entry.id ?? null,
    open: openSession,
    openedAt: entry.openedAt || null,
    closedAt: entry.closedAt || null,
    pin: includePin && openSession && Number.isInteger(entry.id)
      ? pinFor(table, entry.id, entry.pinNonce || 0)
      : null,
    pinLockedUntil: includePin && entry.pinLockedUntil
      ? new Date(entry.pinLockedUntil).toISOString()
      : null,
  };
}

module.exports = {
  SESSION_CLOSED_ERROR, PIN_REQUIRED_ERROR, PIN_WRONG_ERROR,
  ensure, get, isOpen, open, close, view, currentPin, verifyPin,
};
