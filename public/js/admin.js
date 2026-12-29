'use strict';
// Admin app: login, tables dashboard, kitchen queue, billing/print,
// menu management and printable QR stands. All APIs here require the
// admin session cookie; customers only ever use /order.

const $ = (id) => document.getElementById(id);
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
let currentBill = null;
let pollTimer = null;

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/* ---------- login ---------- */

async function tryEnter() {
  try {
    const me = await api('/api/admin/me');
    if (me.role !== 'admin') { location.href = '/kitchen'; return; }
    $('restaurant').textContent = `${me.restaurant} — Admin`;
    $('login-form').hidden = true;
    $('app').hidden = false;
    $('logout').hidden = false;
    switchTab('dashboard');
  } catch {
    $('login-form').hidden = false;
    $('app').hidden = true;
    $('logout').hidden = true;
  }
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').hidden = true;
  try {
    await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ user: $('login-user').value, password: $('login-pass').value }),
    });
    await tryEnter();
  } catch (err) {
    $('login-error').textContent = err.message;
    $('login-error').hidden = false;
  }
});

$('logout').onclick = async () => {
  await api('/api/admin/logout', { method: 'POST' });
  clearInterval(pollTimer);
  tryEnter();
};

/* ---------- tabs ---------- */

document.querySelectorAll('.tabs button').forEach((btn) => {
  btn.onclick = () => switchTab(btn.dataset.tab);
});

function switchTab(tab) {
  document.querySelectorAll('.tabs button').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === tab));
  for (const name of ['dashboard', 'kitchen', 'menu', 'qr']) {
    $('tab-' + name).hidden = name !== tab;
  }
  clearInterval(pollTimer);
  if (tab === 'dashboard') { loadDashboard(); pollTimer = setInterval(loadDashboard, 5000); }
  if (tab === 'kitchen') { loadKitchen(); pollTimer = setInterval(loadKitchen, 5000); }
  if (tab === 'menu') loadMenuAdmin();
  if (tab === 'qr') loadQrStands();
}

/* ---------- dashboard + billing ---------- */

async function loadDashboard() {
  const data = await api('/api/admin/dashboard');
  $('tab-dashboard').innerHTML = `<div class="table-grid">${data.tables.map((t) => `
    <article class="table-card ${t.occupied ? 'occupied' : ''}">
      <div class="row"><strong>Table ${t.table}</strong>
        <span class="status-pill ${t.sessionOpen ? (t.occupied ? 'preparing' : 'served') : 'closed'}">${t.sessionOpen ? (t.occupied ? 'Open · Occupied' : 'Open') : 'Closed'}</span></div>
      ${t.sessionOpen && t.session && t.session.pin ? `
        <p class="guest-pin">Guest PIN <strong>${t.session.pin}</strong>
          <span class="muted">— tell the guests at this table</span></p>
        ${t.session.pinLockedUntil && new Date(t.session.pinLockedUntil) > new Date()
          ? `<p class="error">PIN locked after wrong attempts until ${new Date(t.session.pinLockedUntil).toLocaleTimeString('en-IN')} — close + reopen for a fresh PIN if guests are waiting.</p>` : ''}`
      : ''}
      ${t.occupied ? `
        <ul>${t.orders.flatMap((o) => o.items.map((i) =>
          `<li>${i.qty} × ${i.name} <span class="muted">(#${o.id} ${o.status})</span></li>`)).join('')}</ul>
        <div class="row"><strong>Running total</strong><strong>${inr(t.runningTotal)}</strong></div>`
      : `<p class="muted">${t.sessionOpen ? 'Open — waiting for the first order.' : 'Closed — open the table when guests sit down; you will get a guest PIN to tell them.'}</p>`}
      <div class="row" style="margin-top:10px;justify-content:flex-start;flex-wrap:wrap">
        ${t.occupied ? `<button class="primary small" data-bill="${t.table}">Generate bill</button>` : ''}
        ${t.sessionOpen
          ? `<button class="ghost small" data-close-session="${t.table}">Close session</button>`
          : `<button class="primary small" data-open-session="${t.table}">Open Table</button>`}
      </div>
    </article>`).join('')}</div>`;

  document.querySelectorAll('[data-bill]').forEach((btn) => {
    btn.onclick = () => generateBill(Number(btn.dataset.bill));
  });
  document.querySelectorAll('[data-open-session]').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/admin/tables/${btn.dataset.openSession}/session/open`, { method: 'POST', body: '{}' });
      loadDashboard();
    };
  });
  document.querySelectorAll('[data-close-session]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm(`Close Table ${btn.dataset.closeSession}? Its guest PIN stops working and customers cannot order until it is opened again with a new PIN. Unpaid orders can still be billed.`)) return;
      await api(`/api/admin/tables/${btn.dataset.closeSession}/session/close`, { method: 'POST', body: '{}' });
      loadDashboard();
    };
  });
}

async function generateBill(table) {
  const data = await api(`/api/admin/tables/${table}/bill`, { method: 'POST', body: '{}' });
  currentBill = data.bill;
  const b = data.bill;
  $('print-area').innerHTML = `
    <div class="bill">
      <h3>${data.restaurant}</h3>
      <div class="center">Table ${b.table} · Bill #${b.id}</div>
      <div class="center">${new Date(b.createdAt).toLocaleString('en-IN')}</div>
      <hr>
      <table>
        <tr><th>Item</th><th class="r">Qty</th><th class="r">Amount</th></tr>
        ${b.lines.map((l) => `<tr><td>${l.name}</td><td class="r">${l.qty}</td><td class="r">${inr(l.lineTotal)}</td></tr>`).join('')}
      </table>
      <hr>
      <table>
        <tr><td>Subtotal</td><td class="r">${inr(b.subtotal)}</td></tr>
        <tr><td>GST (${b.gstPercent}%)</td><td class="r">${inr(b.gst)}</td></tr>
        <tr><td><strong>Total</strong></td><td class="r"><strong>${inr(b.total)}</strong></td></tr>
      </table>
      <hr>
      <div class="center">Scan to pay ${inr(b.total)} via UPI</div>
      <img class="qr" src="${data.upiQrDataUrl}" alt="UPI payment QR">
      <div class="center">${data.upiId}</div>
      <div class="center">Thank you! Please visit again.</div>
    </div>`;
  $('bill-dialog').showModal();
}

$('bill-close').onclick = () => $('bill-dialog').close();
$('bill-print').onclick = () => window.print();
$('bill-paid').onclick = async () => {
  if (!currentBill) return;
  await api(`/api/admin/bills/${currentBill.id}/pay`, {
    method: 'POST', body: JSON.stringify({ method: 'UPI' }),
  });
  currentBill = null;
  $('bill-dialog').close();
  loadDashboard();
};

/* ---------- kitchen queue ---------- */

const NEXT_LABEL = { new: 'Accept', accepted: 'Start preparing', preparing: 'Mark served' };

function ticketHtml(o) {
  return `
  <div class="order-box">
    <div class="row"><strong>Table ${o.table} · Order #${o.id}</strong>
      <span class="status-pill ${o.status}">${o.status}</span></div>
    <ul style="margin:8px 0;padding-left:18px">
      ${o.items.map((i) => `<li>${i.qty} × ${i.name}</li>`).join('')}
    </ul>
    ${o.note ? `<p class="muted">Note: “${o.note}”</p>` : ''}
    <div class="row"><span class="muted">${new Date(o.createdAt).toLocaleTimeString('en-IN')} · ${inr(o.total)}</span>
      ${NEXT_LABEL[o.status] ? `<button class="primary small" data-advance="${o.id}">${NEXT_LABEL[o.status]}</button>` : ''}
    </div>
  </div>`;
}

async function loadKitchen() {
  const data = await api('/api/admin/kitchen');
  $('tab-kitchen').innerHTML =
    (data.queue.length ? data.queue.map(ticketHtml).join('') : '<p class="muted">No active orders. New orders appear here instantly.</p>') +
    (data.served.length ? `<h2 class="cat">Served (awaiting payment)</h2>${data.served.map(ticketHtml).join('')}` : '');
  document.querySelectorAll('[data-advance]').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/admin/orders/${btn.dataset.advance}/status`, { method: 'PATCH', body: '{}' });
      loadKitchen();
    };
  });
}

/* ---------- menu management ---------- */

async function loadMenuAdmin() {
  const data = await api('/api/menu');
  $('tab-menu').innerHTML = `
    <form class="dish-form" id="dish-form">
      <input name="name" placeholder="Dish name" required>
      <input name="category" placeholder="Category (e.g. Starters)" required>
      <input name="price" type="number" min="0" step="1" placeholder="Price ₹" required>
      <input name="spice" placeholder="Spice: None / Mild / Medium / Hot">
      <textarea name="description" class="full" rows="2" placeholder="Portion description, e.g. 3 pieces of chicken + 1 boiled egg"></textarea>
      <label><input type="checkbox" name="veg" checked style="width:auto"> Veg</label>
      <button class="primary" type="submit">Add dish</button>
    </form>
    ${data.dishes.map((d) => `
      <div class="menu-row">
        <span><strong>${d.name}</strong> <span class="muted">${d.category} · ${inr(d.price)}${d.soldOut ? ' · SOLD OUT' : ''}</span></span>
        <span>
          <button class="ghost small" data-edit="${d.id}">Edit price</button>
          <button class="ghost small" data-soldout="${d.id}">${d.soldOut ? 'Mark available' : 'Mark sold out'}</button>
          <button class="ghost small" data-delete="${d.id}">Delete</button>
        </span>
      </div>`).join('')}`;

  $('dish-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await api('/api/admin/menu', {
      method: 'POST',
      body: JSON.stringify({
        name: f.get('name'), category: f.get('category'),
        price: Number(f.get('price')), spice: f.get('spice') || 'None',
        description: f.get('description'), veg: f.get('veg') === 'on',
      }),
    });
    loadMenuAdmin();
  });

  document.querySelectorAll('[data-soldout]').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/admin/menu/${btn.dataset.soldout}/sold-out`, { method: 'PATCH', body: '{}' });
      loadMenuAdmin();
    };
  });
  document.querySelectorAll('[data-delete]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Delete this dish from the menu?')) return;
      await api(`/api/admin/menu/${btn.dataset.delete}`, { method: 'DELETE' });
      loadMenuAdmin();
    };
  });
  document.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.onclick = async () => {
      const dish = data.dishes.find((d) => d.id === btn.dataset.edit);
      const price = prompt(`New price for ${dish.name} (₹)`, dish.price);
      if (price === null) return;
      await api(`/api/admin/menu/${dish.id}`, {
        method: 'PUT', body: JSON.stringify({ price: Number(price) }),
      });
      loadMenuAdmin();
    };
  });
}

/* ---------- QR stands ---------- */

async function loadQrStands() {
  const data = await api('/api/admin/qr');
  $('tab-qr').innerHTML = `
    <p class="muted">Print this page and place one stand on each table. Customers scan with Google Lens or the camera; the menu opens already set to that table.</p>
    <p><button class="primary small" onclick="window.print()">Print stands</button></p>
    <div class="qr-grid">${data.tables.map((t) => `
      <div class="qr-stand">
        <h3 style="margin:0">${data.restaurant}</h3>
        <p class="muted" style="margin:4px 0">Scan to order</p>
        <img src="${t.qrDataUrl}" alt="QR code for table ${t.table}">
        <h2 style="margin:6px 0 0">Table ${t.table}</h2>
        <p class="muted" style="word-break:break-all">${t.url}</p>
      </div>`).join('')}</div>`;
}

tryEnter();
