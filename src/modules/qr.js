'use strict';

// MODULE 6 — Table QR generator (admin only).
// Each table's QR encodes a signed link {BASE_URL}/order?table=N&sig=...
// Customers scan it with Google Lens or the phone camera and land on the
// menu for that table; the signature stops anyone editing the table
// number in the URL to order onto another table.
// The admin page renders these as printable table stands.

const express = require('express');
const QRCode = require('qrcode');
const config = require('../config');
const auth = require('../auth');
const { wrap } = require('../http');
const { validTable } = require('./customer');
const { tableLink } = require('../table-token');

const router = express.Router();

function baseUrl(req) {
  return config.baseUrl || `${req.protocol}://${req.get('host')}`;
}

async function tableQr(req, table) {
  const url = tableLink(baseUrl(req), table);
  const qrDataUrl = await QRCode.toDataURL(url, { width: 480, margin: 2 });
  return { table, url, qrDataUrl };
}

// One table's QR (also handy for reprinting a single damaged stand).
router.get('/qr/:table', auth.requireAdmin, wrap(async (req, res) => {
  const table = validTable(req.params.table);
  if (!table) return res.status(400).json({ error: 'Invalid table number' });
  return res.json(await tableQr(req, table));
}));

// All tables, for the printable stands sheet.
router.get('/qr', auth.requireAdmin, wrap(async (req, res) => {
  const tables = [];
  for (let n = 1; n <= config.tableCount; n += 1) {
    tables.push(await tableQr(req, n)); // sequential: tiny N, keeps it simple
  }
  return res.json({ restaurant: config.restaurantName, tables });
}));

module.exports = router;
