'use strict';
// Kitchen page: its own login, queue only. The kitchen role cannot reach
// the tables dashboard, billing, menu management or QR stands — those
// APIs return 403 for it. Admin login also works here.

const $ = (id) => document.getElementById(id);
const inr = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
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
    const me = await api('/api/staff/me');
    $('restaurant').textContent = `${me.restaurant} — Kitchen`;
    $('login-form').hidden = true;
    $('app').hidden = false;
    $('logout').hidden = false;
    loadKitchen();
    clearInterval(pollTimer);
    pollTimer = setInterval(loadKitchen, 5000);
  } catch {
    $('login-form').hidden = false;
    $('app').hidden = true;
    $('logout').hidden = true;
    clearInterval(pollTimer);
  }
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').hidden = true;
  try {
    await api('/api/staff/login', {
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
  await api('/api/staff/logout', { method: 'POST' });
  tryEnter();
};

/* ---------- queue ---------- */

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
  try {
    const data = await api('/api/staff/kitchen');
    $('queue').innerHTML =
      (data.queue.length ? data.queue.map(ticketHtml).join('') : '<p class="muted">No active orders. New orders appear here instantly.</p>') +
      (data.served.length ? `<h2 class="cat">Served (awaiting payment)</h2>${data.served.map(ticketHtml).join('')}` : '');
    document.querySelectorAll('[data-advance]').forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/staff/orders/${btn.dataset.advance}/status`, { method: 'PATCH', body: '{}' });
        loadKitchen();
      };
    });
  } catch {
    tryEnter(); // session expired — back to the login form
  }
}

tryEnter();
