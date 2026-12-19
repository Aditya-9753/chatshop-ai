// Sale returns, paying suppliers, shop expenses (net profit): end to end on
// the API, with the books, stock, udhaar and Reports checked after each step
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const request = require("supertest");
const { startApp, stopApp, registerUser } = require("./helpers");

let app, M;
const key = () => crypto.randomUUID();

before(async () => {
  app = await startApp("converzi_test_money_features");
  M = {
    Product: require("../src/models/Product.model"),
    Order: require("../src/models/Order.model"),
    ...require("../src/emi/models/finance"),
    ...require("../src/emi/models/sales"),
    ...require("../src/purchases/models"),
    ...require("../src/inventory/stockMovement.model"),
  };
});
after(stopApp);

const as = (token, prefix = "/api/emi") => ({
  get: (url) => request(app).get(`${prefix}${url}`).set("Authorization", `Bearer ${token}`),
  post: (url, body, k) => {
    const r = request(app).post(`${prefix}${url}`).set("Authorization", `Bearer ${token}`);
    if (k) r.set("Idempotency-Key", k);
    return r.send(body);
  },
  put: (url, body) => request(app).put(`${prefix}${url}`).set("Authorization", `Bearer ${token}`).send(body),
  del: (url) => request(app).delete(`${prefix}${url}`).set("Authorization", `Bearer ${token}`),
});
const ok = (res, status = 200) => {
  assert.equal(res.status, status, JSON.stringify(res.body));
  return res.body.data;
};

async function setupShop(name) {
  const { token, user } = await registerUser(app, { businessName: name });
  const tenantId = user.id || user._id;
  const owner = as(token);
  const me = ok(await owner.get("/me"));
  // ₹1,180 incl. 18% GST (₹1,000 + ₹180), cost ₹600
  const product = await M.Product.create({ userId: tenantId, name: "Pressure Cooker", price: 1180, hsn: "7615", gstRatePct: 18, stock: 10, costPrice: 600, avgCostPaise: 60000 });
  const customer = ok(await owner.post("/customers", { name: "Mohan Lal", phone: `98${Math.floor(10000000 + Math.random() * 89999999)}` }), 201);
  return { token, tenantId, owner, crm: as(token, "/api"), store: me.stores[0], product, customer };
}

// Dr − Cr per account across the shop's journals
async function books(tenantId, filter = {}) {
  const out = {};
  for (const j of await M.JournalEntry.find({ tenantId, ...filter }).lean()) for (const l of j.lines) out[l.account] = (out[l.account] || 0) + l.dr - l.cr;
  for (const k of Object.keys(out)) if (out[k] === 0) delete out[k];
  return out;
}
const stockOf = async (id) => (await M.Product.findById(id)).stock;

test("sale return: part of a bill comes back — udhaar first, then refund; stock, books, order, GST and khata follow", async () => {
  const s = await setupShop("Return Bartan Store");
  // 3 cookers on udhaar, ₹500 paid by UPI now
  const sale = ok(
    await s.owner.post(`/stores/${s.store._id}/checkout`, { customerId: s.customer._id, items: [{ productId: String(s.product._id), qty: 3 }], payments: [{ method: "UPI", amount: 50000, txnRef: "U1" }], finance: { type: "CREDIT" } }, key()),
    201
  );
  const invoiceId = sale.invoiceId;
  let inv = await M.Invoice.findOne({ tenantId: s.tenantId, _id: invoiceId }).lean();
  assert.deepEqual([inv.grossTotal, inv.balanceDue, inv.status], [354000, 304000, "PARTIALLY_PAID"]);
  assert.equal(await stockOf(s.product._id), 7);

  // Preview, then 1 comes back: all of it off the udhaar
  const preview = ok(await s.owner.post(`/invoices/${invoiceId}/returns/preview`, { items: [{ index: 0, qty: 1 }] }));
  assert.deepEqual([preview.total, preview.dueReduced, preview.refund], [118000, 118000, 0]);
  const k1 = key();
  const first = ok(await s.owner.post(`/invoices/${invoiceId}/returns`, { items: [{ index: 0, qty: 1 }], reason: "Dent", expectedTotal: 118000 }, k1), 201);
  assert.equal(first.return.returnNo, `${inv.invoiceNo}-R1`);
  // The same request again (double tap) changes nothing
  assert.equal(ok(await s.owner.post(`/invoices/${invoiceId}/returns`, { items: [{ index: 0, qty: 1 }], expectedTotal: 118000 }, k1)).duplicate, true);
  inv = await M.Invoice.findOne({ tenantId: s.tenantId, _id: invoiceId }).lean();
  assert.deepEqual([inv.balanceDue, inv.returnedTotal, inv.lines[0].returnedQty, inv.status], [186000, 118000, 1, "PARTIALLY_PAID"]);
  assert.equal(await stockOf(s.product._id), 8);

  // Order (Reports, profit) and khata follow
  let order = await M.Order.findById(inv.orderId).lean();
  assert.deepEqual([order.total, order.items[0].quantity, order.items[0].netPaise, order.items[0].costPaise], [2360, 2, 200000, 120000]);
  const ledger = await require("../src/khata/khata.service").ledger(s.tenantId, s.customer._id);
  assert.equal(ledger.entries[ledger.entries.length - 1].balancePaise, 186000, "khata balance = what is still owed");

  // Too many / wrong amount / bad line are refused
  assert.equal((await s.owner.post(`/invoices/${invoiceId}/returns`, { items: [{ index: 0, qty: 3 }] }, key())).status, 422);
  assert.equal((await s.owner.post(`/invoices/${invoiceId}/returns`, { items: [{ index: 0, qty: 2 }], expectedTotal: 1 }, key())).status, 409);
  assert.equal((await s.owner.post(`/invoices/${invoiceId}/returns`, { items: [{ index: 5, qty: 1 }] }, key())).status, 422);

  // The other 2: ₹1,860 owed comes off, the ₹500 paid is refunded in cash
  const second = ok(await s.owner.post(`/invoices/${invoiceId}/returns`, { items: [{ index: 0, qty: 2 }], refundMethod: "CASH" }, key()), 201);
  assert.deepEqual([second.return.total, second.return.dueReduced, second.return.refund], [236000, 186000, 50000]);
  inv = await M.Invoice.findOne({ tenantId: s.tenantId, _id: invoiceId }).lean();
  assert.deepEqual([inv.balanceDue, inv.returnedTotal, inv.status], [0, 354000, "PAID"]);
  assert.equal(await stockOf(s.product._id), 10);
  order = await M.Order.findById(inv.orderId).lean();
  assert.deepEqual([order.total, order.items[0].quantity, order.items[0].netPaise, order.items[0].costPaise], [0, 0, 0, 0]);
  assert.equal((await s.owner.post(`/invoices/${invoiceId}/returns`, { items: [{ index: 0, qty: 1 }] }, key())).status, 422, "nothing left to return");

  // Books: everything nets out except the cash/UPI that moved (₹500 in by UPI, ₹500 out in cash)
  const b = await books(s.tenantId);
  assert.equal(b["4000"], undefined, "no sales left");
  assert.equal(b["2100"], undefined);
  assert.equal(b["2110"], undefined);
  assert.equal(b["1100"], undefined, "nothing receivable");
  assert.equal(b["5000"], undefined, "no cost of goods sold");
  assert.equal(b["1000"], -50000, "cash refunded");
  assert.equal(b["1200"], 50000, "UPI received");

  // GST report: nothing left to pay on this bill
  const month = inv.date.slice(0, 7);
  const gst = ok(await s.owner.get(`/reports/gst?month=${month}`));
  assert.equal(gst.totalOutput, 0);
  assert.equal(gst.rateWise.reduce((x, r) => x + r.taxable, 0), 0);

  // Reports → Business: no sales, no profit from this bill
  const biz = ok(await as(s.token, "/api").get("/analytics/business"));
  assert.equal(biz.sales.total, 0);
  assert.equal(biz.profit.salesWithoutGst, 0);
});

test("sale return then cancel: only what is still on the bill goes back to stock", async () => {
  const s = await setupShop("Return Cancel Store");
  const sale = ok(await s.owner.post(`/stores/${s.store._id}/checkout`, { customerId: s.customer._id, items: [{ productId: String(s.product._id), qty: 2 }], payments: [{ method: "CASH", amount: 236000 }], finance: { type: "NONE" } }, key()), 201);
  assert.equal(await stockOf(s.product._id), 8);
  const back = ok(await s.owner.post(`/invoices/${sale.invoiceId}/returns`, { items: [{ index: 0, qty: 1 }], refundMethod: "UPI" }, key()), 201);
  assert.deepEqual([back.return.dueReduced, back.return.refund, back.return.refundMethod], [0, 118000, "UPI"]);
  assert.equal(await stockOf(s.product._id), 9);
  const cancel = ok(await s.owner.post(`/invoices/${sale.invoiceId}/cancel-request`, { reason: "Wrong bill" }), 201);
  assert.equal(cancel.status, "APPROVED");
  assert.equal(await stockOf(s.product._id), 10, "not 11");
  assert.deepEqual(await books(s.tenantId), {}, "everything reversed");
  const customer = await require("../src/models/Customer.model").findById(s.customer._id).lean();
  assert.equal(customer.totalSpent, 0);
});

test("paying suppliers: payable goes down, never below zero, once per key; reverse puts it back; books follow", async () => {
  const s = await setupShop("Supplier Pay Store");
  const supplier = await M.Supplier.create({ tenantId: s.tenantId, name: "Gupta Traders", nameKey: "gupta traders", payablePaise: 250000 });
  const k = key();
  const paid = ok(await s.owner.post(`/suppliers/${supplier._id}/payments`, { amount: 100000, method: "UPI", note: "Dec" }, k), 201);
  assert.equal(paid.supplier.payablePaise, 150000);
  assert.match(paid.payment.paymentNo, /^SP-\d+/);
  assert.equal(ok(await s.owner.post(`/suppliers/${supplier._id}/payments`, { amount: 100000, method: "UPI" }, k)).duplicate, true);
  assert.equal((await M.Supplier.findOne({ tenantId: s.tenantId, _id: supplier._id })).payablePaise, 150000, "a repeat doesn't pay twice");
  assert.equal((await s.owner.post(`/suppliers/${supplier._id}/payments`, { amount: 150001 }, key())).status, 422, "more than owed");
  assert.equal((await s.owner.post(`/suppliers/${supplier._id}/payments`, { amount: 1000 })).status, 400, "Idempotency-Key needed");
  assert.equal((await s.owner.post(`/suppliers/${supplier._id}/payments`, { amount: 1000, expectedPayable: 1 }, key())).status, 409);
  assert.deepEqual(await books(s.tenantId), { 2400: 100000, 1010: -100000 });

  const view = ok(await s.owner.get(`/suppliers/${supplier._id}`));
  assert.equal(view.payments.length, 1);
  ok(await s.owner.post(`/suppliers/${supplier._id}/payments/${paid.payment._id}/reverse`, { reason: "Entered twice" }));
  assert.equal((await M.Supplier.findOne({ tenantId: s.tenantId, _id: supplier._id })).payablePaise, 250000);
  assert.deepEqual(await books(s.tenantId), {});
  assert.equal((await s.owner.post(`/suppliers/${supplier._id}/payments/${paid.payment._id}/reverse`, { reason: "again" })).status, 404);

  // Another shop can't pay this shop's supplier
  const other = await setupShop("Other Store");
  assert.equal((await other.owner.post(`/suppliers/${supplier._id}/payments`, { amount: 100 }, key())).status, 404);
});

test("expenses: recorded, listed by category, taken off gross profit for net profit; delete reverses the books", async () => {
  const s = await setupShop("Expense Store");
  // A paid sale: ₹1,000 sale value, ₹600 cost → ₹400 gross profit
  ok(await s.owner.post(`/stores/${s.store._id}/checkout`, { customerId: s.customer._id, items: [{ productId: String(s.product._id), qty: 1 }], payments: [{ method: "CASH", amount: 118000 }], finance: { type: "NONE" } }, key()), 201);

  const bijli = ok(await s.crm.post("/expenses", { amount: 15000, category: "ELECTRICITY", method: "CASH", note: "Dec bill" }, key()), 201);
  ok(await s.crm.post("/expenses", { amount: 5000, category: "TEA_SNACKS" }, key()), 201);
  assert.equal((await s.crm.post("/expenses", { amount: 0, category: "RENT" }, key())).status, 422);
  assert.equal((await s.crm.post("/expenses", { amount: 100, category: "NOPE" }, key())).status, 422);
  assert.equal((await s.crm.post("/expenses", { amount: 100, category: "RENT", date: "2999-01-01" }, key())).status, 422);
  assert.equal((await s.crm.post("/expenses", { amount: 100, category: "RENT" })).status, 400);

  const list = ok(await s.crm.get("/expenses"));
  assert.equal(list.totalPaise, 20000);
  assert.deepEqual(list.byCategory.map((c) => [c.category, c.totalPaise]), [["ELECTRICITY", 15000], ["TEA_SNACKS", 5000]]);

  const biz = ok(await s.crm.get("/analytics/business"));
  assert.equal(biz.profit.grossProfit, 400);
  assert.equal(biz.expenses.total, 200);
  assert.equal(biz.netProfit, 200);

  ok(await s.crm.del(`/expenses/${bijli._id}`));
  assert.equal(ok(await s.crm.get("/expenses")).totalPaise, 5000);
  assert.equal((await books(s.tenantId, { refType: "Expense" }))["5400"], 5000);
  assert.equal(ok(await s.crm.get("/analytics/business")).netProfit, 350);

  // Shops are kept apart
  const other = await setupShop("Other Expense Store");
  assert.equal(ok(await other.crm.get("/expenses")).totalPaise, 0);
  assert.equal((await other.crm.del(`/expenses/${bijli._id}`)).status, 404);
});
