# Restaurant QR Ordering

QR table ordering for restaurants, built for places like Manipal where the
table QR usually only shows a menu and a waiter still takes the order.

**How it works**

1. Each table has a printed QR stand. The QR encodes a signed public link
   with the table number inside it, e.g.
   `https://your-restaurant.example/order?table=5&sig=…`. The signature
   (HMAC keyed by `TABLE_SECRET`) means editing the table number in the
   URL — or dropping/forging `sig` — is rejected by the server, so orders
   can only land on the table whose QR was scanned.
2. The customer scans it with Google Lens or the phone camera. The menu
   opens already knowing the table — no app install, no login.
3. Dishes show photo-style cards, price, veg/non-veg mark, spice level and a
   clear portion description ("3 pieces of chicken + 1 boiled egg").
4. The customer picks quantities, adds a note ("less spicy"), and sends the
   order. It lands instantly in the kitchen queue tagged with the table.
5. Staff log in with one of two roles. **Admin** sees all tables
   (free/occupied, items, running total), billing (printable 80mm bill
   with a UPI payment QR for the exact amount), menu management and QR
   stands. **Kitchen** has its own login at `/kitchen` and sees only the
   order queue, moving tickets Accept → Preparing → Served; every other
   staff API returns 403 for the kitchen role.

## Run it locally

```bash
npm install
npm start
```

Then open:

- Customer: scan a table QR, scan the demo Table 5 QR shown on the home
  page (`/api/demo-qr.png`, fixed demo table only), or use the signed
  Table 5 demo link printed in the server startup log (unsigned
  `/order?table=5` links are rejected)
- Admin: http://localhost:3000/admin
- Kitchen: http://localhost:3000/kitchen

### Demo staff credentials

| Role    | Username  | Password     |
|---------|-----------|--------------|
| Admin   | `admin`   | `admin123`   |
| Kitchen | `kitchen` | `kitchen123` |

Change these (and `TABLE_SECRET`) before any real deployment — see
environment variables.

## Modules

Code is organised so each module can be reviewed/committed on its own:

| # | Module | Server | Frontend |
|---|--------|--------|----------|
| 1 | Customer ordering | `src/modules/customer.js` | `public/order.html`, `public/js/customer.js` |
| 2 | Staff login (admin + kitchen roles) + tables dashboard | `src/modules/admin.js`, `src/auth.js` | `public/admin.html`, `public/js/admin.js` |
| 3 | Kitchen queue | `src/modules/kitchen.js` | `public/kitchen.html`, `public/js/kitchen.js` + Kitchen tab in admin |
| 4 | Billing + print + UPI QR | `src/modules/billing.js` | Bill dialog in admin (print CSS in `public/css/styles.css`) |
| 5 | Menu management | `src/modules/menu.js`, seed in `src/menu-data.js` | Menu tab in admin |
| 6 | Table QR generator | `src/modules/qr.js` | QR stands tab in admin |

Shared pieces: `src/server.js` (wiring), `src/config.js` (env vars),
`src/store.js` (persistence), `src/table-token.js` (signed table links).

## Environment variables

Copy `.env.example` or set these in your hosting dashboard:

| Variable | Default | Meaning |
|----------|---------|---------|
| `PORT` | `3000` | Port to listen on |
| `ADMIN_USER` | `admin` | Admin username |
| `ADMIN_PASSWORD` | `admin123` | Admin password — **change in production** |
| `KITCHEN_USER` | `kitchen` | Kitchen username |
| `KITCHEN_PASSWORD` | `kitchen123` | Kitchen password — **change in production** |
| `TABLE_SECRET` | `demo-table-secret-change-me` | Signs table QR links — **change in production**; changing it invalidates printed QR stands (reprint them) |
| `SESSION_SECRET` | _(derived from `TABLE_SECRET`)_ | Signs staff session cookies — **set a real random value in production**; changing it logs everyone out |
| `DATABASE_URL` | _(unset = JSON file)_ | Postgres connection string (e.g. Neon). When set, state persists in Postgres — **required on Vercel** |
| `UPI_ID` | `manipalrasoi@okhdfcbank` | Merchant UPI id printed as payment QR on bills |
| `RESTAURANT_NAME` | `Manipal Rasoi` | Shown on menu, dashboard and bill |
| `GST_PERCENT` | `5` | GST added on the bill |
| `TABLE_COUNT` | `10` | Number of tables |
| `BASE_URL` | _(request origin)_ | Public URL baked into table QR codes, e.g. `https://your-restaurant.onrender.com` |

## Data & persistence

All state (menu, orders, bills) is one state object managed by
`src/store.js`, with two backends chosen by environment:

- **`DATABASE_URL` set (Vercel + Neon):** state lives in Postgres as one
  JSONB row in a single-row `app_state` table (created and seeded
  automatically on first request). Every mutation runs in a transaction
  that locks that row, so concurrent requests on different serverless
  instances serialise instead of overwriting each other. This is the
  mode to use anywhere the filesystem is ephemeral.
- **`DATABASE_URL` unset (local / Railway / a VPS):** state lives in
  `data/db.json` (gitignored, created on first run from the seed menu in
  `src/menu-data.js`), loaded into memory and rewritten on every change.
  Needs a persistent disk and a single server instance.

Sessions are stateless HMAC-signed cookies (`SESSION_SECRET`), so logins
work across restarts and serverless instances in both modes.

## Deployment notes

### Free: Vercel + Neon (no card, stays online)

1. Create a free database at [neon.tech](https://neon.tech) and copy its
   **pooled** connection string (the host containing `-pooler`, ending in
   `?sslmode=require`).
2. Push this repo to GitHub, then import it at
   [vercel.com/new](https://vercel.com/new). No build settings to change:
   `vercel.json` routes everything to `api/index.js`, which exports the
   Express app.
3. In the Vercel project's **Settings → Environment Variables**, set:
   `DATABASE_URL` (the Neon string), `SESSION_SECRET` and `TABLE_SECRET`
   (long random values), `ADMIN_PASSWORD`, `KITCHEN_PASSWORD`, `UPI_ID`,
   `RESTAURANT_NAME`. `BASE_URL` is not needed — the production domain is
   detected automatically for QR codes.
4. Deploy, log in at `/admin`, open **Table QR stands**, print, and place
   one on each table. Reprint if the domain ever changes.
5. Billing prints through the browser (`window.print`) with 80mm print
   CSS — connect the thermal printer as the default printer on the
   counter PC.

Note: Vercel's free Hobby plan is for personal/non-commercial use. It is
fine for a demo or pilot; a restaurant taking real orders should move to
a paid plan or a self-hosted server (below) — the same code runs in both.

### Render / Railway / a VPS (JSON-file mode)

1. Push this repo to GitHub.
2. Create a web service from the repo: build command `npm install`,
   start command `npm start`. (Or set `DATABASE_URL` and use Postgres
   here too.)
3. Set env vars: `ADMIN_PASSWORD`, `KITCHEN_PASSWORD`, `TABLE_SECRET`,
   `SESSION_SECRET`, `UPI_ID`, `RESTAURANT_NAME`, and `BASE_URL` to the
   deployed URL (so printed QR codes point at the real site).
4. Log in at `/admin`, open **Table QR stands**, print, and place one on
   each table. Reprint if `BASE_URL` ever changes.

Online card/UPI payment inside the menu (Razorpay etc.) is intentionally not
included yet: it needs the restaurant's merchant account and KYC. The
printed bill's UPI QR covers payment with zero setup.

## Known limitations (demo scope)

- One admin and one kitchen account (shared per role, not per person).
- Sessions are stateless signed cookies (12-hour expiry): logout clears
  the browser cookie, but a copied token stays valid until it expires.
  Rotating `SESSION_SECRET` invalidates all sessions immediately.
- Table links are signed, so the table number cannot be edited, but anyone
  holding a photo of a table's QR can still order to that table. For
  production, add a rotating table code or waiter confirmation.
- No inventory, table reservations, or multi-restaurant support.
