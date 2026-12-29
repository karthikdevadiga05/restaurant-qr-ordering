'use strict';

// Table-session + guest-PIN behaviour, end to end over HTTP against a
// throwaway JSON-file DB seeded in the OLD shape (no tableSessions
// field), which also covers the migration: unpaid-order tables start
// open (and gain a PIN), the rest closed. Run with: npm test

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SECRET = 'test-table-secret';
const PORT = 20000 + (process.pid % 20000);
const BASE = `http://127.0.0.1:${PORT}`;

function sig(table) {
  return crypto.createHmac('sha256', SECRET).update(`table:${table}`)
    .digest('hex').slice(0, 24);
}

let server;
let tmpDir;
let adminCookie;
let kitchenCookie;

async function req(method, url, { body, cookie } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

async function login(user, password) {
  const { status, headers } = await req('POST', '/api/admin/login', { body: { user, password } });
  assert.equal(status, 200);
  return headers.get('set-cookie').split(';')[0];
}

// Order with an explicit PIN (undefined = send no PIN at all).
function orderWithPin(table, pin, signature = sig(table)) {
  return req('POST', '/api/orders', {
    body: {
      table, sig: signature,
      ...(pin === undefined ? {} : { pin }),
      items: [{ dishId: 'dosa', qty: 1 }],
    },
  });
}

async function dashboardPin(n) {
  const t = await dashboardTable(n);
  return t.session && t.session.pin;
}

// Order the way a seated guest does: with the session's current PIN,
// read from the admin dashboard as the waiter would.
async function order(table, signature = sig(table)) {
  return orderWithPin(table, await dashboardPin(table), signature);
}

function wrongPin(pin) {
  return String((Number(pin) + 1) % 10000).padStart(4, '0');
}

async function dashboardTable(n) {
  const { data } = await req('GET', '/api/admin/dashboard', { cookie: adminCookie });
  return data.tables.find((t) => t.table === n);
}

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-sessions-'));
  const dbPath = path.join(tmpDir, 'db.json');
  // Old-shape state: table 2 mid-meal (unpaid), table 3 already paid.
  fs.writeFileSync(dbPath, JSON.stringify({
    menu: [{
      id: 'dosa', name: 'Masala Dosa', category: 'Mains', price: 99,
      veg: true, spice: 'Mild', prepMins: 10, description: '1 dosa', soldOut: false,
    }],
    orders: [
      { id: 1, table: 2, items: [{ dishId: 'dosa', name: 'Masala Dosa', price: 99, qty: 1, lineTotal: 99 }], note: '', total: 99, status: 'served', paid: false, createdAt: new Date().toISOString() },
      { id: 2, table: 3, items: [{ dishId: 'dosa', name: 'Masala Dosa', price: 99, qty: 1, lineTotal: 99 }], note: '', total: 99, status: 'served', paid: true, createdAt: new Date().toISOString() },
    ],
    bills: [],
    seq: { order: 2, bill: 0 },
  }));
  server = spawn(process.execPath, ['src/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      TABLE_SECRET: SECRET,
      SESSION_SECRET: 'test-session-secret',
      ADMIN_PASSWORD: 'admin123',
      KITCHEN_PASSWORD: 'kitchen123',
      DATABASE_URL: '',
      DB_PATH: dbPath,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 100; i += 1) {
    try {
      const res = await fetch(BASE + '/');
      if (res.ok) break;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  adminCookie = await login('admin', 'admin123');
  kitchenCookie = await login('kitchen', 'kitchen123');
});

after(() => {
  if (server) server.kill();
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('migration: unpaid table open with a PIN, paid/empty tables closed', async () => {
  const t2 = await dashboardTable(2);
  assert.equal(t2.sessionOpen, true);
  assert.match(t2.session.pin, /^\d{4}$/); // existing open session gained a PIN
  assert.equal((await dashboardTable(3)).sessionOpen, false);
  assert.equal((await dashboardTable(3)).session.pin, null);
  assert.equal((await dashboardTable(1)).sessionOpen, false);
  // Mid-meal table can add more orders in the same session, with PIN.
  assert.equal((await order(2)).status, 201);
});

test('closed table cannot order (409), open table can, add-more works', async () => {
  const closed = await order(1);
  assert.equal(closed.status, 409);
  assert.match(closed.data.error, /Session ended/);

  const menu = await req('GET', `/api/menu?table=1&sig=${sig(1)}`);
  assert.equal(menu.data.sessionOpen, false);

  const opened = await req('POST', '/api/admin/tables/1/session/open',
    { body: {}, cookie: adminCookie });
  assert.equal(opened.status, 200);
  assert.equal(opened.data.sessionOpen, true);
  assert.match(opened.data.session.pin, /^\d{4}$/);
  // Re-opening an open table is idempotent: same session, same PIN.
  const reopened = await req('POST', '/api/admin/tables/1/session/open',
    { body: {}, cookie: adminCookie });
  assert.equal(reopened.data.session.pin, opened.data.session.pin);

  assert.equal((await order(1)).status, 201);
  assert.equal((await order(1)).status, 201); // second round, same session
  const status = await req('GET', `/api/order-status?table=1&sig=${sig(1)}`);
  assert.equal(status.data.sessionOpen, true);
  assert.equal(status.data.orders.length, 2);
});

test('paying closes session + kills PIN; reopening mints a different PIN', async () => {
  const oldPin = await dashboardPin(1);
  const billRes = await req('POST', '/api/admin/tables/1/bill',
    { body: {}, cookie: adminCookie });
  assert.equal(billRes.status, 201);
  const pay = await req('POST', `/api/admin/bills/${billRes.data.bill.id}/pay`,
    { body: { method: 'UPI' }, cookie: adminCookie });
  assert.equal(pay.status, 200);

  // The exact reported hole: same link after payment must not order.
  assert.equal((await order(1)).status, 409);
  const status = await req('GET', `/api/order-status?table=1&sig=${sig(1)}`);
  assert.equal(status.data.sessionOpen, false);
  assert.equal((await dashboardTable(1)).sessionOpen, false);

  const reopened = await req('POST', '/api/admin/tables/1/session/open',
    { body: {}, cookie: adminCookie });
  const newPin = reopened.data.session.pin;
  assert.match(newPin, /^\d{4}$/);
  assert.notEqual(newPin, oldPin);
  // Previous guest's PIN (e.g. from a QR photo + overheard PIN) fails.
  const stale = await orderWithPin(1, oldPin);
  assert.equal(stale.status, 403);
  assert.match(stale.data.error, /Wrong PIN/);
  assert.equal((await orderWithPin(1, newPin)).status, 201);
});

test('manual close blocks ordering; unpaid orders stay billable', async () => {
  await req('POST', '/api/admin/tables/4/session/open', { body: {}, cookie: adminCookie });
  assert.equal((await order(4)).status, 201);
  await req('POST', '/api/admin/tables/4/session/close', { body: {}, cookie: adminCookie });
  assert.equal((await order(4)).status, 409);
  const billRes = await req('POST', '/api/admin/tables/4/bill',
    { body: {}, cookie: adminCookie });
  assert.equal(billRes.status, 201);
});

test('newer unpaid orders keep session open when an older bill is paid', async () => {
  await req('POST', '/api/admin/tables/6/session/open', { body: {}, cookie: adminCookie });
  assert.equal((await order(6)).status, 201);
  const billRes = await req('POST', '/api/admin/tables/6/bill',
    { body: {}, cookie: adminCookie });
  assert.equal((await order(6)).status, 201); // ordered after bill generated
  await req('POST', `/api/admin/bills/${billRes.data.bill.id}/pay`,
    { body: {}, cookie: adminCookie });
  assert.equal((await dashboardTable(6)).sessionOpen, true);
  assert.equal((await order(6)).status, 201);
});

test('demo Table 5: home demo shows PIN, pay kills it, home reopens fresh', async () => {
  assert.equal((await order(5)).status, 409); // closed until demo entry used
  const demo = await req('GET', '/api/demo-table');
  assert.equal(demo.status, 200);
  assert.equal(demo.data.table, 5);
  assert.match(demo.data.pin, /^\d{4}$/); // home page displays this PIN
  assert.equal(demo.data.pin, await dashboardPin(5));
  assert.equal((await orderWithPin(5, undefined)).status, 403); // PIN still required
  assert.equal((await orderWithPin(5, demo.data.pin)).status, 201);

  const billRes = await req('POST', '/api/admin/tables/5/bill',
    { body: {}, cookie: adminCookie });
  await req('POST', `/api/admin/bills/${billRes.data.bill.id}/pay`,
    { body: {}, cookie: adminCookie });
  assert.equal((await orderWithPin(5, demo.data.pin)).status, 409); // old link+PIN dead

  const png = await fetch(BASE + '/api/demo-qr.png');
  assert.equal(png.status, 200);
  const demo2 = await req('GET', '/api/demo-table');
  assert.notEqual(demo2.data.pin, demo.data.pin);
  assert.equal((await orderWithPin(5, demo.data.pin)).status, 403); // stale PIN
  assert.equal((await orderWithPin(5, demo2.data.pin)).status, 201);
});

test('tampered signature still 403, open or closed, even with PIN', async () => {
  assert.equal((await order(1, sig(2))).status, 403); // table edited in URL
  assert.equal((await orderWithPin(1, await dashboardPin(1), sig(2))).status, 403);
  assert.equal((await order(3, 'forged')).status, 403);
  const menu = await req('GET', `/api/menu?table=1&sig=${sig(2)}`);
  assert.equal(menu.status, 403);
});

test('only admin opens/closes; kitchen and anonymous cannot', async () => {
  assert.equal((await req('POST', '/api/admin/tables/7/session/open', { body: {} })).status, 401);
  assert.equal((await req('POST', '/api/admin/tables/7/session/open',
    { body: {}, cookie: kitchenCookie })).status, 403);
  assert.equal((await req('POST', '/api/admin/tables/7/session/close',
    { body: {}, cookie: kitchenCookie })).status, 403);
  assert.equal((await req('GET', '/api/admin/dashboard', { cookie: kitchenCookie })).status, 403);
  // Kitchen queue itself is unchanged.
  assert.equal((await req('GET', '/api/staff/kitchen', { cookie: kitchenCookie })).status, 200);
  assert.equal((await dashboardTable(7)).sessionOpen, false);
});

test('no PIN and wrong PIN blocked (403); correct PIN works; PIN not in customer APIs', async () => {
  await req('POST', '/api/admin/tables/8/session/open', { body: {}, cookie: adminCookie });
  const pin = await dashboardPin(8);
  assert.match(pin, /^\d{4}$/);

  const noPin = await orderWithPin(8, undefined);
  assert.equal(noPin.status, 403);
  assert.match(noPin.data.error, /PIN your waiter gave you/);

  const wrong = await orderWithPin(8, wrongPin(pin));
  assert.equal(wrong.status, 403);
  assert.match(wrong.data.error, /Wrong PIN/);

  // Customer APIs expose session id/open state, never PIN or its hash.
  for (const url of [`/api/menu?table=8&sig=${sig(8)}`,
                     `/api/order-status?table=8&sig=${sig(8)}`]) {
    const { status, data } = await req('GET', url);
    assert.equal(status, 200);
    assert.equal(data.sessionOpen, true);
    assert.equal(data.pinRequired, true);
    assert.ok(Number.isInteger(data.sessionId));
    assert.ok(!('pin' in data) && !('pinHash' in data));
    assert.ok(!JSON.stringify(data).includes('pinHash'));
  }

  assert.equal((await orderWithPin(8, pin)).status, 201);
  assert.equal((await orderWithPin(8, pin)).status, 201); // add-more, same PIN
});

test('PIN guessing locks after 5 wrong attempts; reopen issues fresh PIN', async () => {
  await req('POST', '/api/admin/tables/9/session/open', { body: {}, cookie: adminCookie });
  const pin = await dashboardPin(9);
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await orderWithPin(9, wrongPin(pin))).status, 403);
  }
  const locked = await orderWithPin(9, pin); // even the correct PIN waits
  assert.equal(locked.status, 429);
  assert.match(locked.data.error, /Too many wrong PIN attempts/);
  assert.ok(locked.data.retryAfterSeconds > 0);

  // Staff escape hatch: close + reopen mints a fresh, unlocked PIN.
  await req('POST', '/api/admin/tables/9/session/close', { body: {}, cookie: adminCookie });
  assert.equal((await dashboardTable(9)).session.pin, null);
  const reopened = await req('POST', '/api/admin/tables/9/session/open',
    { body: {}, cookie: adminCookie });
  assert.notEqual(reopened.data.session.pin, pin);
  assert.equal((await orderWithPin(9, reopened.data.session.pin)).status, 201);
});

test('DEMO_QR_ENABLED=false: demo endpoints 404, no PIN exposed, table stays closed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qr-nodemo-'));
  const port = PORT + 1;
  const srv = spawn(process.execPath, ['src/server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, PORT: String(port), TABLE_SECRET: SECRET,
      SESSION_SECRET: 'test-session-secret', DATABASE_URL: '',
      DB_PATH: path.join(dir, 'db.json'), DEMO_QR_ENABLED: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    for (let i = 0; i < 100; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`);
        if (res.ok) break;
      } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    const demo = await fetch(`http://127.0.0.1:${port}/api/demo-table`);
    assert.equal(demo.status, 404);
    assert.ok(!(await demo.text()).includes('pin'));
    const png = await fetch(`http://127.0.0.1:${port}/api/demo-qr.png`);
    assert.equal(png.status, 404);
    // Demo table did not auto-open: ordering is still session-closed.
    const res = await fetch(`http://127.0.0.1:${port}/api/orders`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table: 5, sig: sig(5), pin: '0000',
        items: [{ dishId: 'chicken-biryani', qty: 1 }],
      }),
    });
    assert.equal(res.status, 409);
  } finally {
    srv.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
