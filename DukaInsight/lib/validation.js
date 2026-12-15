"use strict";

const REQUIRED_FIELDS = ["date", "product", "category", "quantity", "unit_price", "unit_cost"];
const MAX_ROWS = 10000;

function isValidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function parseNumeric(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function hasPrecision(value, decimalPlaces) {
  const scaled = value * (10 ** decimalPlaces);
  return Math.abs(scaled - Math.round(scaled)) <= Number.EPSILON * Math.max(1, Math.abs(scaled)) * 2;
}

function validateSalesRows(rows) {
  const errors = [];
  if (!Array.isArray(rows) || rows.length === 0) {
    return { errors: ["Provide at least one sales record."], rows: [] };
  }
  if (rows.length > MAX_ROWS) {
    return { errors: ["A single import cannot exceed " + MAX_ROWS + " records."], rows: [] };
  }

  const validRows = [];
  rows.forEach((row, index) => {
    const rowNumber = index + 1;
    const record = row && typeof row === "object" && !Array.isArray(row) ? row : {};
    const product = typeof record.product === "string" ? record.product.trim() : "";
    const category = typeof record.category === "string" ? record.category.trim() : "";
    const quantity = parseNumeric(record.quantity);
    const unitPrice = parseNumeric(record.unit_price);
    const unitCost = parseNumeric(record.unit_cost);
    const rowErrors = [];

    if (!isValidDate(record.date)) rowErrors.push("date must be a valid YYYY-MM-DD date");
    if (!product) rowErrors.push("product name is required");
    else if (product.length > 120) rowErrors.push("product name must be 120 characters or fewer");
    if (!category) rowErrors.push("category is required");
    else if (category.length > 80) rowErrors.push("category must be 80 characters or fewer");
    if (quantity == null || quantity <= 0 || quantity > 99999999999 || !hasPrecision(quantity, 3)) {
      rowErrors.push("quantity must be a number greater than zero");
    }
    if (unitPrice == null || unitPrice < 0 || unitPrice > 999999999999.99 || !hasPrecision(unitPrice, 2)) {
      rowErrors.push("unit_price must be a number greater than or equal to zero");
    }
    if (unitCost == null || unitCost < 0 || unitCost > 999999999999.99 || !hasPrecision(unitCost, 2)) {
      rowErrors.push("unit_cost must be a number greater than or equal to zero");
    }

    if (rowErrors.length) {
      rowErrors.forEach((message) => errors.push("Record " + rowNumber + ": " + message + "."));
    } else {
      validRows.push({
        date: record.date,
        product,
        category,
        quantity,
        unit_price: unitPrice,
        unit_cost: unitCost
      });
    }
  });
  return { errors, rows: validRows };
}

module.exports = { MAX_ROWS, REQUIRED_FIELDS, isValidDate, validateSalesRows };
