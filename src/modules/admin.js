'use strict';

// MODULE 2 — Staff login + admin dashboard.
// Two logins share this endpoint: admin (full access) and kitchen
// (queue only, see src/auth.js). The dashboard itself is admin-only and
// shows every table: session open/closed, free/occupied, items, running
// total, statuses. Staff open a table's session when guests sit down
// and may close it manually; paying the bill closes it automatically
// (src/modules/billing.js). Kitchen login cannot open/close tables.

const express = require('express');
const config = require('../config');
const store = require('../store');
const auth = require('../auth');
const { wrap } = require('../http');
const tableSessions = require('../table-sessions');
const { validTable } = require('./customer');

const router = express.Router();

router.post('/login', (req, res) => {
  const { user, password } = req.body || {};
  const account = auth.checkCredentials(user, password);
  if (!account) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  auth.createSession(res, account);
  return res.json({ ok: true, user: account.user, role: account.role });
});

router.post('/logout', (req, res) => {
  auth.destroySession(req, res);
  res.json({ ok: true });
});

// Session check used by both staff pages on load/reload to decide
// whether to show the login form or the app (never both).
router.get('/me', auth.requireStaff, (req, res) => {
  res.json({ user: req.staffUser, role: req.staffRole, restaurant: config.restaurantName });
});

// All tables at a glance. A table is "occupied" while it has unpaid
// orders; separately, its session is open only while staff have opened
// it for ordering (open with no orders = guests seated, not ordered yet;
// closed with unpaid orders = ordering stopped, bill still to settle).
router.get('/dashboard', auth.requireAdmin, wrap(async (req, res) => {
  const db = await store.read();
  const tables = [];
  for (let n = 1; n <= config.tableCount; n += 1) {
    const orders = db.orders.filter((o) => o.table === n && !o.paid);
    const session = tableSessions.get(db, n);
    tables.push({
      table: n,
      occupied: orders.length > 0,
      sessionOpen: session.open,
      session: tableSessions.view(session, n, { includePin: true }),
      orders,
      runningTotal: orders.reduce((s, o) => s + o.total, 0),
    });
  }
  return res.json({ restaurant: config.restaurantName, tables });
}));

module.exports = router;

// Open a table for ordering (guests seated) and mint its guest PIN.
// Idempotent: re-opening an open table keeps the same PIN.
router.post('/tables/:table/session/open', auth.requireAdmin, wrap(async (req, res) => {
  const table = validTable(req.params.table);
  if (!table) return res.status(400).json({ error: 'Invalid table number' });
  const session = await store.mutate((db) => tableSessions.open(db, table));
  return res.json({ table, sessionOpen: true, session: tableSessions.view(session, table, { includePin: true }) });
}));

// Close a table to new orders without waiting for payment (guests left,
// wrong table opened, PIN locked by guessing, ...). Kills the PIN;
// unpaid orders remain billable. Idempotent.
router.post('/tables/:table/session/close', auth.requireAdmin, wrap(async (req, res) => {
  const table = validTable(req.params.table);
  if (!table) return res.status(400).json({ error: 'Invalid table number' });
  const session = await store.mutate((db) => tableSessions.close(db, table));
  return res.json({ table, sessionOpen: false, session: tableSessions.view(session, table, { includePin: true }) });
}));
