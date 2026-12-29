'use strict';

// Persistence layer with two backends, chosen by environment:
//
// - DATABASE_URL set (Vercel + Neon): the whole state (menu, orders,
//   bills, id sequences) is one JSONB row in a single-row `app_state`
//   table in Postgres. Every mutation runs in a transaction that locks
//   that row (SELECT ... FOR UPDATE), so concurrent requests on different
//   serverless instances cannot silently overwrite each other — they
//   serialise on the row lock. Reads are a plain SELECT per request, so
//   no instance ever serves stale in-memory state.
// - DATABASE_URL unset (local / Railway / a VPS): the original behaviour —
//   one JSON file (data/db.json, gitignored) loaded into memory and
//   rewritten on every change.
//
// Routes only talk to this module:
//   const db = await store.read();              // snapshot for reading
//   const out = await store.mutate((db) => {    // read-modify-write
//     ...change db...; return value;            // throw store.fail(400, '…')
//   });                                         // to abort with that error
//   store.nextId(db, 'order');                  // inside mutate()
//
// The whole-state-in-one-row design is deliberately simple: it fits one
// small restaurant (hundreds of orders, not millions) and keeps every
// route identical across backends. If order volume ever outgrows it,
// split orders/bills/menu into real tables behind this same interface.

const fs = require('fs');
const path = require('path');
const config = require('./config');
const seedMenu = require('./menu-data');
const tableSessions = require('./table-sessions');

// DB_PATH override exists mainly so tests can run against a temp file.
const DB_PATH = config.dbPath || path.join(__dirname, '..', 'data', 'db.json');
const USE_PG = Boolean(config.databaseUrl);

function seedDb() {
  // Deep-copy the seed so runtime edits never mutate the required module.
  return {
    menu: JSON.parse(JSON.stringify(seedMenu)),
    orders: [],
    bills: [],
    // All tables start closed; staff open a table when guests sit down.
    // (The public demo table is the one exception — see modules/qr.js.)
    tableSessions: {},
    seq: { order: 0, bill: 0, tableSession: 0 },
  };
}

// Tolerate older/partial state (e.g. a db.json from before a field existed).
function normalize(db) {
  const d = db && typeof db === 'object' ? db : {};
  if (!Array.isArray(d.menu)) d.menu = seedDb().menu;
  if (!Array.isArray(d.orders)) d.orders = [];
  if (!Array.isArray(d.bills)) d.bills = [];
  if (!d.seq || typeof d.seq !== 'object') d.seq = { order: 0, bill: 0, tableSession: 0 };
  if (!Number.isInteger(d.seq.order)) d.seq.order = 0;
  if (!Number.isInteger(d.seq.bill)) d.seq.bill = 0;
  // Migration for state saved before table sessions existed: tables
  // with unpaid orders become open sessions, the rest closed. Runs on
  // every read/mutate but only fills gaps, so it is a no-op once the
  // upgraded state has been persisted by the next mutation.
  tableSessions.ensure(d, config.tableCount);
  return d;
}

// Error carrying an HTTP status; the route wrapper turns it into that
// JSON response instead of a 500. Throwing inside mutate() rolls back.
function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function nextId(db, kind) {
  db.seq[kind] += 1;
  return db.seq[kind];
}

/* ---------------- JSON-file backend (local / Railway) ---------------- */

let fileDb;

function loadFile() {
  if (fileDb) return fileDb;
  try {
    fileDb = normalize(JSON.parse(fs.readFileSync(DB_PATH, 'utf8')));
  } catch {
    fileDb = seedDb();
    saveFile();
  }
  return fileDb;
}

function saveFile() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(fileDb, null, 2));
}

/* ---------------- Postgres backend (Vercel + Neon) ---------------- */

let pool;
let initPromise;

function getPool() {
  if (pool) return pool;
  const { Pool } = require('pg');
  let connectionString = config.databaseUrl;
  // Neon strings may carry libpq params node-postgres does not understand;
  // drop channel_binding (SSL is configured explicitly below).
  try {
    const url = new URL(connectionString);
    url.searchParams.delete('channel_binding');
    connectionString = url.toString();
  } catch { /* not a URL (key=value form) — pass through unchanged */ }
  const needsSsl = /sslmode=(require|verify-ca|verify-full)/.test(config.databaseUrl) ||
    /\.neon\.tech\b/.test(config.databaseUrl);
  pool = new Pool({
    connectionString,
    // Serverless: keep the pool tiny; Neon's pooled endpoint multiplexes.
    max: 2,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  // A pool-level error (e.g. Neon closing an idle connection) must not
  // crash the function instance; the next query opens a fresh connection.
  pool.on('error', (err) => console.error('Postgres pool error:', err.message));
  return pool;
}

// Create the table and seed the single state row on first use. Memoised
// per instance; safe to race across instances (IF NOT EXISTS / ON
// CONFLICT DO NOTHING).
function initPg() {
  if (!initPromise) {
    initPromise = (async () => {
      const p = getPool();
      await p.query(
        'CREATE TABLE IF NOT EXISTS app_state (' +
        'id int PRIMARY KEY, data jsonb NOT NULL, ' +
        'updated_at timestamptz NOT NULL DEFAULT now())'
      );
      await p.query(
        'INSERT INTO app_state (id, data) VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING',
        [JSON.stringify(seedDb())]
      );
    })().catch((err) => {
      initPromise = null; // let the next request retry instead of caching failure
      throw err;
    });
  }
  return initPromise;
}

async function readPg() {
  await initPg();
  const { rows } = await getPool().query('SELECT data FROM app_state WHERE id = 1');
  if (!rows.length) throw new Error('app_state row missing after init');
  return normalize(rows[0].data);
}

async function mutatePg(fn) {
  await initPg();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT data FROM app_state WHERE id = 1 FOR UPDATE'
    );
    if (!rows.length) throw new Error('app_state row missing after init');
    const db = normalize(rows[0].data);
    const result = fn(db);
    await client.query(
      'UPDATE app_state SET data = $1::jsonb, updated_at = now() WHERE id = 1',
      [JSON.stringify(db)]
    );
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/* ---------------- Public API ---------------- */

// Snapshot of current state. Treat as read-only; use mutate() to change.
async function read() {
  if (USE_PG) return readPg();
  return structuredClone(loadFile());
}

// Read-modify-write. fn(db) mutates db in place and returns a value;
// throwing (e.g. store.fail(400, '…')) aborts without persisting.
async function mutate(fn) {
  if (USE_PG) return mutatePg(fn);
  const db = loadFile();
  const snapshot = structuredClone(db);
  try {
    const result = fn(db);
    saveFile();
    return result;
  } catch (err) {
    fileDb = snapshot; // roll back in-memory state to match the file
    throw err;
  }
}

// Ensure storage exists (seed). Lazy: importing this module does no IO,
// which matters on Vercel where import happens per cold start.
async function init() {
  if (USE_PG) await initPg();
  else loadFile();
}

// For tests / graceful shutdown. Safe to call when unused.
async function close() {
  if (pool) {
    const p = pool;
    pool = null;
    initPromise = null;
    await p.end();
  }
}

module.exports = { read, mutate, nextId, fail, init, close, usingPostgres: USE_PG };
