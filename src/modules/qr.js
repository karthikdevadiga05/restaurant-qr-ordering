'use strict';

// MODULE 6 — Table QR generator (admin stands + public demo QR).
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

// Public demo QR for the home page: anyone can scan it and try ordering.
// Deliberately fixed to ONE demo table and ignores any table parameter,
// so it can never mint signed links for other tables. In a real
// restaurant each table keeps its own printed QR (admin module above);
// this public one exists only so visitors can try the flow.
const DEMO_TABLE = 5;
const publicRouter = express.Router();

function demoUrl(req) {
  return tableLink(baseUrl(req), DEMO_TABLE);
}

// The signed demo link itself (home page uses it as the QR's tap target
// for visitors who are already on their phone).
publicRouter.get('/demo-table', (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ table: DEMO_TABLE, url: demoUrl(req) });
});

// Scannable PNG of the same signed link, generated per request so the
// signature is always valid for the current origin/base and secret.
publicRouter.get('/demo-qr.png', wrap(async (req, res) => {
  const png = await QRCode.toBuffer(demoUrl(req), { width: 520, margin: 2 });
  res.set('Content-Type', 'image/png');
  res.set('Cache-Control', 'no-store');
  return res.send(png);
}));

module.exports = { adminRouter: router, publicRouter, DEMO_TABLE };
