'use strict';

// MODULE 5 — Menu management (admin only).
// Add/edit dishes, change prices and portion descriptions, mark sold out.
// Sold-out dishes stay visible on the customer menu but cannot be ordered.

const express = require('express');
const store = require('../store');
const auth = require('../auth');
const { wrap } = require('../http');

const router = express.Router();

function cleanDish(body, existing) {
  const dish = { ...(existing || {}) };
  if (body.name !== undefined) dish.name = String(body.name).trim().slice(0, 80);
  if (body.category !== undefined) dish.category = String(body.category).trim().slice(0, 40) || 'Menu';
  if (body.description !== undefined) dish.description = String(body.description).trim().slice(0, 300);
  if (body.spice !== undefined) dish.spice = String(body.spice).trim().slice(0, 20) || 'None';
  if (body.price !== undefined) dish.price = Number(body.price);
  if (body.prepMins !== undefined) dish.prepMins = Number(body.prepMins);
  if (body.veg !== undefined) dish.veg = Boolean(body.veg);
  if (body.soldOut !== undefined) dish.soldOut = Boolean(body.soldOut);
  return dish;
}

function validate(dish) {
  if (!dish.name) return 'Dish name is required';
  if (!Number.isFinite(dish.price) || dish.price < 0) return 'Price must be a non-negative number';
  return null;
}

router.post('/menu', auth.requireAdmin, wrap(async (req, res) => {
  const dish = cleanDish(req.body || {}, { category: 'Menu', description: '', spice: 'None', prepMins: 10, veg: true, soldOut: false });
  const error = validate(dish);
  if (error) return res.status(400).json({ error });
  dish.id = dish.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') +
    '-' + Math.random().toString(36).slice(2, 6);
  await store.mutate((db) => { db.menu.push(dish); });
  return res.status(201).json({ dish });
}));

router.put('/menu/:id', auth.requireAdmin, wrap(async (req, res) => {
  const dish = await store.mutate((db) => {
    const index = db.menu.findIndex((d) => d.id === req.params.id);
    if (index === -1) throw store.fail(404, 'Dish not found');
    const updated = cleanDish(req.body || {}, db.menu[index]);
    const error = validate(updated);
    if (error) throw store.fail(400, error);
    db.menu[index] = updated;
    return updated;
  });
  return res.json({ dish });
}));

// Quick sold-out toggle used by the kitchen during service.
router.patch('/menu/:id/sold-out', auth.requireAdmin, wrap(async (req, res) => {
  const dish = await store.mutate((db) => {
    const found = db.menu.find((d) => d.id === req.params.id);
    if (!found) throw store.fail(404, 'Dish not found');
    found.soldOut = req.body && req.body.soldOut !== undefined ? Boolean(req.body.soldOut) : !found.soldOut;
    return found;
  });
  return res.json({ dish });
}));

router.delete('/menu/:id', auth.requireAdmin, wrap(async (req, res) => {
  const removed = await store.mutate((db) => {
    const index = db.menu.findIndex((d) => d.id === req.params.id);
    if (index === -1) throw store.fail(404, 'Dish not found');
    return db.menu.splice(index, 1)[0];
  });
  return res.json({ removed });
}));

module.exports = router;
