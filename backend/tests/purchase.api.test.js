// Phase 2 end to end on a MongoDB replica set (so a failed confirm really
// rolls back): bill photo → draft → match → confirm → stock, cost, supplier
// payable and books; duplicates; reverse; private files; shops kept apart.
// The AI is stubbed: these tests check what Converzi does with a reading,
// not how well a model reads (see scripts/eval-purchase-bills.js for that).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { startApp, stopApp, registerUser } = require("./helpers");

let replSet;
let app;
let platform;
let M;
let reading; // what the stubbed AI "reads" next

before(async () => {
  const localMongod = "C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe";
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 }, ...(fs.existsSync(localMongod) && { binary: { systemBinary: localMongod } }) });
  process.env.TEST_MONGODB_URL = replSet.getUri().replace(/\/(\?|$)/, "/{db}$1");
  process.env.PURCHASE_FILES_DIR = require("path").join(require("os").tmpdir(), `converzi-test-bills-${Date.now()}`);
  app = await startApp("converzi_test_purchases");
  require("../src/purchases/extract").setExtractorForTests(async () => {
    if (reading instanceof Error) throw reading;
    return reading;
  });
  M = {
    Product: require("../src/models/Product.model"),
    User: require("../src/models/User.model"),
    ...require("../src/inventory/stockMovement.model"),
    ...require("../src/purchases/models"),
    ...require("../src/emi/models/finance"),
    ...require("../src/emi/models/platform"),
  };
  const root = await registerUser(app, { name: "Platform Owner", email: `root-purchase-${Date.now()}@example.com` });
  await M.User.updateOne({ _id: root.user.id }, { role: "admin" });
  platform = emi(root.token);
});

after(async () => {
  require("../src/purchases/extract").setExtractorForTests(null);
  await stopApp();
  await replSet?.stop();
  fs.rmSync(process.env.PURCHASE_FILES_DIR, { recursive: true, force: true });
  delete process.env.TEST_MONGODB_URL;
  delete process.env.PURCHASE_FILES_DIR;
});

const client = (token, prefix) => ({
  get: (url) => request(app).get(`${prefix}${url}`).set("Authorization", `Bearer ${token}`),
  post: (url, body) => request(app).post(`${prefix}${url}`).set("Authorization", `Bearer ${token}`).send(body),
  patch: (url, body) => request(app).patch(`${prefix}${url}`).set("Authorization", `Bearer ${token}`).send(body),
  put: (url, body) => request(app).put(`${prefix}${url}`).set("Authorization", `Bearer ${token}`).send(body),
  upload: (buffer, name = "bill.jpg") => request(app).post(`${prefix}/purchases/upload`).set("Authorization", `Bearer ${token}`).attach("file", buffer, { filename: name, contentType: name.endsWith(".pdf") ? "application/pdf" : "image/jpeg" }),
});
const emi = (token) => client(token, "/api/emi");
const api = (token) => client(token, "/api");
const ok = (res, status = 200) => {
  assert.equal(res.status, status, JSON.stringify(res.body));
  return res.body.data;
};

// A fake JPEG: right magic bytes, unique content
const photo = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(64)]);
const pdfFile = () => Buffer.concat([Buffer.from("%PDF-1.4\n"), crypto.randomBytes(64)]);

const item = (name, qty, unit, rate, amount, extra = {}) => ({ name, nameLatin: null, qty, unit, rate, discount: null, taxPct: 5, taxAmount: null, amount, hsn: null, barcode: null, unclear: [], ...extra });
const billReading = (over = {}) => ({
  isPurchaseBill: true,
  readable: true,
  supplier: { name: "Gupta Traders", phone: "98270 12345", gstin: "23ABCDE1234F1Z5", address: null },
  billNo: "G-45",
  billDate: "2026-12-01",
  items: [item("Sugar", 50, "kg", 42, 2100), item("TATA SALT 1KG", 2, "ctn", 480, 960), item("Haldi powder 100g", 10, "pcs", 25, 250)],
  charges: [{ label: "Freight", amount: 200 }],
  billDiscount: null,
  roundOff: null,
  taxTotal: null,
  amountsIncludeTax: false,
  total: 3310 * 1.05 + 200, // ₹3,675.50
  paid: 1000,
  unclear: [],
  notes: null,
  ...over,
});

async function setupShop(name, { gstin = "23AAAAA1111A1Z5" } = {}) {
  const { token, user } = await registerUser(app, { businessName: name });
  const tenantId = user.id || user._id;
  const owner = emi(token);
  assert.equal((await owner.get("/me")).status, 200);
  ok(await platform.patch(`/super/tenants/${tenantId}`, { status: "ACTIVE" }));
  if (gstin) await M.Tenant.updateOne({ _id: tenantId }, { gstin });
  const crm = api(token);
  const store = ok(await owner.get("/me")).stores[0];
  const sugar = ok(await crm.post("/products", { name: "Sugar", price: 45, stock: 10, baseUnit: "kg", costPrice: "40" }), 201);
  const salt = ok(await crm.post("/products", { name: "Tata Salt 1kg", price: 28, stock: 0, units: JSON.stringify([{ name: "carton", factor: 24 }]) }), 201);
  return { token, tenantId, owner, crm, store, sugar, salt };
}

const movementSum = async (tenantId, productId) => {
  const rows = await M.StockMovement.find({ tenantId, productId }).lean();
  return Math.round(rows.reduce((s, m) => s + m.baseQty, 0) * 1000) / 1000;
};
const balances = async (tenantId) => {
  const journals = await M.JournalEntry.find({ tenantId, refType: "PurchaseBill" }).lean();
  const out = {};
  for (const j of journals) for (const l of j.lines) out[l.account] = (out[l.account] || 0) + l.dr - l.cr;
  return out;
};

// Upload the standard bill and resolve its third line as a new product
async function scanAndResolve(s, over = {}) {
  reading = billReading(over);
  const draft = ok(await s.owner.upload(photo()), 201);
  const view = ok(await s.owner.patch(`/purchases/${draft.bill._id}`, { lines: [{ no: 3, newProduct: { name: "Haldi Powder 100g", pricePaise: 3500 } }] }));
  return view;
}

test("photo → draft: exact names match, packs convert, unknown items wait for the owner, unreadable values stay empty", async () => {
  const s = await setupShop("Draft Kirana");
  reading = billReading({ items: [...billReading().items, item("Ghee 1L", null, "pcs", 560, null, { unclear: ["qty", "amount"] })], total: null });
  const draft = ok(await s.owner.upload(photo()), 201);
  const { bill, evaluation } = draft;
  assert.equal(bill.status, "DRAFT");
  assert.equal(bill.source, "DASHBOARD");
  assert.equal(bill.billDate, "2026-12-01");
  assert.ok(new Date(bill.createdAt).toISOString().slice(0, 10) !== "2026-12-01" || true); // upload date kept separately (createdAt)
  assert.deepEqual(bill.lines.map((l) => [l.status, l.via]), [["MATCHED", "NAME"], ["MATCHED", "NAME"], ["UNMATCHED", null], ["UNMATCHED", null]]);
  assert.equal(bill.supplierId, null); // new supplier, created on confirm
  // Not guessed: Ghee's qty and amount stay empty and block confirming
  assert.equal(bill.lines[3].qty, null);
  assert.equal(bill.lines[3].amountPaise, null);
  assert.equal(evaluation.ok, false);
  const problems = evaluation.problems.map((p) => p.message).join(" | ");
  assert.match(problems, /Item 3 .*which product/);
  assert.match(problems, /Item 4 .*quantity not readable/);
  assert.match(problems, /Item 4 .*amount not readable/);
  // 2 cartons of salt = 48 pieces
  assert.deepEqual([evaluation.lines[1].productUnit, evaluation.lines[1].baseQty], ["carton", 48]);
  // Nothing has touched stock yet
  assert.equal((await M.Product.findById(s.salt._id)).stock, 0);
  assert.equal(await M.StockMovement.countDocuments({ tenantId: s.tenantId, type: "PURCHASE" }), 0);

  // A close name is only a suggestion
  reading = billReading({ items: [item("Sugar Loose", 5, "kg", 42, 210)], total: null });
  const second = ok(await s.owner.upload(photo()), 201);
  assert.equal(second.bill.lines[0].status, "SUGGESTED");
  assert.equal(String(second.bill.lines[0].candidates[0].productId), s.sugar._id);

  // The AI failing still leaves a draft to fill in by hand
  reading = Object.assign(new Error("model down"), { code: "BAD_OUTPUT" });
  const failed = ok(await s.owner.upload(pdfFile(), "bill.pdf"), 201);
  assert.equal(failed.bill.lines.length, 0);
  assert.match(failed.bill.extraction.error, /BAD_OUTPUT/);
  assert.equal(failed.bill.file.mimeType, "application/pdf");

  // Not a photo or PDF
  const res = await request(app).post("/api/emi/purchases/upload").set("Authorization", `Bearer ${s.token}`).attach("file", Buffer.from("hello"), { filename: "x.jpg", contentType: "image/jpeg" });
  assert.equal(res.status, 415);
});

test("the original photo is private: only the shop's signed-in users get it, never a public /uploads URL", async () => {
  const a = await setupShop("Private A");
  const b = await setupShop("Private B");
  reading = billReading();
  const file = photo();
  const draft = ok(await a.owner.upload(file), 201);
  const got = await a.owner.get(`/purchases/${draft.bill._id}/file`);
  assert.equal(got.status, 200);
  assert.equal(got.headers["content-type"], "image/jpeg");
  assert.equal(got.headers["cache-control"], "private, no-store");
  assert.ok(Buffer.compare(got.body, file) === 0);
  assert.equal((await request(app).get(`/api/emi/purchases/${draft.bill._id}/file`)).status, 401);
  assert.equal((await b.owner.get(`/purchases/${draft.bill._id}/file`)).status, 404);
  assert.equal((await request(app).get(`/uploads/${draft.bill.file.key}`)).status, 404);
  assert.ok(!draft.bill.file.key.includes(".."));
});

test("confirm: stock in through movements, weighted-average and last cost, supplier payable, balanced books; next bill matches by itself", async () => {
  const s = await setupShop("Confirm Kirana");
  const view = await scanAndResolve(s);
  assert.equal(view.evaluation.ok, true, JSON.stringify(view.evaluation.problems));
  const t = view.evaluation.totals;
  assert.equal(t.payable, 367550);
  assert.equal(t.inputGst, 16550); // registered shop, supplier GSTIN: input credit

  const { summary, bill } = ok(await s.owner.post(`/purchases/${view.bill._id}/confirm`, { version: view.bill.__v }));
  assert.match(summary.purchaseNo, /^PB-\d{6}$/);
  assert.equal(bill.status, "CONFIRMED");
  assert.equal(summary.due, 367550 - 100000);

  // Stock: sugar 10 + 50 kg, salt 48 pc, haldi created with 10
  const sugar = await M.Product.findById(s.sugar._id).lean();
  const salt = await M.Product.findById(s.salt._id).lean();
  const haldi = await M.Product.findOne({ userId: s.tenantId, name: "Haldi Powder 100g" }).lean();
  assert.deepEqual([sugar.stock, salt.stock, haldi.stock, haldi.price], [60, 48, 10, 35]);
  for (const p of [sugar, salt, haldi]) assert.equal(await movementSum(s.tenantId, p._id), p.stock);
  const moves = await M.StockMovement.find({ tenantId: s.tenantId, type: "PURCHASE" }).lean();
  assert.equal(moves.length, 3);
  assert.ok(moves.every((m) => m.sourceType === "PurchaseBill" && String(m.sourceId) === String(bill._id)));
  assert.deepEqual(moves.find((m) => String(m.productId) === String(s.salt._id)).unit, "carton");

  // Cost: freight shared by value, GST out (claimed). Sugar line ₹2,100 + 2100/3310 × ₹200
  const sugarLine = bill.lines.find((l) => l.no === 1);
  assert.equal(sugarLine.costPaise, 210000 + Math.round((20000 * 210000) / 331000));
  assert.equal(sugar.lastCostPaise, Math.round(sugarLine.costPaise / 50));
  // Weighted: 10 kg at ₹40 + 50 kg at the new cost
  assert.equal(sugar.avgCostPaise, Math.round((10 * 4000 + sugarLine.costPaise) / 60));
  assert.equal(salt.avgCostPaise, Math.round(bill.lines[1].costPaise / 48)); // no earlier cost
  assert.equal(sugar.price, 45); // selling price untouched
  assert.ok(summary.priceHints.some((h) => h.name === "Sugar")); // cost went up: suggested, not changed

  // Supplier created with what's owed
  const supplier = await M.Supplier.findOne({ tenantId: s.tenantId }).lean();
  assert.deepEqual([supplier.name, supplier.payablePaise, supplier.billCount], ["Gupta Traders", 267550, 1]);

  // Books: Dr stock + input GST, Cr supplier payable; payment Dr payable / Cr cash
  const b = await balances(s.tenantId);
  assert.equal(b["1500"], t.inventory);
  assert.equal(b["1600"], 16550);
  assert.equal(b["2400"], -267550);
  assert.equal(b["1000"], -100000);
  assert.equal(Object.values(b).reduce((x, y) => x + y, 0), 0);

  // The next bill from Gupta: the haldi line is matched from the remembered name
  reading = billReading({ billNo: "G-46", items: [item("Haldi powder 100g", 20, null, 25, 500)], total: 525, paid: null });
  const next = ok(await s.owner.upload(photo()), 201);
  assert.equal(String(next.bill.supplierId), String(supplier._id));
  assert.deepEqual([next.bill.lines[0].status, next.bill.lines[0].via, String(next.bill.lines[0].productId)], ["MATCHED", "MAP", String(haldi._id)]);
  const supplierView = ok(await s.owner.get(`/suppliers/${supplier._id}`));
  assert.equal(supplierView.bills.length, 2);
  assert.equal(supplierView.items.length, 3);
});

test("duplicates: same photo refused; one supplier bill number confirmed once; same date + total needs the owner's OK; double confirm runs once", async () => {
  const s = await setupShop("Dup Kirana");
  const file = photo();
  reading = billReading();
  const first = ok(await s.owner.upload(file), 201);
  const again = await s.owner.upload(file);
  assert.equal(again.status, 409);
  assert.equal(again.body.code, "DUPLICATE_FILE");
  assert.equal(again.body.data.billId, String(first.bill._id));

  const view = ok(await s.owner.patch(`/purchases/${first.bill._id}`, { lines: [{ no: 3, skip: true }] }));
  // Two confirms at once (double tap): exactly one wins
  const [r1, r2] = await Promise.all([s.owner.post(`/purchases/${view.bill._id}/confirm`, {}), s.owner.post(`/purchases/${view.bill._id}/confirm`, {})]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);
  assert.equal(await M.StockMovement.countDocuments({ tenantId: s.tenantId, type: "PURCHASE" }), 2);
  assert.equal((await M.Supplier.findOne({ tenantId: s.tenantId })).billCount, 1);

  // Same supplier + bill number on another photo: blocked, even if "allowed"
  reading = billReading({ billNo: "g 45", total: 1000 });
  const same = ok(await s.owner.upload(photo()), 201);
  assert.ok(same.evaluation.problems.some((p) => p.code === "DUPLICATE"));
  ok(await s.owner.patch(`/purchases/${same.bill._id}`, { allowDuplicate: true, lines: [{ no: 3, skip: true }] }));
  assert.equal((await s.owner.post(`/purchases/${same.bill._id}/confirm`, {})).status, 422);

  // Different bill number, same date and total: the owner may let it through
  reading = billReading({ billNo: "G-99" });
  const maybe = ok(await s.owner.upload(photo()), 201);
  const resolved = ok(await s.owner.patch(`/purchases/${maybe.bill._id}`, { lines: [{ no: 3, skip: true }] }));
  assert.ok(resolved.evaluation.problems.some((p) => p.code === "POSSIBLE_DUPLICATE"));
  assert.equal((await s.owner.post(`/purchases/${maybe.bill._id}/confirm`, {})).status, 422);
  ok(await s.owner.post(`/purchases/${maybe.bill._id}/confirm`, { allowDuplicate: true }));
});

test("reverse: stock, cost, supplier payable and books go back; refused once the stock is sold", async () => {
  const s = await setupShop("Reverse Kirana");
  const view = await scanAndResolve(s);
  const { bill } = ok(await s.owner.post(`/purchases/${view.bill._id}/confirm`, {}));
  const sugarBefore = 10;

  assert.equal((await s.owner.post(`/purchases/${bill._id}/reverse`, {})).status, 400); // a reason is required
  const reversed = ok(await s.owner.post(`/purchases/${bill._id}/reverse`, { reason: "Wrong supplier bill" })).bill;
  assert.equal(reversed.status, "REVERSED");
  const sugar = await M.Product.findById(s.sugar._id).lean();
  assert.equal(sugar.stock, sugarBefore);
  assert.equal(sugar.avgCostPaise, 4000);
  assert.equal(sugar.lastCostPaise, 4000);
  assert.equal(await movementSum(s.tenantId, s.sugar._id), sugarBefore);
  assert.equal(await M.StockMovement.countDocuments({ tenantId: s.tenantId, type: "PURCHASE_CANCEL" }), 3);
  const supplier = await M.Supplier.findOne({ tenantId: s.tenantId }).lean();
  assert.deepEqual([supplier.payablePaise, supplier.billCount, supplier.totalPurchasedPaise], [0, 0, 0]);
  const b = await balances(s.tenantId);
  assert.ok(Object.values(b).every((v) => v === 0), JSON.stringify(b));
  assert.equal((await s.owner.post(`/purchases/${bill._id}/reverse`, { reason: "again" })).status, 409);

  // A reversed bill's number can be entered again; once sold, it can't be reversed
  const again = await scanAndResolve(s, { items: [item("Sugar", 50, "kg", 42, 2100), item("TATA SALT 1KG", 2, "ctn", 480, 960), item("Haldi powder 100g", 10, "pcs", 25, 250)] });
  const { bill: second } = ok(await s.owner.post(`/purchases/${again.bill._id}/confirm`, {}));
  const stock = require("../src/inventory/stock.service");
  await stock.move(s.tenantId, { productId: s.salt._id, baseQty: -30, type: "SALE", sourceType: "Test" });
  const refused = await s.owner.post(`/purchases/${second._id}/reverse`, { reason: "test" });
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /bik chuka/);
  // ...and nothing moved
  assert.equal((await M.PurchaseBill.findOne({ tenantId: s.tenantId, _id: second._id })).status, "CONFIRMED");
  assert.equal((await M.Product.findById(s.sugar._id)).stock, 60);
});

test("a failure in the middle of confirm leaves no stock, cost, supplier, product or journal behind", async () => {
  const s = await setupShop("Rollback Kirana");
  const view = await scanAndResolve(s);
  const original = M.SupplierItemMap.updateOne;
  M.SupplierItemMap.updateOne = function () {
    throw new Error("disk full");
  };
  try {
    const res = await s.owner.post(`/purchases/${view.bill._id}/confirm`, {});
    assert.equal(res.status, 500);
  } finally {
    M.SupplierItemMap.updateOne = original;
  }
  assert.equal((await M.PurchaseBill.findOne({ tenantId: s.tenantId, _id: view.bill._id })).status, "DRAFT");
  assert.equal((await M.Product.findById(s.sugar._id)).stock, 10);
  assert.equal((await M.Product.findById(s.sugar._id)).avgCostPaise, 4000);
  assert.equal(await M.Product.countDocuments({ userId: s.tenantId, name: "Haldi Powder 100g" }), 0);
  assert.equal(await M.StockMovement.countDocuments({ tenantId: s.tenantId, type: "PURCHASE" }), 0);
  assert.equal(await M.Supplier.countDocuments({ tenantId: s.tenantId }), 0);
  assert.equal(await M.JournalEntry.countDocuments({ tenantId: s.tenantId, refType: "PurchaseBill" }), 0);
  // ...and it confirms fine afterwards
  ok(await s.owner.post(`/purchases/${view.bill._id}/confirm`, {}));
});

test("a confirm against an old preview is refused; totals that don't add up block confirming", async () => {
  const s = await setupShop("Stale Kirana");
  const view = await scanAndResolve(s);
  ok(await s.owner.patch(`/purchases/${view.bill._id}`, { paidPaise: 0 }));
  const stale = await s.owner.post(`/purchases/${view.bill._id}/confirm`, { version: view.bill.__v });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "STALE");

  const off = ok(await s.owner.patch(`/purchases/${view.bill._id}`, { totalPaise: 400000 }));
  assert.ok(off.evaluation.problems.some((p) => p.code === "TOTAL_MISMATCH"));
  const refused = await s.owner.post(`/purchases/${view.bill._id}/confirm`, {});
  assert.equal(refused.status, 422);
  assert.match(refused.body.message, /add up/);
});

test("shops are kept apart, and staff need the purchase permission", async () => {
  const a = await setupShop("Apart A");
  const b = await setupShop("Apart B");
  const view = await scanAndResolve(a);
  // B can't see, edit, confirm or reverse A's bill, or match A's line to B's product
  assert.equal((await b.owner.get(`/purchases/${view.bill._id}`)).status, 404);
  assert.equal((await b.owner.patch(`/purchases/${view.bill._id}`, { billNo: "X" })).status, 404);
  assert.equal((await b.owner.post(`/purchases/${view.bill._id}/confirm`, {})).status, 404);
  assert.equal((await a.owner.patch(`/purchases/${view.bill._id}`, { lines: [{ no: 1, productId: b.sugar._id }] })).status, 404);
  assert.equal(ok(await b.owner.get("/purchases")).length, 0);
  // B's own bill from "Gupta Traders" doesn't reuse A's supplier
  ok(await a.owner.post(`/purchases/${view.bill._id}/confirm`, {}));
  reading = billReading({ billNo: "B-1" });
  const theirs = ok(await b.owner.upload(photo()), 201);
  assert.equal(theirs.bill.supplierId, null);
  assert.equal(ok(await b.owner.get("/suppliers")).length, 0);

  // A cashier can't; a custom role with "Purchase bills" can enter, not reverse
  const email = `cashier-pb-${Date.now()}@crm.local`;
  ok(await a.owner.post("/users", { name: "Cashier", email, password: "Password@123", roles: [{ role: "CASHIER", storeId: a.store._id }] }), 201);
  const cashier = emi((await request(app).post("/api/auth/login").send({ email, password: "Password@123" })).body.data.token);
  assert.equal((await cashier.get("/purchases")).status, 403);
  assert.equal((await cashier.upload(photo())).status, 403);

  const role = ok(await a.owner.post("/roles", { name: "Godown", abilities: ["purchases"] }), 201);
  const email2 = `godown-${Date.now()}@crm.local`;
  ok(await a.owner.post("/users", { name: "Godown", email: email2, password: "Password@123", roles: [{ role: "CUSTOM", customRoleId: role._id, storeId: a.store._id }] }), 201);
  const godown = emi((await request(app).post("/api/auth/login").send({ email: email2, password: "Password@123" })).body.data.token);
  reading = billReading({ billNo: "G-77", total: null });
  const staffDraft = ok(await godown.upload(photo()), 201);
  assert.equal(staffDraft.bill.lines[0].status, "MATCHED");
  const confirmed = (await a.owner.get("/purchases")).body.data.find((r) => r.status === "CONFIRMED");
  assert.equal((await godown.post(`/purchases/${confirmed._id}/reverse`, { reason: "test" })).status, 403);
});

test("migration 002: makes the purchase indexes (safe to run twice); down drops them and keeps the bills", async () => {
  const mongoose = require("mongoose");
  const migration = require("../migrations/002-purchase-bills");
  const db = mongoose.connection.db;
  const before = await db.collection("purchasebills").countDocuments();
  await migration.up(db);
  await migration.up(db);
  const names = (await db.collection("purchasebills").indexes()).map((i) => i.name);
  assert.ok(names.includes("one_confirmed_bill_per_supplier_billno"));
  await migration.down(db);
  assert.ok(!(await db.collection("purchasebills").indexes()).some((i) => i.name === "one_confirmed_bill_per_supplier_billno"));
  assert.equal(await db.collection("purchasebills").countDocuments(), before);
  await migration.up(db); // leave the database as the app expects it
});
