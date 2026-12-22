'use strict';

// MODULE 1 — Customer ordering (public, no login).
// The table number arrives in the QR link (/order?table=5) and is sent with
// every order, so the kitchen always knows which table ordered.

const express = require('express');
const config = require('../config');
const store = require('../store');

const router = express.Router();

function validTable(table) {
  const n = Number(table);
  return Number.isInteger(n) && n >= 1 && n <= config.tableCount ? n : null;
}

// Public menu. Sold-out dishes are included (shown greyed out) but cannot
// be ordered — that check is enforced again server-side on POST /orders.
router.get('/menu', (req, res) => {
  const db = store.load();
  res.json({ restaurant: config.restaurantName, tableCount: config.tableCount, dishes: db.menu });
});

// Place an order. Prices and totals are computed here from the stored menu,
// never trusted from the client.
router.post('/orders', (req, res) => {
  const db = store.load();
  const table = validTable(req.body && req.body.table);
  if (!table) return res.status(400).json({ error: 'Invalid table number' });

  const requested = Array.isArray(req.body.items) ? req.body.items : [];
  if (!requested.length) return res.status(400).json({ error: 'Order has no items' });

  const items = [];
  for (const line of requested) {
    const dish = db.menu.find((d) => d.id === line.dishId);
    const qty = Number(line.qty);
    if (!dish) return res.status(400).json({ error: `Unknown dish: ${line.dishId}` });
    if (dish.soldOut) return res.status(400).json({ error: `${dish.name} is sold out` });
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
      return res.status(400).json({ error: `Invalid quantity for ${dish.name}` });
    }
    items.push({ dishId: dish.id, name: dish.name, price: dish.price, qty, lineTotal: dish.price * qty });
  }

  const order = {
    id: store.nextId('order'),
    table,
    items,
    note: String(req.body.note || '').slice(0, 200),
    total: items.reduce((sum, i) => sum + i.lineTotal, 0),
    status: 'new', // new -> accepted -> preparing -> served
    paid: false,
    createdAt: new Date().toISOString(),
  };
  db.orders.push(order);
  store.save();
  res.status(201).json({ order });
});

// Live status for one table: all its unpaid orders, oldest first.
router.get('/order-status', (req, res) => {
  const db = store.load();
  const table = validTable(req.query.table);
  if (!table) return res.status(400).json({ error: 'Invalid table number' });
  const orders = db.orders.filter((o) => o.table === table && !o.paid);
  res.json({ table, orders, runningTotal: orders.reduce((s, o) => s + o.total, 0) });
});

module.exports = { router, validTable };
