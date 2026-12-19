const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const request = require("supertest");
const { startApp, stopApp, registerUser } = require("./helpers");

// Counter bills (WhatsApp bills made before Billing was set up, older
// orders): listed in Sale bills via ?withoutInvoice, and cancelling or
// deleting one puts its stock back, once
let app, owner, Customer, Order, Product, StockMovement, stock;

before(async () => {
  app = await startApp("converzi-test-counter-bills");
  Customer = require("../src/models/Customer.model");
  Order = require("../src/models/Order.model");
  Product = require("../src/models/Product.model");
  ({ StockMovement } = require("../src/inventory/stockMovement.model"));
  stock = require("../src/inventory/stock.service");
  owner = await registerUser(app);
});

after(stopApp);

const auth = (r) => r.set("Authorization", `Bearer ${owner.token}`);

// A bill like the WhatsApp counter bill: stock taken against the order
async function counterBill(product, customer, qty, extra = {}) {
  const userId = owner.user.id;
  const _id = new mongoose.Types.ObjectId();
  await stock.move(userId, { productId: product._id, baseQty: -qty, type: "SALE", sourceType: "Order", sourceId: _id, qty, note: "test", createdBy: userId });
  return Order.create({
    _id,
    userId,
    customerId: customer._id,
    orderNumber: `ORD-${_id}`,
    platform: "store",
    status: "delivered",
    paymentStatus: "paid",
    items: [{ productId: product._id, name: product.name, quantity: qty, price: product.price }],
    total: qty * product.price,
    ...extra,
  });
}

test("counter bills: listed without invoiced orders; cancel and delete put stock back once", async () => {
  const userId = owner.user.id;
  const soap = await Product.create({ userId, name: "Sabun", price: 40, stock: 10 });
  const ramesh = await Customer.create({ userId, name: "Ramesh", platform: "whatsapp" });

  const a = await counterBill(soap, ramesh, 3);
  const b = await counterBill(soap, ramesh, 2, { paymentStatus: "pending" });
  const invoiced = await Order.create({ userId, customerId: ramesh._id, orderNumber: "INV-ORD", platform: "store", status: "delivered", paymentStatus: "paid", items: [{ name: "x", quantity: 1, price: 1 }], total: 1, invoiceId: new mongoose.Types.ObjectId() });
  assert.equal((await Product.findById(soap._id)).stock, 5);

  const list = await auth(request(app).get("/api/orders?withoutInvoice=true&limit=200"));
  assert.equal(list.status, 200);
  const numbers = list.body.data.map((o) => o.orderNumber).sort();
  assert.deepEqual(numbers, [a.orderNumber, b.orderNumber].sort());
  assert.ok(!numbers.includes(invoiced.orderNumber));
  // Without the filter every order is listed, as before
  assert.equal((await auth(request(app).get("/api/orders?limit=200"))).body.data.length, 3);

  // Cancel: the 3 go back
  const cancel = await auth(request(app).put(`/api/orders/${a._id}/status`).send({ status: "cancelled" }));
  assert.equal(cancel.status, 200);
  assert.equal((await Product.findById(soap._id)).stock, 8);
  assert.equal(await StockMovement.countDocuments({ tenantId: userId, sourceId: a._id, type: "SALE_CANCEL" }), 1);

  // Un-cancel then cancel again: never put back twice
  await auth(request(app).put(`/api/orders/${a._id}/status`).send({ status: "delivered" }));
  await auth(request(app).put(`/api/orders/${a._id}/status`).send({ status: "cancelled" }));
  assert.equal((await Product.findById(soap._id)).stock, 8);

  // Deleting a cancelled bill doesn't add stock again
  assert.equal((await auth(request(app).delete(`/api/orders/${a._id}`))).status, 200);
  assert.equal((await Product.findById(soap._id)).stock, 8);

  // Deleting a live bill puts its 2 back
  assert.equal((await auth(request(app).delete(`/api/orders/${b._id}`))).status, 200);
  assert.equal((await Product.findById(soap._id)).stock, 10);

  // A bill with a GST invoice still can't be cancelled here
  const refused = await auth(request(app).put(`/api/orders/${invoiced._id}/status`).send({ status: "cancelled" }));
  assert.notEqual(refused.status, 200);
});
