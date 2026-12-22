'use strict';

// MODULE 2 — Staff login + admin dashboard.
// Two logins share this endpoint: admin (full access) and kitchen
// (queue only, see src/auth.js). The dashboard itself is admin-only and
// shows every table: free/occupied, items, running total, statuses.

const express = require('express');
const config = require('../config');
const store = require('../store');
const auth = require('../auth');
const { wrap } = require('../http');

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

// All tables at a glance. A table is "occupied" while it has unpaid orders.
router.get('/dashboard', auth.requireAdmin, wrap(async (req, res) => {
  const db = await store.read();
  const tables = [];
  for (let n = 1; n <= config.tableCount; n += 1) {
    const orders = db.orders.filter((o) => o.table === n && !o.paid);
    tables.push({
      table: n,
      occupied: orders.length > 0,
      orders,
      runningTotal: orders.reduce((s, o) => s + o.total, 0),
    });
  }
  return res.json({ restaurant: config.restaurantName, tables });
}));

module.exports = router;
