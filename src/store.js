'use strict';

// Tiny JSON-file persistence layer.
//
// The whole database is one JSON file (data/db.json, gitignored) loaded into
// memory and rewritten on every change. That is perfect for a single small
// restaurant running on one server, and keeps setup at zero.
//
// Swapping for a hosted DB later: every route talks to this module only.
// Replace load()/save() and the helpers below with calls to Postgres/SQLite
// (e.g. Supabase, Neon, Turso) keeping the same function signatures, and no
// route or frontend code needs to change. See README "Deployment notes".

const fs = require('fs');
const path = require('path');
const seedMenu = require('./menu-data');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');

let db;

function load() {
  if (db) return db;
  try {
    db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch {
    db = { menu: seedMenu, orders: [], bills: [], seq: { order: 0, bill: 0 } };
    save();
  }
  return db;
}

function save() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function nextId(kind) {
  const d = load();
  d.seq[kind] += 1;
  return d.seq[kind];
}

module.exports = { load, save, nextId };
