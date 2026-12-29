'use strict';

// MODULE 4 — Billing + payment.
// Admin generates a bill for a table from all its unpaid orders, prints it
// (80mm thermal layout in the frontend), and the printed bill carries a UPI
// QR with the exact amount pre-filled. Marking the bill paid frees the
// table, closes its ordering session and kills its guest PIN, so the
// guests' link (or a photo of the QR, even with the old PIN) cannot
// place another order onto the next group's bill.

const express = require('express');
const QRCode = require('qrcode');
const config = require('../config');
const store = require('../store');
const auth = require('../auth');
const { wrap } = require('../http');
const { validTable } = require('./customer');
const tableSessions = require('../table-sessions');

const router = express.Router();

function round2(n) { return Math.round(n * 100) / 100; }

// Generate (or regenerate) the bill for a table.
router.post('/tables/:table/bill', auth.requireAdmin, wrap(async (req, res) => {
  const table = validTable(req.params.table);
  if (!table) return res.status(400).json({ error: 'Invalid table number' });

  const bill = await store.mutate((db) => {
    const orders = db.orders.filter((o) => o.table === table && !o.paid);
    if (!orders.length) throw store.fail(400, `Table ${table} has no unpaid orders`);

    // Merge identical dishes across the table's orders into bill lines.
    const linesByDish = new Map();
    for (const order of orders) {
      for (const item of order.items) {
        const line = linesByDish.get(item.dishId) ||
          { name: item.name, price: item.price, qty: 0, lineTotal: 0 };
        line.qty += item.qty;
        line.lineTotal += item.lineTotal;
        linesByDish.set(item.dishId, line);
      }
    }

    const subtotal = round2(orders.reduce((s, o) => s + o.total, 0));
    const gst = round2((subtotal * config.gstPercent) / 100);
    const total = round2(subtotal + gst);

    const created = {
      id: store.nextId(db, 'bill'),
      table,
      orderIds: orders.map((o) => o.id),
      lines: [...linesByDish.values()],
      subtotal,
      gstPercent: config.gstPercent,
      gst,
      total,
      paid: false,
      tableSessionId: tableSessions.get(db, table).id,
      createdAt: new Date().toISOString(),
    };
    db.bills.push(created);
    return created;
  });

  // UPI deep link: scanning it in any UPI app pre-fills payee + exact amount.
  const upiLink = `upi://pay?pa=${encodeURIComponent(config.upiId)}` +
    `&pn=${encodeURIComponent(config.restaurantName)}&am=${bill.total.toFixed(2)}&cu=INR` +
    `&tn=${encodeURIComponent(`Table ${table} bill #${bill.id}`)}`;
  const upiQrDataUrl = await QRCode.toDataURL(upiLink, { width: 320, margin: 1 });

  return res.status(201).json({ bill, restaurant: config.restaurantName, upiId: config.upiId, upiLink, upiQrDataUrl });
}));

// Mark a bill paid: its orders become paid, the table shows free again,
// and its session closes (guest PIN killed) — unless newer unpaid
// orders were placed after this bill was generated, in which case the
// guests are clearly still ordering and the session + PIN stay open
// for the next bill.
router.post('/bills/:id/pay', auth.requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const method = String((req.body && req.body.method) || 'UPI').slice(0, 30);
  const bill = await store.mutate((db) => {
    const found = db.bills.find((b) => b.id === id);
    if (!found) throw store.fail(404, 'Bill not found');
    if (found.paid) throw store.fail(400, 'Bill already paid');
    found.paid = true;
    found.paidAt = new Date().toISOString();
    found.paymentMethod = method;
    for (const order of db.orders) {
      if (found.orderIds.includes(order.id)) order.paid = true;
    }
    const stillUnpaid = db.orders.some((o) => o.table === found.table && !o.paid);
    if (!stillUnpaid) tableSessions.close(db, found.table);
    return found;
  });
  return res.json({ bill });
}));

module.exports = router;
