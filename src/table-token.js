'use strict';

// Signed table links. Each table QR encodes /order?table=N&sig=XXXX where
// sig is an HMAC of the table number keyed by TABLE_SECRET. Customers just
// scan and order as before, but editing the table number in the URL (or
// dropping/forging sig) fails validation server-side, so an order can only
// ever land on the table whose QR was scanned.

const crypto = require('crypto');
const config = require('./config');

function signTable(table) {
  return crypto.createHmac('sha256', config.tableSecret)
    .update(`table:${table}`)
    .digest('hex')
    .slice(0, 24);
}

function verifyTable(table, sig) {
  if (!Number.isInteger(table) || typeof sig !== 'string' || !sig) return false;
  const expected = Buffer.from(signTable(table));
  const given = Buffer.from(sig);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function tableLink(baseUrl, table) {
  return `${baseUrl}/order?table=${table}&sig=${signTable(table)}`;
}

const INVALID_LINK_ERROR = 'Invalid table link. Please scan the QR code on your table.';

module.exports = { signTable, verifyTable, tableLink, INVALID_LINK_ERROR };
