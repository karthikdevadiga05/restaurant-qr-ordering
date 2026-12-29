'use strict';

// MODULE 1 — Customer ordering (public, no login).
// The table number arrives in the signed QR link (/order?table=5&sig=...)
// and is sent with every order, so the kitchen always knows which table
// ordered. The signature (see src/table-token.js) is verified on every
// customer API call: editing the table number in the URL, or dropping /
// forging sig, is rejected, so orders can only land on the scanned table.
// On top of that, the table's session must be open (staff open it from
// the admin dashboard; paying the bill closes it — see
// src/table-sessions.js) and every order must carry that session's
// 4-digit guest PIN, which the waiter tells the seated guests. A link
// kept or photographed by a previous guest therefore cannot order
// onto a later group's bill: they have the QR, but not today's PIN.
// Customer responses carry the session id (so the page can remember
// the PIN per session) but never the PIN or its hash.

const express = require('express');
const config = require('../config');
const store = require('../store');
const auth = require('../auth');
const { wrap } = require('../http');
const { verifyTable, INVALID_LINK_ERROR } = require('../table-token');
const tableSessions = require('../table-sessions');

const router = express.Router();

function validTable(table) {
  const n = Number(table);
  return Number.isInteger(n) && n >= 1 && n <= config.tableCount ? n : null;
}

// The signed table from a request, or null if the link was tampered with.
function signedTable(table, sig) {
  const n = validTable(table);
  return n && verifyTable(n, sig) ? n : null;
}

function rejectInvalidLink(res) {
  return res.status(403).json({ error: INVALID_LINK_ERROR });
}

// Public menu. Sold-out dishes are included (shown greyed out) but cannot
// be ordered — that check is enforced again server-side on POST /orders.
router.get('/menu', wrap(async (req, res) => {
  // Customers need a valid signed table link; logged-in staff (admin menu
  // tab) may read the menu without one.
  const table = signedTable(req.query.table, req.query.sig);
  if (!table && !auth.getSession(req)) {
    return rejectInvalidLink(res);
  }
  const db = await store.read();
  return res.json({
    restaurant: config.restaurantName,
    tableCount: config.tableCount,
    dishes: db.menu,
    // Lets the customer page show "Session ended" instead of a menu
    // that cannot order, and key its remembered PIN to this session.
    // Null for staff reading the menu tab. Never the PIN itself.
    table,
    sessionOpen: table ? tableSessions.isOpen(db, table) : null,
    sessionId: table ? tableSessions.get(db, table).id : null,
    pinRequired: table ? tableSessions.isOpen(db, table) : null,
  });
}));

// Place an order. Prices and totals are computed here from the stored menu,
// never trusted from the client.
router.post('/orders', wrap(async (req, res) => {
  const table = signedTable(req.body && req.body.table, req.body && req.body.sig);
  if (!table) return rejectInvalidLink(res);

  const requested = Array.isArray(req.body.items) ? req.body.items : [];
  if (!requested.length) return res.status(400).json({ error: 'Order has no items' });
  const note = String(req.body.note || '').slice(0, 200);

  const result = await store.mutate((db) => {
    // Checked inside the mutation so it is atomic with order creation:
    // a payment closing the session and an order racing it serialise,
    // and whichever lands second sees the other's result.
    if (!tableSessions.isOpen(db, table)) {
      throw store.fail(409, tableSessions.SESSION_CLOSED_ERROR);
    }
    // Guest PIN for this session. A failure is RETURNED, not thrown,
    // so the wrong-attempt counter/lock persists (throwing would roll
    // the mutation back and guessing would never be throttled).
    const pinCheck = tableSessions.verifyPin(db, table, req.body.pin);
    if (!pinCheck.ok) return { pinFailure: pinCheck };
    const items = [];
    for (const line of requested) {
      const dish = db.menu.find((d) => d.id === line.dishId);
      const qty = Number(line.qty);
      if (!dish) throw store.fail(400, `Unknown dish: ${line.dishId}`);
      if (dish.soldOut) throw store.fail(400, `${dish.name} is sold out`);
      if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
        throw store.fail(400, `Invalid quantity for ${dish.name}`);
      }
      items.push({ dishId: dish.id, name: dish.name, price: dish.price, qty, lineTotal: dish.price * qty });
    }
    const placed = {
      id: store.nextId(db, 'order'),
      table,
      items,
      note,
      total: items.reduce((sum, i) => sum + i.lineTotal, 0),
      status: 'new', // new -> accepted -> preparing -> served
      paid: false,
      tableSessionId: tableSessions.get(db, table).id,
      createdAt: new Date().toISOString(),
    };
    db.orders.push(placed);
    return { order: placed };
  });
  if (result.pinFailure) {
    const { status, error, retryAfterSeconds } = result.pinFailure;
    if (retryAfterSeconds) res.set('Retry-After', String(retryAfterSeconds));
    return res.status(status).json({
      error, retryAfterSeconds: retryAfterSeconds || null,
    });
  }
  return res.status(201).json({ order: result.order });
}));

// Live status for one table: all its unpaid orders, oldest first.
router.get('/order-status', wrap(async (req, res) => {
  const table = signedTable(req.query.table, req.query.sig);
  if (!table) return rejectInvalidLink(res);
  const db = await store.read();
  const orders = db.orders.filter((o) => o.table === table && !o.paid);
  return res.json({
    table,
    orders,
    runningTotal: orders.reduce((s, o) => s + o.total, 0),
    // Polled every 5s by the customer page: flips it to "Session ended"
    // after payment, and back to the menu when a waiter reopens.
    sessionOpen: tableSessions.isOpen(db, table),
    sessionId: tableSessions.get(db, table).id,
    pinRequired: tableSessions.isOpen(db, table),
  });
}));

module.exports = { router, validTable };
