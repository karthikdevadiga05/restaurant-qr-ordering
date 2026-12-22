'use strict';

// MODULE 3 — Kitchen queue.
// New orders land here with table number, items, note and time. The kitchen
// moves each ticket Accept -> Preparing -> Served; the customer's status
// page polls /api/order-status and reflects every change. Both the kitchen
// login and the admin login may use this module; kitchen gets nothing else.

const express = require('express');
const store = require('../store');
const auth = require('../auth');
const { wrap } = require('../http');

const router = express.Router();

const FLOW = { new: 'accepted', accepted: 'preparing', preparing: 'served' };

// Active tickets (not yet served), oldest first so the kitchen works FIFO.
router.get('/kitchen', auth.requireKitchen, wrap(async (req, res) => {
  const db = await store.read();
  const queue = db.orders
    .filter((o) => !o.paid && o.status !== 'served')
    .sort((a, b) => a.id - b.id);
  const served = db.orders
    .filter((o) => !o.paid && o.status === 'served')
    .sort((a, b) => b.id - a.id);
  return res.json({ queue, served });
}));

// Advance a ticket one step, or set an explicit next status. Skipping or
// going backwards is rejected so statuses stay trustworthy.
router.patch('/orders/:id/status', auth.requireKitchen, wrap(async (req, res) => {
  const id = Number(req.params.id);
  const requested = req.body && req.body.status;
  const order = await store.mutate((db) => {
    const found = db.orders.find((o) => o.id === id);
    if (!found) throw store.fail(404, 'Order not found');
    const next = requested || FLOW[found.status];
    if (!next || FLOW[found.status] !== next) {
      throw store.fail(400,
        `Order #${found.id} is "${found.status}"; next step must be "${FLOW[found.status] || 'none'}"`);
    }
    found.status = next;
    found.updatedAt = new Date().toISOString();
    return found;
  });
  return res.json({ order });
}));

module.exports = router;
