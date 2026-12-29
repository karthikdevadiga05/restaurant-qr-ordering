'use strict';

// Table sessions: a printed QR stand is permanent, but ordering is not.
// A table can only receive orders while staff have its session open
// (admin dashboard "Open Table"). Marking the bill paid closes the
// session automatically, so the same signed link — reopened later by a
// previous guest, or from a photo of the QR — cannot order again until
// a waiter opens the table for the next guests. The QR code itself
// never changes, so stands never need reprinting for this.
//
// State lives in the shared app state as:
//   db.tableSessions = { "5": { id, open, openedAt, closedAt }, ... }
// which works identically in the JSON-file and Postgres backends.
// Older state without this field is migrated in ensure(): a table with
// unpaid orders is treated as an open session (guests are mid-meal),
// every other table starts closed.

const SESSION_CLOSED_ERROR =
  'Session ended. Please ask a waiter to open your table.';

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function validEntry(entry) {
  return isPlainObject(entry) && typeof entry.open === 'boolean';
}

// Fill in any missing/malformed session entries. Called from
// store.normalize() on every read/mutate, so old JSON/Postgres state
// upgrades itself the first time it is touched after this deploy, and
// tables added later (TABLE_COUNT raised) get entries too. Existing
// entries are never overwritten — a manually closed session stays
// closed even while it still has unpaid orders awaiting a bill.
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
    if (validEntry(db.tableSessions[table])) continue;
    const unpaid = (db.orders || [])
      .filter((o) => o.table === table && !o.paid)
      .sort((a, b) => a.id - b.id);
    if (unpaid.length) {
      db.seq.tableSession += 1;
      db.tableSessions[table] = {
        id: db.seq.tableSession,
        open: true,
        openedAt: unpaid[0].createdAt || null,
        closedAt: null,
      };
    } else {
      db.tableSessions[table] = { id: null, open: false, openedAt: null, closedAt: null };
    }
  }
  return db.tableSessions;
}

function get(db, table) {
  const entry = db.tableSessions && db.tableSessions[table];
  return validEntry(entry)
    ? entry
    : { id: null, open: false, openedAt: null, closedAt: null };
}

function isOpen(db, table) {
  return get(db, table).open;
}

// Open a table for ordering. Idempotent: opening an already-open table
// keeps its session id/openedAt, so guests mid-meal are undisturbed.
function open(db, table) {
  const current = get(db, table);
  if (current.open) return current;
  db.seq.tableSession += 1;
  const entry = {
    id: db.seq.tableSession,
    open: true,
    openedAt: new Date().toISOString(),
    closedAt: null,
  };
  db.tableSessions[table] = entry;
  return entry;
}

// Close a table to new orders. Idempotent. Unpaid orders are untouched:
// they can still be billed and paid, they just cannot grow.
function close(db, table) {
  const current = get(db, table);
  if (!current.open) return current;
  const entry = { ...current, open: false, closedAt: new Date().toISOString() };
  db.tableSessions[table] = entry;
  return entry;
}

// Shape sent to the admin dashboard / customer status poll.
function view(entry) {
  return {
    id: entry.id ?? null,
    open: Boolean(entry.open),
    openedAt: entry.openedAt || null,
    closedAt: entry.closedAt || null,
  };
}

module.exports = { SESSION_CLOSED_ERROR, ensure, get, isOpen, open, close, view };
