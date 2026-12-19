// Pure rules for purchase bills: units on supplier bills, line values, how
// freight / discount / GST land in item cost, totals that must add up,
// weighted-average cost. No database here; purchase.service uses these.
//
// Money is integer paise throughout. Quantities may be decimal (kg, litre).

const { roundQty, allowsDecimal } = require("../inventory/units");

// Within this, a printed total that differs from the lines is round-off
const ROUND_OFF_LIMIT = 100; // ₹1
// qty × rate − discount may differ from the printed amount by this much
const LINE_TOLERANCE = 100;

const nameKey = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");

const billNoKey = (s) => {
  const key = String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return key || null;
};

const gstinOk = (s) => /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(String(s || "").toUpperCase());

const toPaise = (rupees) => {
  if (rupees === null || rupees === undefined || rupees === "") return null;
  const n = Number(rupees);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

// Unit words seen on Indian supplier bills → one spelling
const UNIT_WORDS = {
  pc: ["pc", "pcs", "piece", "pieces", "nos", "no", "nag", "number", "numbers", "unit", "units", "ea", "each", "पीस", "नग"],
  kg: ["kg", "kgs", "kilo", "kilos", "kilogram", "kilograms", "किलो"],
  g: ["g", "gm", "gms", "gram", "grams", "gr", "ग्राम"],
  l: ["l", "lt", "ltr", "ltrs", "litre", "litres", "liter", "liters", "लीटर"],
  ml: ["ml", "mls", "millilitre", "milliliter"],
  m: ["m", "mtr", "mtrs", "meter", "metre", "meters", "metres"],
  dozen: ["dozen", "doz", "dz", "dzn", "दर्जन"],
  pack: ["pack", "packs", "pkt", "pkts", "packet", "packets", "pouch", "पैकेट"],
  box: ["box", "boxes", "bx", "डिब्बा"],
  carton: ["carton", "cartons", "ctn", "ctns", "cartoon", "case", "cases", "cs", "पेटी", "peti"],
  bag: ["bag", "bags", "bori", "bora", "sack", "बोरी"],
  bottle: ["bottle", "bottles", "btl", "btls"],
  tin: ["tin", "tins", "jar", "jars"],
  strip: ["strip", "strips"],
};
const UNIT_LOOKUP = new Map(Object.entries(UNIT_WORDS).flatMap(([unit, words]) => words.map((w) => [w, unit])));

// "Pcs." → "pc", "CTN" → "carton"; an unknown word is kept (lowercased)
function normalizeUnit(raw) {
  const word = String(raw || "").toLowerCase().replace(/[.\s]/g, "");
  if (!word) return null;
  return UNIT_LOOKUP.get(word) || word;
}

// Units that convert without the product saying so
const CONVERT = { "g>kg": 0.001, "kg>g": 1000, "ml>l": 0.001, "l>ml": 1000, "dozen>pc": 12 };

/**
 * The product unit a bill line is counted in, and base units per bill unit:
 * { unit, factor, assumed } or null when the bill unit means nothing for
 * this product (the owner has to say).
 */
function resolveUnit(product, billUnit) {
  const base = product.baseUnit || "pc";
  const unit = normalizeUnit(billUnit);
  if (!unit) return { unit: base, factor: 1, assumed: true };
  if (unit === base) return { unit: base, factor: 1, assumed: false };
  const pack = (product.units || []).find((u) => normalizeUnit(u.name) === unit);
  if (pack) return { unit: pack.name, factor: pack.factor, assumed: false };
  const factor = CONVERT[`${unit}>${base}`];
  if (factor) return { unit, factor, assumed: false, converted: true };
  return null;
}

/**
 * A line's value before tax and its GST, from what the bill printed.
 * amountsIncludeTax: the bill's rates/amounts already include GST.
 * Returns { taxablePaise, taxPaise, problems: [codes] }.
 */
function lineMath(line, amountsIncludeTax = false) {
  const problems = [];
  const discount = line.discountPaise || 0;
  const gross = line.qty != null && line.ratePaise != null ? Math.round(Number(line.qty) * line.ratePaise) : null;
  const net = gross === null ? null : gross - discount;
  if (net !== null && line.amountPaise != null && Math.abs(net - line.amountPaise) > LINE_TOLERANCE) problems.push("AMOUNT_MISMATCH");
  const value = line.amountPaise != null ? line.amountPaise : net;
  if (value === null) return { taxablePaise: null, taxPaise: line.taxPaise ?? null, problems: [...problems, "VALUE_MISSING"] };

  const pct = Number(line.taxPct) || 0;
  let tax;
  let taxable;
  if (amountsIncludeTax) {
    tax = line.taxPaise != null ? line.taxPaise : pct ? Math.round((value * pct) / (100 + pct)) : 0;
    taxable = value - tax;
  } else {
    taxable = value;
    tax = line.taxPaise != null ? line.taxPaise : pct ? Math.round((taxable * pct) / 100) : 0;
  }
  if (taxable < 0 || tax < 0) problems.push("NEGATIVE_VALUE");
  return { taxablePaise: taxable, taxPaise: tax, problems };
}

/**
 * Split `total` paise over `weights` in proportion, exactly (largest
 * remainder), so the parts always add back to the total. Works for a
 * negative total (a discount).
 */
function allocate(total, weights) {
  const sum = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (!total || !weights.length) return weights.map(() => 0);
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const ws = sum > 0 ? weights.map((w) => Math.max(0, w)) : weights.map(() => 1);
  const wsum = ws.reduce((a, w) => a + w, 0);
  const exact = ws.map((w) => (abs * w) / wsum);
  const parts = exact.map(Math.floor);
  let left = abs - parts.reduce((a, p) => a + p, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left -= 1) parts[order[k][1]] += 1;
  return parts.map((p) => p * sign);
}

const LINE_MESSAGES = {
  NOT_MATCHED: "which product is this? (pick one, or add it as a new product, or skip)",
  QTY_MISSING: "quantity not readable",
  VALUE_MISSING: "amount not readable",
  AMOUNT_MISMATCH: "qty × rate doesn't match the amount",
  NEGATIVE_VALUE: "amount below zero",
  UNIT_UNKNOWN: "unit doesn't fit this product",
  QTY_FRACTION: "this product is counted in whole numbers",
  NEW_PRODUCT_INCOMPLETE: "new product needs a name and a selling price",
};

/**
 * Check a bill and work out what confirming it would do.
 *   bill: the PurchaseBill (plain object)
 *   products: Map(productId string → product) for matched lines
 *   tenantGstin: the shop's GSTIN, if registered
 * Returns { lines, totals, problems, warnings, ok, gstClaimable }.
 * `problems` block confirming; `warnings` are shown but don't.
 */
function evaluate(bill, { products = new Map(), tenantGstin = null } = {}) {
  const problems = [];
  const warnings = [];
  const lines = (bill.lines || []).map((line) => {
    const math = lineMath(line, bill.amountsIncludeTax);
    const out = { ...line, taxablePaise: math.taxablePaise, taxPaise: math.taxPaise, problems: [...math.problems], warnings: [] };
    if (line.status === "SKIP") {
      out.problems = out.problems.filter((p) => p === "VALUE_MISSING");
      return out;
    }
    if (!(Number(line.qty) > 0)) out.problems.push("QTY_MISSING");
    if (line.status === "SUGGESTED" || line.status === "UNMATCHED") out.problems.push("NOT_MATCHED");
    if (line.status === "NEW" && (!line.newProduct?.name || !(line.newProduct?.pricePaise >= 0) || line.newProduct?.pricePaise === null)) out.problems.push("NEW_PRODUCT_INCOMPLETE");

    const product = line.status === "MATCHED" ? products.get(String(line.productId)) : line.status === "NEW" ? { baseUnit: line.newProduct?.baseUnit || normalizeUnit(line.unit) || "pc", units: [], name: line.newProduct?.name } : null;
    if (line.status === "MATCHED" && !product) out.problems.push("NOT_MATCHED");
    if (product) {
      const unit = resolveUnit(product, line.unit);
      if (!unit) out.problems.push("UNIT_UNKNOWN");
      else {
        out.productUnit = unit.unit;
        out.factor = unit.factor;
        if (Number(line.qty) > 0) {
          out.baseQty = roundQty(Number(line.qty) * unit.factor);
          if (!allowsDecimal(product) && !Number.isInteger(out.baseQty)) out.problems.push("QTY_FRACTION");
        }
        if (unit.assumed) out.warnings.push(`unit not printed: taken as ${unit.unit}`);
      }
    }
    for (const field of line.unclear || []) out.warnings.push(`${field} hard to read: please check`);
    return out;
  });

  if (!lines.length) problems.push({ code: "NO_LINES", message: "No items on this bill" });
  for (const line of lines) {
    for (const code of [...new Set(line.problems)]) problems.push({ code, line: line.no, message: `Item ${line.no} (${line.name || "?"}): ${LINE_MESSAGES[code] || code}` });
    for (const w of line.warnings) warnings.push({ line: line.no, message: `Item ${line.no} (${line.name || "?"}): ${w}` });
  }

  // ---- totals ----
  const value = (n) => n || 0;
  const taxable = lines.reduce((a, l) => a + value(l.taxablePaise), 0);
  const lineTax = lines.reduce((a, l) => a + value(l.taxPaise), 0);
  const tax = lineTax + value(bill.extraTaxPaise);
  const charges = value(bill.chargesPaise);
  const discount = value(bill.billDiscountPaise);
  let roundOff = value(bill.roundOffPaise);
  let computed = taxable + tax + charges - discount + roundOff;
  const printed = bill.totalPaise;
  let autoRoundOff = 0;
  if (printed != null) {
    const diff = printed - computed;
    if (Math.abs(diff) <= ROUND_OFF_LIMIT) {
      autoRoundOff = diff;
      roundOff += diff;
      computed += diff;
    } else {
      problems.push({ code: "TOTAL_MISMATCH", message: `Items add up to ₹${(computed / 100).toFixed(2)} but the bill total is ₹${(printed / 100).toFixed(2)}` });
    }
  } else {
    warnings.push({ message: "Bill total not readable: using the items' total" });
  }
  const payable = printed != null ? printed : computed;

  // ---- GST: input credit only for a registered shop buying on a GST bill ----
  const supplierGstin = String(bill.supplier?.gstin || "").toUpperCase();
  const canClaim = Boolean(tenantGstin && gstinOk(supplierGstin) && tax > 0);
  const gstClaimable = bill.gstClaimable === false ? false : bill.gstClaimable === true ? canClaim : canClaim;
  if (bill.gstClaimable === true && !canClaim && tax > 0) warnings.push({ message: "GST can't be claimed (shop or supplier GSTIN missing): it is added to cost" });

  // ---- landed cost per line ----
  const weights = lines.map((l) => value(l.taxablePaise));
  const extraTaxShares = allocate(value(bill.extraTaxPaise), weights);
  const poolShares = allocate(charges - discount + roundOff, weights);
  let inventory = 0;
  let expense = 0;
  lines.forEach((l, i) => {
    const lineTaxAll = value(l.taxPaise) + extraTaxShares[i];
    l.costPaise = l.taxablePaise === null ? null : value(l.taxablePaise) + (gstClaimable ? 0 : lineTaxAll) + poolShares[i];
    if (l.costPaise !== null && l.costPaise < 0) problems.push({ code: "NEGATIVE_COST", line: l.no, message: `Item ${l.no}: cost below zero after discount` });
    if (l.costPaise !== null && l.baseQty > 0) l.unitCostPaise = Math.round(l.costPaise / l.baseQty);
    if (l.status === "SKIP") expense += value(l.costPaise);
    else inventory += value(l.costPaise);
  });
  const inputGst = gstClaimable ? tax : 0;

  // ---- the bill itself ----
  if (!bill.supplierId && !String(bill.supplier?.name || "").trim()) problems.push({ code: "SUPPLIER_MISSING", message: "Supplier name not readable" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(bill.billDate || ""))) problems.push({ code: "DATE_MISSING", message: "Bill date not readable" });
  if (!bill.billNo) warnings.push({ message: "Bill number not readable: duplicate check is by date and total only" });
  const paid = value(bill.paidPaise);
  if (paid < 0 || paid > payable) problems.push({ code: "PAID_INVALID", message: "Amount paid is more than the bill total" });
  for (const d of bill.duplicateOf || []) {
    if (d.reason === "BILL_NO") problems.push({ code: "DUPLICATE", message: `Already entered: ${d.purchaseNo || "another bill"} has the same supplier and bill number` });
    else if (!bill.allowDuplicate) problems.push({ code: "POSSIBLE_DUPLICATE", message: `Looks like ${d.purchaseNo || "another bill"} (${d.reason === "FILE" ? "same photo" : "same date and total"})` });
  }

  if (inventory + expense + inputGst !== payable && !problems.some((p) => ["TOTAL_MISMATCH", "VALUE_MISSING"].includes(p.code))) {
    problems.push({ code: "INTERNAL_TOTAL", message: "Totals don't balance" });
  }

  return {
    lines,
    totals: { taxable, tax, charges, discount, roundOff, autoRoundOff, computed, printed, payable, paid, due: payable - paid, inventory, expense, inputGst },
    problems,
    warnings,
    ok: problems.length === 0,
    gstClaimable,
  };
}

/**
 * Weighted-average cost per base unit after buying addQty at addCost (total
 * paise). Stock below zero (sold before it was entered) counts as zero.
 */
function weightedAverage({ stockBefore, avgBefore, addQty, addCost }) {
  const held = Math.max(0, Number(stockBefore) || 0);
  if (!(addQty > 0)) return avgBefore ?? null;
  if (avgBefore == null || held === 0) return Math.round(addCost / addQty);
  return Math.round((held * avgBefore + addCost) / (held + addQty));
}

// Take a reversed purchase back out of the average
function removeFromAverage({ stockNow, avgNow, removeQty, removeCost }) {
  const left = (Number(stockNow) || 0) - removeQty;
  if (avgNow == null || left <= 0) return avgNow ?? null;
  const value = stockNow * avgNow - removeCost;
  return value > 0 ? Math.round(value / left) : avgNow;
}

module.exports = {
  ROUND_OFF_LIMIT,
  nameKey,
  billNoKey,
  gstinOk,
  toPaise,
  normalizeUnit,
  resolveUnit,
  lineMath,
  allocate,
  evaluate,
  weightedAverage,
  removeFromAverage,
  LINE_MESSAGES,
};
