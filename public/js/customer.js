'use strict';
// Customer page: table number + signature come from the QR link
// (?table=N&sig=...). The server verifies the signature on every call,
// so editing the table number in the URL does not work.
// No login — browse, pick quantities, send to kitchen, watch status.
// Ordering also needs the table's session open (staff open it; paying
// the bill closes it) plus that session's 4-digit guest PIN from the
// waiter. The PIN is remembered in localStorage keyed by session id,
// so it is entered once per session and a later group's new PIN is
// asked for again. When closed this page shows "Session ended" and
// the 5s status poll flips it back to the menu once a waiter reopens.

const params = new URLSearchParams(location.search);
const table = Number(params.get('table'));
const sig = params.get('sig') || '';
const cart = new Map(); // dishId -> qty
let dishes = [];
let sessionOpen = null; // null = not known yet
let sessionId = null; // current table session; PIN is stored per session

const $ = (id) => document.getElementById(id);
const inr = (n) => '₹' + n.toLocaleString('en-IN');

function pinKey(id) { return `restaurant-pin:${table}:${id}`; }

function storedPin() {
  if (!sessionId) return '';
  try { return localStorage.getItem(pinKey(sessionId)) || ''; } catch { return ''; }
}

function rememberPin(pin) {
  if (!sessionId) return;
  try {
    if (pin) localStorage.setItem(pinKey(sessionId), pin);
    else localStorage.removeItem(pinKey(sessionId));
  } catch { /* private mode: PIN just is not remembered */ }
}

// Show the PIN box while the session is open; prefill from this
// session's remembered PIN so returning guests are not asked again.
function renderPinBox() {
  const open = sessionOpen === true;
  $('pin-box').hidden = !open;
  if (!open) return;
  const saved = storedPin();
  if (saved && document.activeElement !== $('pin')) $('pin').value = saved;
  $('pin-saved').hidden = !saved;
}

function applySession(open, id) {
  if (typeof open !== 'boolean') return;
  const idChanged = id !== undefined && id !== null && id !== sessionId;
  if (open === sessionOpen && !idChanged) return;
  const wasOpen = sessionOpen;
  const oldSessionId = sessionId;
  sessionOpen = open;
  if (id !== undefined) sessionId = id;
  $('session-ended').hidden = open;
  $('menu').hidden = !open;
  $('cartbar').hidden = !open;
  if ((!open && wasOpen) || (open && wasOpen && idChanged)) {
    // Session closed under us (bill paid), or a new session/PIN
    // replaced it between polls: drop the unsent cart and the old
    // session's remembered PIN so the next group starts clean.
    cart.clear();
    for (const d of dishes) {
      const el = document.getElementById('qty-' + d.id);
      if (el) el.textContent = '0';
    }
    if (oldSessionId) {
      try { localStorage.removeItem(pinKey(oldSessionId)); } catch { /* ignore */ }
    }
    $('pin').value = '';
  }
  renderPinBox();
  renderCart();
}

function showError(msg) {
  $('error').textContent = msg;
  $('error').hidden = !msg;
}

function initials(name) {
  return name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

async function loadMenu() {
  const res = await fetch(`/api/menu?table=${table}&sig=${encodeURIComponent(sig)}`);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    showError(data.error || 'Invalid table link. Please scan the QR code on your table.');
    $('send').disabled = true;
    return;
  }
  const data = await res.json();
  applySession(data.sessionOpen, data.sessionId);
  dishes = data.dishes;
  $('restaurant').textContent = data.restaurant;
  document.title = `${data.restaurant} — Table ${table}`;

  const categories = [...new Set(dishes.map((d) => d.category))];
  $('menu').innerHTML = categories.map((cat) => `
    <h2 class="cat">${cat}</h2>
    <div class="grid">
      ${dishes.filter((d) => d.category === cat).map(cardHtml).join('')}
    </div>`).join('');

  for (const dish of dishes) {
    const minus = document.querySelector(`[data-minus="${dish.id}"]`);
    const plus = document.querySelector(`[data-plus="${dish.id}"]`);
    if (minus) minus.onclick = () => setQty(dish.id, (cart.get(dish.id) || 0) - 1);
    if (plus) plus.onclick = () => setQty(dish.id, (cart.get(dish.id) || 0) + 1);
  }
  renderCart();
}

function cardHtml(d) {
  return `
  <article class="card ${d.soldOut ? 'sold-out' : ''}">
    <div class="dish-art" aria-hidden="true">${initials(d.name)}</div>
    <h3>${d.name}</h3>
    <p class="desc">${d.description}</p>
    <div class="meta">
      <span class="veg-mark ${d.veg ? '' : 'nonveg'}" title="${d.veg ? 'Veg' : 'Non-veg'}"></span>
      <span>${d.veg ? 'Veg' : 'Non-veg'}</span>
      ${d.spice && d.spice !== 'None' ? `<span>Spice: ${d.spice}</span>` : ''}
      <span>~${d.prepMins} min</span>
      ${d.soldOut ? '<strong>Sold out</strong>' : ''}
    </div>
    <div class="row">
      <span class="price">${inr(d.price)}</span>
      <span class="qty">
        <button data-minus="${d.id}" ${d.soldOut ? 'disabled' : ''} aria-label="Remove one ${d.name}">−</button>
        <strong id="qty-${d.id}">0</strong>
        <button data-plus="${d.id}" ${d.soldOut ? 'disabled' : ''} aria-label="Add one ${d.name}">+</button>
      </span>
    </div>
  </article>`;
}

function setQty(dishId, qty) {
  if (qty <= 0) cart.delete(dishId); else cart.set(dishId, Math.min(qty, 50));
  const el = document.getElementById('qty-' + dishId);
  if (el) el.textContent = cart.get(dishId) || 0;
  renderCart();
}

function renderCart() {
  let count = 0; let total = 0;
  for (const [dishId, qty] of cart) {
    const dish = dishes.find((d) => d.id === dishId);
    if (dish) { count += qty; total += dish.price * qty; }
  }
  $('cart-summary').textContent = count ? `${count} item${count > 1 ? 's' : ''} selected` : 'Cart is empty';
  $('cart-total').textContent = count ? inr(total) : '';
  $('send').disabled = count === 0 || sessionOpen === false ||
    !/^\d{4}$/.test($('pin').value.trim());
}

async function sendOrder() {
  showError('');
  $('send').disabled = true;
  $('send').textContent = 'Sending…';
  try {
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        table,
        sig,
        items: [...cart].map(([dishId, qty]) => ({ dishId, qty })),
        pin: $('pin').value.trim(),
        note: $('note').value.trim(),
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      // Wrong/expired PIN: forget the remembered one and ask again.
      if (res.status === 403 && /PIN/.test(data.error || '')) {
        rememberPin('');
        $('pin').value = '';
        renderPinBox();
        $('pin').focus();
      }
      throw new Error(data.error || 'Could not send order');
    }
    rememberPin($('pin').value.trim()); // correct PIN: ask only once
    renderPinBox();
    cart.clear();
    $('note').value = '';
    for (const d of dishes) {
      const el = document.getElementById('qty-' + d.id);
      if (el) el.textContent = '0';
    }
    await loadStatus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (err) {
    showError(err.message);
    // 409 = session closed between loading the menu and sending;
    // refresh status so the page flips to "Session ended".
    loadStatus();
  } finally {
    $('send').textContent = 'Send order to kitchen';
    renderCart();
  }
}

async function loadStatus() {
  const res = await fetch(`/api/order-status?table=${table}&sig=${encodeURIComponent(sig)}`);
  if (!res.ok) return;
  const data = await res.json();
  applySession(data.sessionOpen, data.sessionId);
  $('status-section').hidden = data.orders.length === 0;
  $('status-list').innerHTML = data.orders.map((o) => `
    <div class="order-box">
      <div class="row"><strong>Order #${o.id}</strong><span class="status-pill ${o.status}">${o.status}</span></div>
      <div class="muted">${o.items.map((i) => `${i.qty} × ${i.name}`).join(', ')}${o.note ? ` — “${o.note}”` : ''}</div>
      <div class="row"><span class="muted">${new Date(o.createdAt).toLocaleTimeString('en-IN')}</span><strong>${inr(o.total)}</strong></div>
    </div>`).join('') +
    (data.orders.length ? `<p><strong>Running total (pay at counter / UPI on bill): ${inr(data.runningTotal)}</strong></p>` : '');
}

async function init() {
  if (!Number.isInteger(table) || table < 1 || !sig) {
    showError('Invalid table link. Please scan the QR code on your table.');
    $('send').disabled = true;
    return;
  }
  $('table-badge').textContent = `Table ${table}`;
  $('send').onclick = sendOrder;
  $('pin').addEventListener('input', () => {
    $('pin').value = $('pin').value.replace(/\D/g, '').slice(0, 4);
    renderCart();
  });
  $('pin-change').onclick = () => {
    rememberPin('');
    $('pin').value = '';
    renderPinBox();
    renderCart();
    $('pin').focus();
  };
  await loadMenu();
  await loadStatus();
  setInterval(loadStatus, 5000); // kitchen status updates appear here
}

init();
