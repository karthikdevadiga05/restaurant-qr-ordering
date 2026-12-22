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

const app = express();
app.use(express.json());
app.set('trust proxy', true); // correct req.protocol behind Render/Railway/Vercel

const publicDir = path.join(__dirname, '..', 'public');

// Customer page: the QR link lands here with ?table=N.
app.get('/order', (req, res) => res.sendFile(path.join(publicDir, 'order.html')));
// Admin page: login screen first; every admin API behind it needs a session.
app.get('/admin', (req, res) => res.sendFile(path.join(publicDir, 'admin.html')));
// Root just explains itself (customers arrive via QR, staff via /admin).
app.get('/', (req, res) => res.sendFile(path.join(publicDir, 'index.html')));

app.use(express.static(publicDir));

// Public customer API (menu, place order, order status).
app.use('/api', customer.router);
// Admin API: login is open, everything else is gated by requireAdmin
// inside each module.
app.use('/api/admin', admin);
app.use('/api/admin', kitchen);
app.use('/api/admin', billing);
app.use('/api/admin', menu);
app.use('/api/admin', qr);

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

store.load(); // seed data/db.json on first run

if (require.main === module) {
  app.listen(config.port, () => {
    console.log(`${config.restaurantName} QR ordering running at http://localhost:${config.port}`);
    console.log(`Customer demo: http://localhost:${config.port}/order?table=5`);
    console.log(`Admin:         http://localhost:${config.port}/admin`);
  });
}

module.exports = app;
