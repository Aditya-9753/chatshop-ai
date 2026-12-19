// Udhaar (customer dues) and payments: the allocation rule, one payment
// across a counter bill and an EMI pay-later invoice (with the EMI receipt
// and books), duplicate requests, and shops kept apart. The dashboard route
// and WhatsApp's record_payment call the same khata.recordPayment.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const request = require("supertest");
const { startApp, stopApp, registerUser } = require("./helpers");
const { allocate, KhataError } = require("../src/khata/khata.service");
const reminders = require("../src/khata/reminder.service");

let app, models, platform;
const key = () => crypto.randomUUID();

// ---------- pure ----------

test("allocate: oldest bill first, part of the next, never more than owed", () => {
  const dues = [
    { kind: "ORDER", refId: "a", number: "A", duePaise: 30000 },
    { kind: "INVOICE", refId: "b", number: "B", duePaise: 40000 },
    { kind: "ORDER", refId: "c", number: "C", duePaise: 10000 },
  ];
  const plan = allocate(dues, 50000);
  assert.deepEqual(plan.allocations.map((a) => [a.refId, a.amountPaise, a.clears]), [["a", 30000, true], ["b", 20000, false]]);
  assert.deepEqual([plan.owedPaise, plan.remainingPaise], [80000, 30000]);
  assert.deepEqual(allocate(dues, 80000).allocations.map((a) => a.amountPaise), [30000, 40000, 10000]);
  assert.throws(() => allocate(dues, 80001), (e) => e instanceof KhataError && /Sirf ₹800 baaki/.test(e.message));
  assert.throws(() => allocate([], 100), /koi udhaar baaki nahi/);
  assert.throws(() => allocate(dues, 0), /more than ₹0/);
  assert.throws(() => allocate(dues, 10.5), /more than ₹0/, "paise are integers");
});

test("UPI: deep link, UPI ID check, pay-link signature and expiry", () => {
  assert.equal(reminders.upiUri({ vpa: "sharma@okaxis", payee: "Sharma Kirana", amountPaise: 123450, note: "Udhaar" }), "upi://pay?pa=sharma%40okaxis&pn=Sharma+Kirana&cu=INR&am=1234.50&tn=Udhaar");
  assert.ok(reminders.validVpa("sharma.kirana-1@okhdfcbank"));
  assert.ok(!reminders.validVpa("sharma kirana@ok") && !reminders.validVpa("9876543210") && !reminders.validVpa("a@1"));

  process.env.PUBLIC_BASE_URL = "https://api.example.com/";
  process.env.KHATA_LINK_SECRET = "test-secret";
  const link = reminders.payLink("u1", "c1", 50000, Date.parse("2026-12-01"));
  assert.match(link, /^https:\/\/api\.example\.com\/api\/khata\/pay\/[\w-]+\.[\w-]+$/);
  const token = link.split("/pay/")[1];
  assert.deepEqual(reminders.readPayToken(token, Date.parse("2026-12-20")), { u: "u1", c: "c1", a: 50000, e: Date.parse("2026-12-01") / 1000 + 30 * 86400 });
  assert.equal(reminders.readPayToken(token, Date.parse("2027-01-01")), null, "expired after 30 days");
  const [body, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ u: "u1", c: "c1", a: 1, e: 9999999999 })).toString("base64url");
  assert.equal(reminders.readPayToken(`${forged}.${sig}`, Date.parse("2026-12-20")), null, "amount can't be changed");
  assert.equal(reminders.readPayToken(`${body}.x${sig.slice(1)}`, Date.parse("2026-12-20")), null);
});

// ---------- API ----------

before(async () => {
  app = await startApp("converzi_test_khata");
  models = {
    User: require("../src/models/User.model"),
    Product: require("../src/models/Product.model"),
    Customer: require("../src/models/Customer.model"),
    Order: require("../src/models/Order.model"),
    ...require("../src/khata/models"),
    ...require("../src/emi/models/finance"),
    ...require("../src/emi/models/sales"),
  };
  const root = await registerUser(app, { name: "Platform", email: `root-khata-${Date.now()}@example.com` });
  await models.User.updateOne({ _id: root.user.id }, { role: "admin" });
  platform = root.token;
});
after(stopApp);

const emi = (token, method, url, body, k) => {
  const r = request(app)[method](`/api/emi${url}`).set("Authorization", `Bearer ${token}`);
  if (k) r.set("Idempotency-Key", k);
  return r.send(body);
};
const api = (token, method, url, body, k) => {
  const r = request(app)[method](`/api${url}`).set("Authorization", `Bearer ${token}`);
  if (k) r.set("Idempotency-Key", k);
  return r.send(body);
};

test("one payment settles an old counter bill, then part of a pay-later invoice (EMI receipt + books); a retry saves nothing twice", async () => {
  const shop = await registerUser(app, { businessName: "Khata Kirana" });
  const tenantId = shop.user.id;
  await emi(shop.token, "get", "/me");
  assert.equal((await emi(platform, "patch", `/super/tenants/${tenantId}`, { status: "ACTIVE" })).status, 200);
  const store = (await emi(shop.token, "get", "/me")).body.data.stores[0];
  const product = await models.Product.create({ userId: tenantId, name: "Cement bag", price: 1000, hsn: "2523", gstRatePct: 28, stock: 10 });
  const customer = (await emi(shop.token, "post", "/customers", { name: "Mohan Lal", phone: `98${Math.floor(10000000 + Math.random() * 89999999)}` })).body.data;

  // An unpaid counter bill from last week, then today's pay-later invoice
  const old = await models.Order.create({
    userId: tenantId, customerId: customer._id, orderNumber: `K-${Date.now()}`, platform: "store",
    items: [{ name: "Saman", quantity: 1, price: 300, total: 300 }], subtotal: 300, total: 300,
    status: "delivered", paymentStatus: "pending", createdAt: new Date(Date.now() - 7 * 864e5),
  });
  const sale = await emi(shop.token, "post", `/stores/${store._id}/checkout`, { customerId: customer._id, items: [{ productId: String(product._id), qty: 1 }], payments: [], finance: { type: "CREDIT" } }, key());
  assert.equal(sale.status, 201, JSON.stringify(sale.body));
  const invoiceId = sale.body.data.invoiceId;
  const gross = (await models.Invoice.findOne({ tenantId, _id: invoiceId })).grossTotal;

  // Who owes what: the invoice's own bridged order isn't counted twice
  const balances = (await api(shop.token, "get", "/khata/customers")).body.data;
  assert.equal(balances.totalPaise, 30000 + gross);
  assert.deepEqual([balances.customers[0].name, balances.customers[0].bills], ["Mohan Lal", 2]);

  const k = key();
  const paid = await api(shop.token, "post", `/khata/customers/${customer._id}/payments`, { amount: 50000, method: "UPI" }, k);
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  const payment = paid.body.data.payment;
  assert.deepEqual(payment.allocations.map((a) => [a.kind, a.amountPaise]), [["ORDER", 30000], ["INVOICE", 20000]]);
  assert.equal(paid.body.data.remainingPaise, gross - 20000);

  const order = await models.Order.findById(old._id).lean();
  assert.deepEqual([order.paymentStatus, order.amountPaidPaise], ["paid", 30000]);
  const invoice = await models.Invoice.findOne({ tenantId, _id: invoiceId }).lean();
  assert.deepEqual([invoice.status, invoice.amountPaid, invoice.balanceDue], ["PARTIALLY_PAID", 20000, gross - 20000]);
  const receipts = await models.Payment.find({ tenantId, invoiceId, purpose: "DUE" }).lean();
  assert.equal(receipts.length, 1);
  assert.deepEqual([receipts[0].method, receipts[0].amount], ["UPI", 20000]);
  const books = await models.JournalEntry.find({ tenantId, refType: "Payment", refId: receipts[0]._id }).lean();
  assert.equal(books.length, 1, "receivable moved to bank in the books");

  // The same request again (double click, network retry): nothing twice
  const again = await api(shop.token, "post", `/khata/customers/${customer._id}/payments`, { amount: 50000, method: "UPI" }, k);
  assert.equal(again.body.data.duplicate, true);
  assert.equal(await models.CustomerPayment.countDocuments({ userId: tenantId }), 1);
  assert.equal(await models.Payment.countDocuments({ tenantId, invoiceId, purpose: "DUE" }), 1);
  assert.equal((await models.Invoice.findOne({ tenantId, _id: invoiceId })).balanceDue, gross - 20000);

  // The customer's page: open bills and the payment
  const dues = (await api(shop.token, "get", `/khata/customers/${customer._id}`)).body.data;
  assert.equal(dues.totalPaise, gross - 20000);
  assert.deepEqual(dues.dues.map((d) => d.kind), ["INVOICE"]);
  assert.equal(dues.payments[0].receiptNo, payment.receiptNo);

  // The statement: bills and the payment, oldest first, ending at what is owed
  assert.deepEqual(dues.entries.map((e) => [e.kind, e.debitPaise, e.creditPaise]), [["BILL", 30000, 0], ["BILL", gross, 0], ["PAYMENT", 0, 50000]]);
  assert.equal(dues.balancePaise, dues.totalPaise);

  // More than owed, no key, no amount: refused
  assert.equal((await api(shop.token, "post", `/khata/customers/${customer._id}/payments`, { amount: gross }, key())).status, 400);
  assert.equal((await api(shop.token, "post", `/khata/customers/${customer._id}/payments`, { amount: 100 })).status, 400);

  // Another shop can't see or pay this customer's udhaar
  const other = await registerUser(app, { businessName: "Other Shop" });
  assert.equal((await api(other.token, "post", `/khata/customers/${customer._id}/payments`, { amount: 100 }, key())).status, 404);
  assert.equal((await api(other.token, "get", `/khata/customers/${customer._id}`)).status, 404);
  assert.equal((await api(other.token, "get", "/khata/customers")).body.data.totalPaise, 0);
});

test("reminders: preview, owner's send from the shop number with a pay link, once a day, never on a changed amount; the pay page works", async () => {
  const axios = require("axios");
  process.env.PUBLIC_BASE_URL = "https://api.example.com";
  process.env.KHATA_LINK_SECRET = "test-secret";
  const shop = await registerUser(app, { businessName: "Sharma Kirana" });
  const tenantId = shop.user.id;
  const customer = await models.Customer.create({ userId: tenantId, name: "Suresh", phone: "+919811122233", platform: "whatsapp", platformId: "919811122233" });
  await models.Order.create({ userId: tenantId, customerId: customer._id, orderNumber: `R-${Date.now()}`, platform: "store", items: [{ name: "Saman", quantity: 1, price: 750, total: 750 }], subtotal: 750, total: 750, status: "delivered", paymentStatus: "pending" });
  const { Message } = { Message: require("../src/models/Message.model") };
  await Message.create({ userId: tenantId, customerId: customer._id, platform: "whatsapp", direction: "incoming", type: "text", content: { text: "hi" }, status: "received" });

  // No UPI ID yet / not connected: explained, nothing sent
  let preview = (await api(shop.token, "get", `/khata/customers/${customer._id}/reminder`)).body.data;
  assert.equal(preview.ok, false);
  assert.match(preview.problem, /UPI ID set nahi/);
  assert.equal((await api(shop.token, "put", "/users/business-info", { upiId: "not a vpa" })).status, 400);
  assert.equal((await api(shop.token, "put", "/users/business-info", { upiId: "sharmakirana@okaxis" })).status, 200);
  preview = (await api(shop.token, "get", `/khata/customers/${customer._id}/reminder`)).body.data;
  assert.match(preview.problem, /connect nahi/);
  // Not connected: the owner can send it from their own WhatsApp instead
  assert.equal(preview.manual, true);
  assert.ok(preview.waLink.startsWith("https://wa.me/919811122233?text=Namaste%20Suresh%20ji"));
  assert.match(preview.text, /₹750 baaki hai/);
  await models.User.updateOne({ _id: tenantId }, { $set: { "whatsappConfig.isConnected": true, "whatsappConfig.phoneNumberId": "SHOPNUM9", "whatsappConfig.accessToken": "shop-token" } });

  preview = (await api(shop.token, "get", `/khata/customers/${customer._id}/reminder`)).body.data;
  assert.equal(preview.ok, true, preview.problem);
  assert.deepEqual([preview.duePaise, preview.mode], [75000, "SESSION"]);
  assert.match(preview.text, /Namaste Suresh ji[\s\S]*Sharma Kirana mein aapka ₹750 baaki hai[\s\S]*https:\/\/api\.example\.com\/api\/khata\/pay\/\S+[\s\S]*UPI ID: sharmakirana@okaxis/);

  const graph = [];
  const restore = require("./helpers").stub(axios, "post", async (url, body, options) => {
    graph.push({ url, body, auth: options?.headers?.Authorization });
    return { data: { messages: [{ id: `wamid.R${graph.length}` }] } };
  });
  try {
    // The owner approved ₹750; the udhaar is now different → not sent
    assert.equal((await api(shop.token, "post", `/khata/customers/${customer._id}/reminder`, { expectedDuePaise: 70000 })).status, 409);
    assert.equal((await api(shop.token, "post", `/khata/customers/${customer._id}/reminder`, {})).status, 400, "an approved amount is required");
    assert.equal(graph.length, 0);

    const sent = await api(shop.token, "post", `/khata/customers/${customer._id}/reminder`, { expectedDuePaise: 75000 });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(graph.length, 1);
    assert.match(graph[0].url, /SHOPNUM9\/messages$/);
    assert.equal(graph[0].auth, "Bearer shop-token");
    assert.deepEqual([graph[0].body.to, graph[0].body.type], ["919811122233", "text"]);
    const link = /https:\/\/\S+/.exec(graph[0].body.text.body)[0];

    // Once a day
    assert.equal((await api(shop.token, "post", `/khata/customers/${customer._id}/reminder`, { expectedDuePaise: 75000 })).status, 409);
    assert.equal(graph.length, 1);
    assert.equal(await models.PaymentReminder.countDocuments({ userId: tenantId, status: "SENT" }), 1);
    assert.equal((await api(shop.token, "get", `/khata/customers/${customer._id}`)).body.data.reminders.length, 1);
    assert.equal(await Message.countDocuments({ userId: tenantId, customerId: customer._id, direction: "outgoing" }), 1, "in the shop inbox");

    // The customer opens the link: amount and UPI button, nothing private
    const page = await request(app).get(new URL(link).pathname);
    assert.equal(page.status, 200);
    assert.match(page.text, /Sharma Kirana/);
    assert.match(page.text, /₹750/);
    assert.match(page.text, /href="upi:\/\/pay\?pa=sharmakirana%40okaxis&amp;pn=Sharma\+Kirana&amp;cu=INR&amp;am=750\.00/);
    assert.doesNotMatch(page.text, /Suresh|9811122233/);
    assert.equal(page.headers["cache-control"], "no-store");
    assert.equal((await request(app).get(`${new URL(link).pathname}x`)).status, 404, "tampered link");

    // Outside the 24-hour window: the approved template, link as {{4}}
    await Message.collection.updateMany({ userId: new (require("mongoose").Types.ObjectId)(tenantId), direction: "incoming" }, { $set: { createdAt: new Date(Date.now() - 3 * 864e5) } });
    await models.PaymentReminder.deleteMany({ userId: tenantId });
    preview = (await api(shop.token, "get", `/khata/customers/${customer._id}/reminder`)).body.data;
    assert.match(preview.problem, /template set up nahi/);
    process.env.WHATSAPP_DUE_TEMPLATE = "converzi_udhaar";
    try {
      assert.equal((await api(shop.token, "post", `/khata/customers/${customer._id}/reminder`, { expectedDuePaise: 75000 })).status, 200);
      const t = graph.at(-1).body;
      assert.equal(t.template.name, "converzi_udhaar");
      assert.deepEqual(t.template.components[0].parameters.map((p) => p.text).slice(0, 3), ["Suresh", "Sharma Kirana", "Rs. 750.00"]);
      assert.match(t.template.components[0].parameters[3].text, /^https:\/\/api\.example\.com\/api\/khata\/pay\//);
    } finally {
      delete process.env.WHATSAPP_DUE_TEMPLATE;
    }

    // Meta refuses: today's slot is freed so the owner can try again
    await models.PaymentReminder.deleteMany({ userId: tenantId });
    await Message.collection.updateMany({ userId: new (require("mongoose").Types.ObjectId)(tenantId), direction: "incoming" }, { $set: { createdAt: new Date() } });
    restore();
    const fail = require("./helpers").stub(axios, "post", async () => {
      throw Object.assign(new Error("boom"), { response: { status: 400, data: { error: { message: "Bad", code: 131047 } } } });
    });
    try {
      assert.notEqual((await api(shop.token, "post", `/khata/customers/${customer._id}/reminder`, { expectedDuePaise: 75000 })).status, 200);
      assert.equal(await models.PaymentReminder.countDocuments({ userId: tenantId }), 0);
    } finally {
      fail();
    }
  } finally {
    restore();
  }

  // Another shop can't preview or send for this customer
  const other = await registerUser(app, { businessName: "Other" });
  assert.equal((await api(other.token, "get", `/khata/customers/${customer._id}/reminder`)).status, 404);
  assert.equal((await api(other.token, "post", `/khata/customers/${customer._id}/reminder`, { expectedDuePaise: 75000 })).status, 404);
});
