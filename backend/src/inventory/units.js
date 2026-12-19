// Quantities and units.
//
// Stock is counted in the product's base unit (pc, kg, litre…). A product can
// also be sold in bigger packs ("carton" = 24 pc, "bori" = 50 kg): the bill
// line keeps the pack and its factor, stock moves by qty × factor base units.
//
// Money is always integer paise. Quantities may be decimal (0.25 kg), kept to
// 3 decimal places so repeated adding never drifts (0.1 + 0.2 = 0.3).

const BASE_UNITS = ["pc", "kg", "g", "l", "ml", "m", "dozen", "pack", "box"];
// Units that can be sold in fractions; pieces, packs and boxes can't
const DECIMAL_UNITS = new Set(["kg", "g", "l", "ml", "m"]);
const QTY_DP = 3;
const MAX_QTY = 1000000;

const roundQty = (n) => Math.round(Number(n) * 10 ** QTY_DP) / 10 ** QTY_DP;

const decimalPlaces = (n) => {
  const [, fraction = ""] = String(n).split(".");
  return fraction.length;
};

// Problem with a quantity, or null. `decimal`: may it be a fraction?
function qtyProblem(qty, { decimal = false } = {}) {
  const n = Number(qty);
  if (!Number.isFinite(n) || n <= 0) return "quantity 0 se zyada honi chahiye";
  if (n > MAX_QTY) return "quantity bahut badi hai";
  if (!decimal && !Number.isInteger(n)) return "is item ki quantity poori ginti me hoti hai";
  if (decimalPlaces(n) > QTY_DP) return `quantity me ${QTY_DP} decimal tak hi`;
  return null;
}

const allowsDecimal = (product) => DECIMAL_UNITS.has(product?.baseUnit || "pc");

/**
 * The sellable unit named `unit` for this product: { unit, factor }.
 * No unit (or the base unit) is factor 1. Throws on a unit the product
 * doesn't have.
 */
function unitOf(product, unit) {
  const base = product?.baseUnit || "pc";
  if (!unit || unit === base) return { unit: base, factor: 1 };
  const pack = (product.units || []).find((u) => u.name.toLowerCase() === String(unit).toLowerCase());
  if (!pack) {
    const error = new Error(`${product.name} ki unit "${unit}" nahi hai (units: ${[base, ...(product.units || []).map((u) => u.name)].join(", ")})`);
    error.code = "BAD_UNIT";
    throw error;
  }
  return { unit: pack.name, factor: pack.factor };
}

// qty in `unit` → base units
const toBase = (qty, factor) => roundQty(Number(qty) * factor);

module.exports = { BASE_UNITS, DECIMAL_UNITS, QTY_DP, MAX_QTY, roundQty, qtyProblem, allowsDecimal, unitOf, toBase };
