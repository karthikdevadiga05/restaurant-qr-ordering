'use strict';

// MODULE 3 — Kitchen queue.
// New orders land here with table number, items, note and time. The kitchen
// moves each ticket Accept -> Preparing -> Served; the customer's status
// page polls /api/order-status and reflects every change. Both the kitchen
// login and the admin login may use this module; kitchen gets nothing else.

const express = require('express');
const store = require('../store');
const auth = require('../auth');

const router = express.Router();

const FLOW = { new: 'accepted', accepted: 'preparing', preparing: 'served' };

// Active tickets (not yet served), oldest first so the kitchen works FIFO.
router.get('/kitchen', auth.requireKitchen, (req, res) => {
  const db = store.load();
  const queue = db.orders
    .filter((o) => !o.paid && o.status !== 'served')
    .sort((a, b) => a.id - b.id);
  const served = db.orders
    .filter((o) => !o.paid && o.status === 'served')
    .sort((a, b) => b.id - a.id);
  res.json({ queue, served });
});

// Advance a ticket one step, or set an explicit next status. Skipping or
// going backwards is rejected so statuses stay trustworthy.
router.patch('/orders/:id/status', auth.requireKitchen, (req, res) => {
  const db = store.load();
  const order = db.orders.find((o) => o.id === Number(req.params.id));
  if (!order) return res.status(404).json({ error: 'Order not found' });

  const next = (req.body && req.body.status) || FLOW[order.status];
  if (!next || FLOW[order.status] !== next) {
    return res.status(400).json({
      error: `Order #${order.id} is "${order.status}"; next step must be "${FLOW[order.status] || 'none'}"`,
    });
  }
  order.status = next;
  order.updatedAt = new Date().toISOString();
  store.save();
  res.json({ order });
});

module.exports = router;
