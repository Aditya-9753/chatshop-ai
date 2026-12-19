// Phase 2 rules without a database: units on supplier bills, line values,
// where freight / discount / GST go, totals that must add up, average cost,
// and turning the AI's reading into a draft without inventing anything.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const D = require("../src/purchases/domain");
const { fromExtraction } = require("../src/purchases/purchase.service");
const { Extracted } = require("../src/purchases/extract");

const SHOP_GSTIN = "23AAAAA1111A1Z5";
const SUPPLIER_GSTIN = "23ABCDE1234F1Z5";
const salt = { name: "Tata Salt 1kg", baseUnit: "pc", units: [{ name: "carton", factor: 24 }] };
const sugar = { name: "Sugar", baseUnit: "kg", units: [{ name: "bori", factor: 50 }] };
const products = new Map([
  ["salt", salt],
  ["sugar", sugar],
]);

const bill = (over = {}) => ({
  supplier: { name: "Gupta Traders", gstin: SUPPLIER_GSTIN },
  billNo: "45",
  billDate: "2026-12-01",
  amountsIncludeTax: false,
  lines: [
    { no: 1, name: "TATA SALT", qty: 2, unit: "ctn", ratePaise: 48000, amountPaise: 96000, taxPct: 5, status: "MATCHED", productId: "salt" },
    { no: 2, name: "Sugar", qty: 50, unit: "kgs", ratePaise: 4200, amountPaise: 210000, taxPct: 5, status: "MATCHED", productId: "sugar" },
  ],
  chargesPaise: 20000,
  billDiscountPaise: 0,
  roundOffPaise: 0,
  extraTaxPaise: 0,
  totalPaise: 306000 + 15300 + 20000, // items ₹3,060 + 5% GST ₹153 + freight ₹200
  paidPaise: 100000,
  ...over,
});

test("units: bill words map to one spelling; packs and g→kg convert; unknown units are left for the owner", () => {
  assert.equal(D.normalizeUnit("Pcs."), "pc");
  assert.equal(D.normalizeUnit("CTN"), "carton");
  assert.equal(D.normalizeUnit("किलो"), "kg");
  assert.equal(D.normalizeUnit(""), null);
  assert.deepEqual(D.resolveUnit(salt, "ctn"), { unit: "carton", factor: 24, assumed: false });
  assert.deepEqual(D.resolveUnit(salt, null), { unit: "pc", factor: 1, assumed: true });
  assert.equal(D.resolveUnit(sugar, "gm").factor, 0.001);
  assert.equal(D.resolveUnit(sugar, "bora").factor, 50);
  assert.equal(D.resolveUnit(salt, "kg"), null);
});

test("allocate splits paise exactly, including a negative (discount) pool", () => {
  assert.deepEqual(D.allocate(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(D.allocate(-7, [1, 1, 1]), [-3, -2, -2]);
  for (const [total, w] of [[20040, [96000, 210000, 5000]], [1, [3, 0, 7]], [-999, [1, 2, 3, 4]]]) {
    assert.equal(D.allocate(total, w).reduce((a, b) => a + b, 0), total);
  }
});

test("GST bill to a registered shop: GST is input credit, freight goes into item cost, books balance", () => {
  const e = D.evaluate(bill(), { products, tenantGstin: SHOP_GSTIN });
  assert.equal(e.ok, true, JSON.stringify(e.problems));
  assert.equal(e.gstClaimable, true);
  assert.equal(e.totals.tax, 15300);
  assert.equal(e.totals.inputGst, 15300);
  assert.equal(e.totals.inventory, 306000 + 20000);
  assert.equal(e.totals.inventory + e.totals.inputGst, e.totals.payable);
  assert.equal(e.totals.due, e.totals.payable - 100000);
  const [l1, l2] = e.lines;
  // 2 cartons = 48 pc; freight shared by value
  assert.deepEqual([l1.productUnit, l1.factor, l1.baseQty], ["carton", 24, 48]);
  assert.equal(l1.costPaise + l2.costPaise, 326000);
  assert.equal(l1.costPaise, 96000 + Math.round((20000 * 96000) / 306000));
  assert.equal(l1.unitCostPaise, Math.round(l1.costPaise / 48));
  assert.equal(l2.baseQty, 50);
});

test("no shop GSTIN (or no supplier GSTIN): GST is part of the cost", () => {
  for (const ctx of [{ tenantGstin: null }, { tenantGstin: SHOP_GSTIN, gstin: null }]) {
    const b = bill(ctx.gstin === null ? { supplier: { name: "Gupta Traders" } } : {});
    const e = D.evaluate(b, { products, tenantGstin: ctx.tenantGstin });
    assert.equal(e.gstClaimable, false);
    assert.equal(e.totals.inputGst, 0);
    assert.equal(e.totals.inventory, e.totals.payable);
  }
});

test("totals: up to ₹1 difference is round-off; more blocks confirming; a missing total is a warning", () => {
  const close = D.evaluate(bill({ totalPaise: 341300 + 40 }), { products, tenantGstin: SHOP_GSTIN });
  assert.equal(close.ok, true);
  assert.equal(close.totals.autoRoundOff, 40);
  assert.equal(close.totals.inventory + close.totals.inputGst, 341340);

  const off = D.evaluate(bill({ totalPaise: 351300 }), { products, tenantGstin: SHOP_GSTIN });
  assert.equal(off.ok, false);
  assert.ok(off.problems.some((p) => p.code === "TOTAL_MISMATCH"));

  const none = D.evaluate(bill({ totalPaise: null }), { products, tenantGstin: SHOP_GSTIN });
  assert.equal(none.ok, true);
  assert.equal(none.totals.payable, 341300);
  assert.ok(none.warnings.some((w) => /total not readable/.test(w.message)));
});

test("lines that don't add up, unreadable or unmatched lines block confirming; nothing is filled in", () => {
  const b = bill();
  b.lines[0].amountPaise = 99000; // 2 × 480 = 960, not 990
  b.lines[1].qty = null;
  b.lines.push({ no: 3, name: "Ghee 1L", qty: 5, unit: null, ratePaise: null, amountPaise: null, status: "UNMATCHED" });
  const e = D.evaluate({ ...b, totalPaise: null }, { products, tenantGstin: SHOP_GSTIN });
  const codes = e.problems.map((p) => `${p.line}:${p.code}`);
  for (const c of ["1:AMOUNT_MISMATCH", "2:QTY_MISSING", "3:VALUE_MISSING", "3:NOT_MATCHED"]) assert.ok(codes.includes(c), codes.join(" "));
  assert.equal(e.ok, false);
  assert.equal(e.lines[2].costPaise, null);
});

test("pieces can't arrive in fractions; loose goods can; a unit that doesn't fit needs the owner", () => {
  const b = bill();
  b.lines[0].qty = 1.5;
  b.lines[0].unit = "pc";
  b.lines[0].amountPaise = Math.round(1.5 * 48000);
  b.lines[1].qty = 12.5;
  b.lines[1].amountPaise = Math.round(12.5 * 4200);
  const e = D.evaluate({ ...b, totalPaise: null }, { products, tenantGstin: SHOP_GSTIN });
  assert.ok(e.problems.some((p) => p.line === 1 && p.code === "QTY_FRACTION"));
  assert.ok(!e.problems.some((p) => p.line === 2));

  const odd = bill();
  odd.lines[0].unit = "kg";
  assert.ok(D.evaluate(odd, { products }).problems.some((p) => p.code === "UNIT_UNKNOWN"));
});

test("skipped lines (carry bags, transport) go to expenses, not stock", () => {
  const b = bill({ totalPaise: null, chargesPaise: 0 });
  b.lines.push({ no: 3, name: "Carry bag", qty: 1, ratePaise: 5000, amountPaise: 5000, status: "SKIP" });
  const e = D.evaluate(b, { products, tenantGstin: SHOP_GSTIN });
  assert.equal(e.ok, true);
  assert.equal(e.totals.expense, 5000);
  assert.equal(e.totals.inventory, 306000);
});

test("duplicates: same supplier + bill no. always blocks; same date + total blocks until allowed", () => {
  const dup = D.evaluate(bill({ duplicateOf: [{ purchaseNo: "PB-000003", reason: "BILL_NO" }], allowDuplicate: true }), { products, tenantGstin: SHOP_GSTIN });
  assert.ok(dup.problems.some((p) => p.code === "DUPLICATE"));
  const maybe = bill({ duplicateOf: [{ purchaseNo: "PB-000004", reason: "DATE_TOTAL" }] });
  assert.ok(D.evaluate(maybe, { products }).problems.some((p) => p.code === "POSSIBLE_DUPLICATE"));
  assert.equal(D.evaluate({ ...maybe, allowDuplicate: true }, { products }).problems.some((p) => p.code === "POSSIBLE_DUPLICATE"), false);
});

test("weighted average cost, and taking a reversed purchase back out", () => {
  assert.equal(D.weightedAverage({ stockBefore: 10, avgBefore: 1000, addQty: 10, addCost: 12000 }), 1100);
  assert.equal(D.weightedAverage({ stockBefore: 0, avgBefore: 1000, addQty: 5, addCost: 6000 }), 1200);
  assert.equal(D.weightedAverage({ stockBefore: -3, avgBefore: 1000, addQty: 5, addCost: 6000 }), 1200); // oversold counts as 0
  assert.equal(D.weightedAverage({ stockBefore: 10, avgBefore: null, addQty: 5, addCost: 6000 }), 1200);
  assert.equal(D.removeFromAverage({ stockNow: 20, avgNow: 1100, removeQty: 10, removeCost: 12000 }), 1000);
  assert.equal(D.removeFromAverage({ stockNow: 10, avgNow: 1100, removeQty: 10, removeCost: 12000 }), 1100);
});

test("reading the AI's output: nulls stay null, Indian dates, GST printed only as a total, bad dates flagged", () => {
  const data = Extracted.parse({
    isPurchaseBill: true,
    readable: true,
    supplier: { name: "Gupta Traders", phone: "98270 12345", gstin: "23ABCDE1234F1Z5", address: null },
    billNo: "45",
    billDate: "2026-12-01",
    items: [
      { name: "टाटा नमक", nameLatin: "Tata namak", qty: 2, unit: "Ctn", rate: 480, discount: null, taxPct: null, taxAmount: null, amount: 960, hsn: null, barcode: null, unclear: [] },
      { name: "Sugar", nameLatin: null, qty: null, unit: "kg", rate: 42, discount: null, taxPct: null, taxAmount: null, amount: null, hsn: null, barcode: null, unclear: ["qty", "amount"] },
    ],
    charges: [{ label: "Freight", amount: 200 }],
    billDiscount: null,
    roundOff: -0.4,
    taxTotal: 48,
    amountsIncludeTax: false,
    total: 1207.6,
    paid: null,
    unclear: [],
    notes: null,
  });
  const f = fromExtraction(data);
  assert.equal(f.lines[0].unit, "carton");
  assert.equal(f.lines[0].nameLatin, "Tata namak");
  assert.equal(f.lines[1].qty, null);
  assert.equal(f.lines[1].amountPaise, null);
  assert.deepEqual(f.lines[1].unclear, ["qty", "amount"]);
  assert.equal(f.extraTaxPaise, 4800);
  assert.equal(f.chargesPaise, 20000);
  assert.equal(f.roundOffPaise, -40);
  assert.equal(f.totalPaise, 120760);
  assert.equal(f.paidPaise, 0);

  const future = fromExtraction({ ...data, billDate: "2099-01-01" });
  assert.equal(future.billDate, null);
  assert.ok(future.unclear.includes("billDate"));

  // Model output missing required fields is refused, not patched
  assert.equal(Extracted.safeParse({ ...data, items: [{ name: "x" }] }).success, false);
});
