// Customer-wise pricing, units and the cost snapshot: pure functions, no database.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { resolvePrice, priceKey, costPerBasePaise } = require("../src/pricing/pricing.service");
const { qtyProblem, unitOf, toBase, roundQty, allowsDecimal } = require("../src/inventory/units");
const { checkout } = require("../src/emi/domain/checkout");
const { DEFAULT_SETTINGS: DEFAULTS } = require("../src/emi/config/defaults");
const { trialBalance, balanceOf, ACC } = require("../src/emi/domain/ledger");

const sugar = { _id: "sugar", name: "Sugar", price: 45, wholesalePricePaise: 4200, avgCostPaise: 4000, baseUnit: "kg", units: [{ name: "bori", factor: 50 }] };
const oil = { _id: "oil", name: "Oil 1L", price: 150, wholesalePricePaise: null, lastCostPaise: 13000, baseUnit: "pc", units: [{ name: "carton", factor: 12 }] };
const retail = { priceType: "retail" };
const wholesale = { priceType: "wholesale" };

test("price order: customer's saved price > price type > default", () => {
  const saved = new Map([[priceKey("sugar", "kg"), 4400]]);
  assert.deepEqual(
    [resolvePrice({ product: sugar, customer: retail }), resolvePrice({ product: sugar, customer: wholesale }), resolvePrice({ product: sugar, customer: wholesale, customerPrices: saved })].map((r) => [r.source, r.listPrice]),
    [
      ["DEFAULT", 4500],
      ["WHOLESALE", 4200],
      ["CUSTOMER", 4400],
    ]
  );
  // A wholesale customer on a product without a wholesale price pays the default
  assert.deepEqual(resolvePrice({ product: oil, customer: wholesale }).source, "DEFAULT");
  // No customer at all (walk-in): default
  assert.equal(resolvePrice({ product: sugar }).listPrice, 4500);
});

test("packs: price and cost scale by the factor unless a pack price was saved", () => {
  const carton = resolvePrice({ product: oil, customer: retail, unit: "carton" });
  assert.deepEqual([carton.unit, carton.factor, carton.listPrice, carton.unitCostPaise], ["carton", 12, 180000, 156000]);
  const saved = new Map([[priceKey("oil", "carton"), 170000]]);
  const deal = resolvePrice({ product: oil, customer: retail, unit: "CARTON", customerPrices: saved });
  assert.deepEqual([deal.source, deal.listPrice], ["CUSTOMER", 170000]);
  // A price saved for single pieces does not apply to cartons
  const pieceDeal = new Map([[priceKey("oil", "pc"), 14000]]);
  assert.equal(resolvePrice({ product: oil, customer: retail, unit: "carton", customerPrices: pieceDeal }).source, "DEFAULT");
  assert.throws(() => unitOf(oil, "bori"), /unit "bori" nahi hai/);
  assert.equal(toBase(2, 12), 24);
});

test("cost per unit: average, else latest, else the old rupee costPrice, else unknown", () => {
  assert.equal(costPerBasePaise(sugar), 4000);
  assert.equal(costPerBasePaise(oil), 13000);
  assert.equal(costPerBasePaise({ costPrice: 12.5 }), 1250);
  assert.equal(costPerBasePaise({ price: 10 }), null);
  assert.equal(resolvePrice({ product: { _id: "x", name: "X", price: 10 } }).unitCostPaise, null);
});

test("quantities: decimals only for loose units, kept to 3 places", () => {
  assert.equal(allowsDecimal(sugar), true);
  assert.equal(allowsDecimal(oil), false);
  assert.equal(qtyProblem(2.5, { decimal: true }), null);
  assert.match(qtyProblem(2.5, { decimal: false }), /poori ginti/);
  assert.match(qtyProblem(0.0001, { decimal: true }), /3 decimal/);
  assert.match(qtyProblem(0, { decimal: true }), /0 se zyada/);
  assert.equal(roundQty(0.1 + 0.2), 0.3);
  assert.equal(toBase(0.25, 1), 0.25);
});

const sale = (items, extra = {}) =>
  checkout(
    {
      invoiceNo: "T-1",
      date: "2026-12-13",
      store: { stateCode: "23" },
      customer: { kycStatus: "NONE", stateCode: "23" },
      items,
      canDiscount: false,
      payments: [{ method: "UPI", amount: extra.amount }],
      ...extra,
    },
    DEFAULTS
  );

const sugarLine = (qty, extra = {}) => ({ productId: "sugar", name: "Sugar", hsn: "1701", gstRatePct: 5, listPrice: 4500, qty, unit: "kg", unitFactor: 1, allowDecimal: true, priceSource: "DEFAULT", unitCostPaise: 4000, ...extra });

test("checkout: 2.5 kg at ₹45 is ₹112.50, cost ₹100 snapshotted and booked as COGS", () => {
  const r = sale([sugarLine(2.5)], { amount: 11250 });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const line = r.invoice.lines[0];
  assert.deepEqual([line.gross, line.baseQty, line.unit, line.unitCostPaise, line.costTotal, line.priceSource], [11250, 2.5, "kg", 4000, 10000, "DEFAULT"]);
  const cogs = r.journals.find((j) => j.event === "COGS_POSTED");
  assert.deepEqual(cogs.lines, [
    { account: ACC.COGS, dr: 10000, cr: 0 },
    { account: ACC.INVENTORY, dr: 0, cr: 10000 },
  ]);
  const tb = trialBalance(r.journals);
  assert.equal(tb.balanced, true);
  // Gross profit = sales without GST − cost
  assert.equal(-balanceOf(tb, ACC.SALES) - balanceOf(tb, ACC.COGS), line.taxable - 10000);
});

test("checkout: a line whose cost is unknown books no COGS (never assumed 0)", () => {
  const r = sale([sugarLine(1, { unitCostPaise: null })], { amount: 4500 });
  assert.equal(r.ok, true);
  assert.equal(r.invoice.lines[0].costTotal, null);
  assert.equal(r.journals.some((j) => j.event === "COGS_POSTED"), false);
});

test("checkout: changing the price either way needs the owner or a Store Admin", () => {
  const below = sale([sugarLine(1, { price: 4300 })], { amount: 4300 });
  const above = sale([sugarLine(1, { price: 4700 })], { amount: 4700 });
  for (const r of [below, above]) {
    assert.equal(r.ok, false);
    assert.match(r.errors.join(" "), /owner ya Store Admin/);
  }
  const owner = sale([sugarLine(1, { price: 4700 })], { amount: 4700, canDiscount: true });
  assert.equal(owner.ok, true, JSON.stringify(owner.errors));
  assert.equal(owner.invoice.lines[0].discount, 0, "selling above the customer's price is no discount");
  const disc = sale([sugarLine(2, { price: 4300 })], { amount: 8600, canDiscount: true });
  assert.equal(disc.invoice.lines[0].discount, 400);
});

test("checkout: pieces can't be sold in fractions", () => {
  const r = sale([{ ...sugarLine(1.5), allowDecimal: false, unit: "pc" }], { amount: 6750 });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(" "), /poori ginti/);
});
