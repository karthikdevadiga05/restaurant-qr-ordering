'use strict';

// Entry point: wires the six modules into one Express app and serves the
// vanilla-JS frontend from /public (no build step).

const path = require('path');
const express = require('express');
const config = require('./config');
const store = require('./store');

const customer = require('./modules/customer'); // 1. Customer ordering
const admin = require('./modules/admin');       // 2. Admin login + dashboard
const kitchen = require('./modules/kitchen');   // 3. Kitchen queue
const billing = require('./modules/billing');   // 4. Billing + UPI payment
const menu = require('./modules/menu');         // 5. Menu management
const qr = require('./modules/qr');             // 6. Table QR generator
const { tableLink } = require('./table-token');

const app = express();
app.use(express.json());
app.set('trust proxy', true); // correct req.protocol behind Render/Railway/Vercel

const publicDir = path.join(__dirname, '..', 'public');

// Customer page: the signed QR link lands here with ?table=N&sig=...
app.get('/order', (req, res) => res.sendFile(path.join(publicDir, 'order.html')));
// Admin page: login screen first; every admin API behind it needs a session.
app.get('/admin', (req, res) => res.sendFile(path.join(publicDir, 'admin.html')));
// Kitchen page: its own login; kitchen role sees only the queue.
app.get('/kitchen', (req, res) => res.sendFile(path.join(publicDir, 'kitchen.html')));
// Root just explains itself (customers arrive via QR, staff via /admin).
app.get('/', (req, res) => res.sendFile(path.join(publicDir, 'index.html')));

app.use(express.static(publicDir));

// Public demo-table QR for the home page (fixed demo table only).
app.use('/api', qr.publicRouter);
// Public customer API (menu, place order, order status).
app.use('/api', customer.router);
// Staff API: login is open, everything else is gated by role inside each
// module (admin = everything, kitchen = queue only). Mounted under both
// /api/admin (admin page) and /api/staff (kitchen page) — same handlers.
app.use('/api/admin', admin);
app.use('/api/staff', admin);
app.use('/api/staff', kitchen);
app.use('/api/admin', kitchen);
app.use('/api/admin', billing);
app.use('/api/admin', menu);
app.use('/api/admin', qr.adminRouter);

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// No storage IO at import time: on Vercel this module is loaded per cold
// start and the filesystem is ephemeral. store.read()/mutate() initialise
// lazily on first request (seeding the JSON file or the Postgres row).
if (require.main === module) {
  store.init().catch((err) => console.error('Storage init failed:', err.message));
  app.listen(config.port, () => {
    console.log(`${config.restaurantName} QR ordering running at http://localhost:${config.port}`);
    console.log(`Customer demo: ${tableLink(`http://localhost:${config.port}`, 5)}`);
    console.log(`Admin:         http://localhost:${config.port}/admin`);
    console.log(`Kitchen:       http://localhost:${config.port}/kitchen`);
  });
}

module.exports = app;
