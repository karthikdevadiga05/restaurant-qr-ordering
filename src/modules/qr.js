'use strict';

// MODULE 6 — Table QR generator (admin only).
// Each table's QR encodes {BASE_URL}/order?table=N. Customers scan it with
// Google Lens or the phone camera and land on the menu for that table.
// The admin page renders these as printable table stands.

const express = require('express');
const QRCode = require('qrcode');
const config = require('../config');
const auth = require('../auth');
const { validTable } = require('./customer');

const router = express.Router();

function baseUrl(req) {
  return config.baseUrl || `${req.protocol}://${req.get('host')}`;
}

async function tableQr(req, table) {
  const url = `${baseUrl(req)}/order?table=${table}`;
  const qrDataUrl = await QRCode.toDataURL(url, { width: 480, margin: 2 });
  return { table, url, qrDataUrl };
}

// One table's QR (also handy for reprinting a single damaged stand).
router.get('/qr/:table', auth.requireAdmin, async (req, res) => {
  const table = validTable(req.params.table);
  if (!table) return res.status(400).json({ error: 'Invalid table number' });
  res.json(await tableQr(req, table));
});

// All tables, for the printable stands sheet.
router.get('/qr', auth.requireAdmin, async (req, res) => {
  const tables = [];
  for (let n = 1; n <= config.tableCount; n += 1) {
    tables.push(await tableQr(req, n)); // sequential: tiny N, keeps it simple
  }
  res.json({ restaurant: config.restaurantName, tables });
});

module.exports = router;
