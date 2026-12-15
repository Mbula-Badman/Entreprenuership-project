"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { MAX_ROWS, isValidDate, validateSalesRows } = require("../lib/validation");

test("validates leap days and rejects impossible dates", () => {
  assert.equal(isValidDate("2024-02-29"), true);
  assert.equal(isValidDate("2026-02-29"), false);
  assert.equal(isValidDate("29/02/2024"), false);
});

test("normalizes valid rows and rejects invalid business values", () => {
  const result = validateSalesRows([
    { date: "2026-10-01", product: " Unga ", category: " Food ", quantity: "10", unit_price: "150", unit_cost: "120" },
    { date: "2026-02-30", product: "", category: "Food", quantity: 0, unit_price: -1, unit_cost: "bad" }
  ]);
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.rows[0], {
    date: "2026-10-01",
    product: "Unga",
    category: "Food",
    quantity: 10,
    unit_price: 150,
    unit_cost: 120
  });
  assert.equal(result.errors.length, 5);
});

test("rejects empty and oversized imports", () => {
  assert.ok(validateSalesRows([]).errors.length);
  assert.match(validateSalesRows(new Array(MAX_ROWS + 1).fill({})).errors[0], /cannot exceed/);
});

test("rejects values that PostgreSQL would coerce or round", () => {
  const result = validateSalesRows([
    { date: "2026-10-01", product: "Item", category: "General", quantity: true, unit_price: " ", unit_cost: 1.239 }
  ]);
  assert.equal(result.rows.length, 0);
  assert.equal(result.errors.length, 3);
});
