'use strict';

// MODULE 2 — Admin login + dashboard.
// Only the admin logs in. The dashboard shows every table: free/occupied,
// its current items, running total and order statuses.

const express = require('express');
const config = require('../config');
const store = require('../store');
const auth = require('../auth');

const router = express.Router();

router.post('/login', (req, res) => {
  const { user, password } = req.body || {};
  if (!auth.checkCredentials(user, password)) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  auth.createSession(res, user);
  res.json({ ok: true, user });
});

router.post('/logout', (req, res) => {
  auth.destroySession(req, res);
  res.json({ ok: true });
});

router.get('/me', auth.requireAdmin, (req, res) => {
  res.json({ user: req.adminUser, restaurant: config.restaurantName });
});

// All tables at a glance. A table is "occupied" while it has unpaid orders.
router.get('/dashboard', auth.requireAdmin, (req, res) => {
  const db = store.load();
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
  res.json({ restaurant: config.restaurantName, tables });
});

module.exports = router;
