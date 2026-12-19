// Phase 1 end to end on a MongoDB replica set (so transactions really roll
// back): customer-wise prices, units, cost snapshot, stock movements, cost
// hidden from staff, shops kept apart, and the migration up/down.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { startApp, stopApp, registerUser } = require("./helpers");

let replSet;
let app;
let platform;
let models;

before(async () => {
  const localMongod = "C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe";
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 }, ...(fs.existsSync(localMongod) && { binary: { systemBinary: localMongod } }) });
  process.env.TEST_MONGODB_URL = replSet.getUri().replace(/\/(\?|$)/, "/{db}$1");
  app = await startApp("converzi_test_pricing");
  models = {
    Product: require("../src/models/Product.model"),
    Order: require("../src/models/Order.model"),
    User: require("../src/models/User.model"),
    CustomerPrice: require("../src/pricing/customerPrice.model"),
    ...require("../src/inventory/stockMovement.model"),
    ...require("../src/emi/models/sales"),
  };
  const root = await registerUser(app, { name: "Platform Owner", email: `root-pricing-${Date.now()}@example.com` });
  await models.User.updateOne({ _id: root.user.id }, { role: "admin" });
  platform = emi(root.token);
});

after(async () => {
  await stopApp();
  await replSet?.stop();
  delete process.env.TEST_MONGODB_URL;
});

const L = (rupees) => Math.round(rupees * 100);

const client = (token, prefix) => ({
  get: (url) => request(app).get(`${prefix}${url}`).set("Authorization", `Bearer ${token}`),
  post: (url, body, key) => {
    const req = request(app).post(`${prefix}${url}`).set("Authorization", `Bearer ${token}`);
    if (key) req.set("Idempotency-Key", key);
    return req.send(body);
  },
  put: (url, body) => request(app).put(`${prefix}${url}`).set("Authorization", `Bearer ${token}`).send(body),
  patch: (url, body) => request(app).patch(`${prefix}${url}`).set("Authorization", `Bearer ${token}`).send(body),
  del: (url) => request(app).delete(`${prefix}${url}`).set("Authorization", `Bearer ${token}`),
});
const emi = (token) => client(token, "/api/emi");
const api = (token) => client(token, "/api");

const ok = (res, status = 200) => {
  assert.equal(res.status, status, JSON.stringify(res.body));
  return res.body.data;
};

// A kirana shop: sugar sold loose by the kg, oil by the piece or carton of 12
async function setupShop(name) {
  const { token, user } = await registerUser(app, { businessName: name });
  const tenantId = user.id || user._id;
  const owner = emi(token);
  // The first visit asks the Super Admin to switch billing on for the shop
  assert.equal((await owner.get("/me")).status, 200);
  ok(await platform.patch(`/super/tenants/${tenantId}`, { status: "ACTIVE" }));
  const crm = api(token);
  const store = ok(await owner.get("/me")).stores[0];

  const sugar = ok(await crm.post("/products", { name: "Sugar", price: 45, stock: 10.5, baseUnit: "kg", wholesalePrice: "42", costPrice: "40", gstRatePct: 5 }), 201);
  const oil = ok(await crm.post("/products", { name: "Mustard Oil 1L", price: 150, stock: 24, units: JSON.stringify([{ name: "carton", factor: 12 }]), costPrice: "130", gstRatePct: 5 }), 201);
  const ramesh = ok(await owner.post("/customers", { name: "Ramesh", phone: `98${String(Date.now()).slice(-8)}` }), 201);
  const gupta = ok(await owner.post("/customers", { name: "Gupta Traders", phone: `97${String(Date.now() + 1).slice(-8)}`, priceType: "wholesale" }), 201);
  return { token, tenantId, owner, crm, store, sugar, oil, ramesh, gupta };
}

const movementSum = async (tenantId, productId) => {
  const rows = await models.StockMovement.find({ tenantId, productId }).lean();
  return Math.round(rows.reduce((s, m) => s + m.baseQty, 0) * 1000) / 1000;
};

test("products: decimal opening stock, units and cost in paise; every stock change is a movement", async () => {
  const s = await setupShop("Sharma Kirana");
  assert.equal(s.sugar.stock, 10.5);
  assert.equal(s.sugar.baseUnit, "kg");
  assert.equal(s.sugar.avgCostPaise, 4000);
  assert.equal(s.sugar.wholesalePricePaise, 4200);
  assert.deepEqual(s.oil.units, [{ name: "carton", factor: 12 }]);

  const opening = await models.StockMovement.findOne({ tenantId: s.tenantId, productId: s.sugar._id });
  assert.deepEqual([opening.type, opening.baseQty, opening.balanceAfter, opening.unitCostPaise], ["OPENING", 10.5, 10.5, 4000]);

  // A typed correction is an ADJUSTMENT of the difference
  ok(await s.crm.put(`/products/${s.sugar._id}`, { stock: 11.25 }));
  const adj = await models.StockMovement.findOne({ tenantId: s.tenantId, productId: s.sugar._id, type: "ADJUSTMENT" });
  assert.equal(adj.baseQty, 0.75);
  assert.equal(await movementSum(s.tenantId, s.sugar._id), 11.25);

  // Pieces can't be fractional; the unit can't change while stock is counted in it
  assert.equal((await s.crm.put(`/products/${s.oil._id}`, { stock: 2.5 })).status, 400);
  assert.equal((await s.crm.put(`/products/${s.sugar._id}`, { baseUnit: "g" })).status, 400);
});

test("quote: price chosen per customer, last price, cost only for those allowed", async () => {
  const s = await setupShop("Gupta Store");
  const q = (customerId, items) => s.owner.post(`/stores/${s.store._id}/pricing/quote`, { customerId, items });

  const retail = ok(await q(s.ramesh._id, [{ productId: s.sugar._id }, { productId: s.oil._id, unit: "carton" }]));
  assert.deepEqual(retail.lines.map((l) => [l.source, l.listPrice, l.unitCostPaise]), [
    ["DEFAULT", 4500, 4000],
    ["DEFAULT", 180000, 156000],
  ]);
  const wholesale = ok(await q(s.gupta._id, [{ productId: s.sugar._id, price: 3900 }]));
  assert.equal(wholesale.priceType, "wholesale");
  assert.deepEqual([wholesale.lines[0].source, wholesale.lines[0].listPrice, wholesale.lines[0].belowCost], ["WHOLESALE", 4200, true]);

  // A saved price wins over the price type
  ok(await s.owner.put(`/customers/${s.gupta._id}/prices`, { productId: s.sugar._id, price: 4100 }));
  assert.equal(ok(await q(s.gupta._id, [{ productId: s.sugar._id }])).lines[0].source, "CUSTOMER");
  const saved = ok(await s.owner.get(`/customers/${s.gupta._id}/prices`));
  assert.deepEqual(saved.map((p) => [p.productName, p.unit, p.pricePaise]), [["Sugar", "kg", 4100]]);
  ok(await s.owner.del(`/customers/${s.gupta._id}/prices/${saved[0]._id}`));
  assert.equal(ok(await q(s.gupta._id, [{ productId: s.sugar._id }])).lines[0].source, "WHOLESALE");

  // A cashier bills at the chosen price but never sees cost
  const email = `cashier-${Date.now()}@crm.local`;
  ok(await s.owner.post("/users", { name: "Cashier", email, password: "Password@123", roles: [{ role: "CASHIER", storeId: s.store._id }] }), 201);
  const login = await request(app).post("/api/auth/login").send({ email, password: "Password@123" });
  const cashier = emi(login.body.data.token);
  const seen = ok(await cashier.post(`/stores/${s.store._id}/pricing/quote`, { customerId: s.ramesh._id, items: [{ productId: s.sugar._id }] }));
  assert.equal(seen.lines[0].listPrice, 4500);
  assert.equal("unitCostPaise" in seen.lines[0], false);
  assert.equal("belowCost" in seen.lines[0], false);
  const stock = ok(await cashier.get(`/stores/${s.store._id}/stock`));
  assert.equal(stock.some((p) => "costPaise" in p), false);
  assert.equal(ok(await cashier.get(`/stores/${s.store._id}/sale-rules`)).canSeeCost, false);
  // ...and can't change prices or save them
  assert.equal((await cashier.put(`/customers/${s.ramesh._id}/prices`, { productId: s.sugar._id, price: 4000 })).status, 403);
});

test("sale: units, decimal kg, price override remembered, cost snapshot, movements, cancel puts it all back", async () => {
  const s = await setupShop("Verma General Store");
  const body = {
    customerId: s.ramesh._id,
    items: [
      { productId: s.sugar._id, qty: 2.5 },
      { productId: s.oil._id, qty: 1, unit: "carton", price: L(1750), rememberPrice: true },
    ],
    payments: [{ method: "UPI", amount: L(112.5 + 1750) }],
  };
  const sale = ok(await s.owner.post(`/stores/${s.store._id}/checkout`, body, "sale-1"), 201);
  // The same key again is the same sale: no second set of stock movements
  ok(await s.owner.post(`/stores/${s.store._id}/checkout`, body, "sale-1"));

  const invoice = await models.Invoice.findOne({ tenantId: s.tenantId, _id: sale.invoiceId }).lean();
  const [sugarLine, oilLine] = invoice.lines;
  assert.deepEqual([sugarLine.qty, sugarLine.unit, sugarLine.baseQty, sugarLine.gross, sugarLine.unitCostPaise, sugarLine.costTotal, sugarLine.priceSource], [2.5, "kg", 2.5, 11250, 4000, 10000, "DEFAULT"]);
  assert.deepEqual([oilLine.unit, oilLine.unitFactor, oilLine.baseQty, oilLine.listPrice, oilLine.unitPrice, oilLine.unitCostPaise], ["carton", 12, 12, 180000, 175000, 156000]);

  // Stock: 10.5 − 2.5 kg, 24 − 12 pc; movements add up to stock
  assert.equal((await models.Product.findById(s.sugar._id)).stock, 8);
  assert.equal((await models.Product.findById(s.oil._id)).stock, 12);
  const moves = await models.StockMovement.find({ tenantId: s.tenantId, type: "SALE" }).lean();
  assert.equal(moves.length, 2);
  assert.ok(moves.every((m) => String(m.sourceId) === String(sale.invoiceId) && m.sourceType === "Invoice"));
  assert.equal(moves.find((m) => String(m.productId) === String(s.oil._id)).unitCostPaise, 13000, "cost per base unit");
  for (const p of [s.sugar, s.oil]) assert.equal(await movementSum(s.tenantId, p._id), (await models.Product.findById(p._id)).stock);

  // The rate was remembered for Ramesh, per carton; next time it is his price and his last price
  const remembered = await models.CustomerPrice.findOne({ tenantId: s.tenantId, customerId: s.ramesh._id, productId: s.oil._id });
  assert.deepEqual([remembered.unit, remembered.pricePaise, remembered.source], ["carton", 175000, "bill"]);
  const next = ok(await s.owner.post(`/stores/${s.store._id}/pricing/quote`, { customerId: s.ramesh._id, items: [{ productId: s.oil._id, unit: "carton" }] }));
  assert.equal(next.lines[0].source, "CUSTOMER");
  assert.equal(next.lines[0].lastPrice.pricePaise, 175000);

  // Prices and cost change later: the old bill and its profit don't
  ok(await s.crm.put(`/products/${s.sugar._id}`, { price: 50, costPrice: "48" }));
  const again = await models.Invoice.findOne({ tenantId: s.tenantId, _id: sale.invoiceId }).lean();
  assert.deepEqual([again.lines[0].unitPrice, again.lines[0].costTotal], [4500, 10000]);
  const order = await models.Order.findById(sale.orderId).lean();
  assert.deepEqual(order.items.map((i) => [i.unit, i.costPaise]), [
    ["kg", 10000],
    ["carton", 156000],
  ]);

  // Cost is on the owner's invoice view, never on the list or a staff view
  assert.equal(ok(await s.owner.get(`/invoices/${sale.invoiceId}`)).invoice.lines[0].costTotal, 10000);
  assert.equal("costTotal" in ok(await s.owner.get("/invoices"))[0].lines[0], false);

  // COGS is in the books, and the books balance
  let tb = ok(await s.owner.get("/reports/trial-balance"));
  assert.ok(tb.balanced);
  assert.equal(tb.rows.find((r) => r.account === "5000").balance, 10000 + 156000);

  // Cancel: stock back through SALE_CANCEL movements, COGS reversed
  const cancel = ok(await s.owner.post(`/invoices/${sale.invoiceId}/cancel-request`, { reason: "galat bill" }), 201);
  assert.equal(cancel.status, "APPROVED");
  assert.equal((await models.Product.findById(s.sugar._id)).stock, 10.5);
  assert.equal((await models.Product.findById(s.oil._id)).stock, 24);
  assert.equal(await models.StockMovement.countDocuments({ tenantId: s.tenantId, type: "SALE_CANCEL" }), 2);
  tb = ok(await s.owner.get("/reports/trial-balance"));
  assert.ok(tb.balanced);
  assert.equal(tb.rows.find((r) => r.account === "5000").balance, 0);
});

test("sale: not enough stock in base units, fractions only for loose goods, unknown pack refused", async () => {
  const s = await setupShop("Patel Provision");
  const sell = (items, amount) => s.owner.post(`/stores/${s.store._id}/checkout`, { customerId: s.ramesh._id, items, payments: [{ method: "UPI", amount }] }, `k-${Math.random()}`);
  // 3 cartons = 36 pc > 24
  const tooMuch = await sell([{ productId: s.oil._id, qty: 3, unit: "carton" }], L(5400));
  assert.equal(tooMuch.status, 422);
  assert.match(tooMuch.body.message, /stock me sirf 24/);
  const half = await sell([{ productId: s.oil._id, qty: 0.5 }], L(75));
  assert.equal(half.status, 422);
  assert.match(half.body.errors.join(" "), /poori ginti/);
  const badUnit = await sell([{ productId: s.sugar._id, qty: 1, unit: "carton" }], L(45));
  assert.equal(badUnit.status, 422);
  assert.equal(await models.StockMovement.countDocuments({ tenantId: s.tenantId, type: "SALE" }), 0);
});

test("transactions: a failure after stock moved rolls back the stock and its movement", async () => {
  const s = await setupShop("Rollback Mart");
  const { withTxn, supportsTransactions } = require("../src/emi/utils/helpers");
  const stock = require("../src/inventory/stock.service");
  assert.equal(await supportsTransactions(), true, "this test needs the replica set");
  await assert.rejects(
    withTxn(async (session) => {
      await stock.move(s.tenantId, { productId: s.sugar._id, baseQty: -2, type: "SALE", sourceType: "Test" }, session);
      throw new Error("printer jammed");
    }),
    /printer jammed/
  );
  assert.equal((await models.Product.findById(s.sugar._id)).stock, 10.5);
  assert.equal(await models.StockMovement.countDocuments({ tenantId: s.tenantId, sourceType: "Test" }), 0);

  // Confirmed against a number the owner saw: refused if it moved meanwhile
  await assert.rejects(stock.setLevel(s.tenantId, { productId: s.sugar._id, to: 5, expectFrom: 9, sourceType: "Test" }), /beech me badal gaya/);
});

test("tenant isolation: one shop can't price, stock or read another shop's products and customers", async () => {
  const a = await setupShop("Shop A");
  const b = await setupShop("Shop B");
  const stock = require("../src/inventory/stock.service");
  const pricing = require("../src/pricing/pricing.service");

  // B quoting A's product, or saving a price on A's customer
  assert.equal((await b.owner.post(`/stores/${b.store._id}/pricing/quote`, { customerId: b.ramesh._id, items: [{ productId: a.sugar._id }] })).status, 404);
  assert.equal((await b.owner.put(`/customers/${a.ramesh._id}/prices`, { productId: b.sugar._id, price: 100 })).status, 404);
  assert.equal((await b.owner.put(`/customers/${b.ramesh._id}/prices`, { productId: a.sugar._id, price: 100 })).status, 404);
  assert.equal((await b.crm.get(`/customers/${a.ramesh._id}/prices`)).body.data?.length || 0, 0);
  // Selling A's product from B's store
  const cross = await b.owner.post(`/stores/${b.store._id}/checkout`, { customerId: b.ramesh._id, items: [{ productId: a.sugar._id, qty: 1 }], payments: [{ method: "UPI", amount: 4500 }] }, "x");
  assert.equal(cross.status, 422);
  // Services refuse too, whatever id they are handed
  await assert.rejects(stock.move(b.tenantId, { productId: a.sugar._id, baseQty: -1, type: "SALE", sourceType: "Test" }), /Product nahi mila/);
  await assert.rejects(pricing.remember(b.tenantId, { customerId: a.ramesh._id, productId: a.sugar._id, pricePaise: 100 }), /nahi mila/);
  assert.equal((await models.Product.findById(a.sugar._id)).stock, 10.5);
  // A shop's saved prices never show another shop's
  ok(await a.owner.put(`/customers/${a.ramesh._id}/prices`, { productId: a.sugar._id, price: 4400 }));
  assert.equal(ok(await b.owner.get(`/customers/${b.ramesh._id}/prices`)).length, 0);
  // Movement queries without a tenant are refused outright
  await assert.rejects(models.StockMovement.find({ productId: a.sugar._id }), /tenantId ke bina/);
});

test("migration 001: backfills units, paise costs, price type and opening movements; down removes only that", async () => {
  const mongoose = require("mongoose");
  const migrate = require("../scripts/migrate");
  const db = mongoose.connection.db;
  const owner = new mongoose.Types.ObjectId();
  // Data as it was before Phase 1 (written raw, the way old code left it)
  const [withCost, noCost] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
  await db.collection("products").insertMany([
    { _id: withCost, userId: owner, name: "Old Rice", price: 60, costPrice: 52.35, stock: 7 },
    { _id: noCost, userId: owner, name: "Old Soap", price: 30, stock: 0 },
  ]);
  const custId = new mongoose.Types.ObjectId();
  await db.collection("customers").insertOne({ _id: custId, userId: owner, name: "Old Customer", platform: "whatsapp" });

  await db.collection("migrations").deleteMany({});
  const applied = await migrate.up(db, { log: () => {} });
  assert.deepEqual(applied, ["001-pricing-units-stock", "002-purchase-bills", "003-udhaar-payments", "004-khata-reminders"]);
  const rice = await db.collection("products").findOne({ _id: withCost });
  assert.deepEqual([rice.baseUnit, rice.lastCostPaise, rice.avgCostPaise, rice.price, rice.costPrice, rice.stock], ["pc", 5235, 5235, 60, 52.35, 7]);
  assert.equal((await db.collection("products").findOne({ _id: noCost })).lastCostPaise, undefined);
  assert.equal((await db.collection("customers").findOne({ _id: custId })).priceType, "retail");
  const opening = await db.collection("stockmovements").findOne({ productId: withCost });
  assert.deepEqual([opening.type, opening.baseQty, String(opening.tenantId)], ["OPENING", 7, String(owner)]);
  assert.equal(await db.collection("stockmovements").countDocuments({ productId: noCost }), 0);
  // Running again does nothing
  assert.deepEqual(await migrate.up(db, { log: () => {} }), []);

  // down undoes the latest first
  assert.equal(await migrate.down(db, { log: () => {} }), "004-khata-reminders");
  assert.equal(await migrate.down(db, { log: () => {} }), "003-udhaar-payments");
  assert.equal(await migrate.down(db, { log: () => {} }), "002-purchase-bills");
  assert.equal(await migrate.down(db, { log: () => {} }), "001-pricing-units-stock");
  const back = await db.collection("products").findOne({ _id: withCost });
  assert.deepEqual([back.baseUnit, back.lastCostPaise, back.price, back.costPrice, back.stock], [undefined, undefined, 60, 52.35, 7]);
  assert.equal(await db.collection("stockmovements").countDocuments({ productId: withCost }), 0);
  assert.equal((await db.collection("customers").findOne({ _id: custId })).priceType, undefined);
  // Movements written by the app (not the migration) survive a rollback
  assert.ok((await db.collection("stockmovements").countDocuments({ sourceType: { $ne: "Migration" } })) > 0);
});
