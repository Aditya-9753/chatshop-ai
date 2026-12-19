const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { startApp, stopApp, registerUser } = require("./helpers");

// Reports → Business: sales (cash + udhaar), gross profit, udhaar, supplier
// dues and stock value, from known numbers
let app, owner, other, Customer, Order, Product;
const DAY = 24 * 3600 * 1000;
const NOW = Date.now();
const ago = (ms) => new Date(NOW - ms);

before(async () => {
  app = await startApp("converzi-test-business");
  Customer = require("../src/models/Customer.model");
  Order = require("../src/models/Order.model");
  Product = require("../src/models/Product.model");
  const { Supplier } = require("../src/purchases/models");
  owner = await registerUser(app);
  other = await registerUser(app);
  const userId = owner.user.id;

  const sugar = await Product.create({ userId, name: "Chini", price: 48, stock: 20, baseUnit: "kg", avgCostPaise: 4000 });
  const oil = await Product.create({ userId, name: "Sarson Tel", price: 160, stock: 3, costPrice: 140 });
  await Product.create({ userId, name: "No cost item", price: 10, stock: 50 });
  const ramesh = await Customer.create({ userId, name: "Ramesh", platform: "whatsapp" });

  let n = 0;
  const bill = (items, extra) => ({ userId, customerId: ramesh._id, orderNumber: `B-${++n}`, platform: "store", status: "delivered", items, total: items.reduce((s, i) => s + i.price * i.quantity, 0), createdAt: ago(DAY), ...extra });
  await Order.create([
    // Cash: 10 kg chini at ₹48 (cost ₹40 snapshot) → sales ₹480, profit ₹80
    bill([{ productId: sugar._id, name: "Chini", quantity: 10, unit: "kg", price: 48, netPaise: 48000, costPaise: 40000 }], { paymentStatus: "paid" }),
    // Udhaar, ₹100 paid of ₹320: 2 tel at ₹160, old bill without snapshot → cost today ₹140 each → profit ₹40
    bill([{ productId: oil._id, name: "Sarson Tel", quantity: 2, price: 160 }], { paymentStatus: "pending", amountPaidPaise: 10000 }),
    // A line with no cost anywhere: in sales, not in profit
    bill([{ name: "Loose item", quantity: 1, price: 200 }], { paymentStatus: "paid" }),
    // Cancelled and out-of-range bills don't count
    bill([{ productId: sugar._id, name: "Chini", quantity: 1, price: 48, netPaise: 4800, costPaise: 4000 }], { paymentStatus: "paid", status: "cancelled" }),
    bill([{ productId: sugar._id, name: "Chini", quantity: 1, price: 48, netPaise: 4800, costPaise: 4000 }], { paymentStatus: "paid", createdAt: ago(40 * DAY) }),
  ]);
  await Supplier.create([
    { tenantId: userId, name: "Gupta Traders", nameKey: "gupta traders", payablePaise: 250000 },
    { tenantId: userId, name: "Paid Up Ltd", nameKey: "paid up ltd", payablePaise: 0 },
  ]);
  // Another shop's data never shows
  const stranger = await Customer.create({ userId: other.user.id, name: "Other", platform: "whatsapp" });
  await Order.create({ userId: other.user.id, customerId: stranger._id, orderNumber: "X-1", platform: "store", status: "delivered", paymentStatus: "paid", items: [{ name: "x", quantity: 1, price: 9999 }], total: 9999, createdAt: ago(DAY) });
});

after(stopApp);

const business = (shop, query = "") => request(app).get(`/api/analytics/business${query}`).set("Authorization", `Bearer ${shop.token}`);

test("business summary: sales incl. udhaar, gross profit from cost snapshots, udhaar, supplier dues, stock value", async () => {
  const res = await business(owner, `?start=${ago(7 * DAY).toISOString()}&end=${new Date(NOW + 1000).toISOString()}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const d = res.body.data;

  assert.deepEqual(d.sales, { total: 1000, bills: 3, averageBill: 333.33, onUdhaar: 220, received: 780, udhaarBills: 1 });

  // ₹480 + ₹320 costed, ₹200 not; cost ₹400 + ₹280 → profit ₹120 on ₹800 (15%)
  assert.equal(d.profit.salesWithoutGst, 1000);
  assert.equal(d.profit.costedSales, 800);
  assert.equal(d.profit.grossProfit, 120);
  assert.equal(d.profit.marginPct, 15);
  assert.equal(d.profit.coveragePct, 80);
  assert.equal(d.profit.legacySales, 520, "bills without a snapshot use today's cost");
  assert.deepEqual(
    d.profit.topItems.map((i) => [i.name, i.profit]),
    [["Chini", 80], ["Sarson Tel", 40]]
  );

  assert.equal(d.udhaar.total, 220);
  assert.equal(d.udhaar.customers, 1);
  assert.equal(d.udhaar.top[0].name, "Ramesh");

  assert.deepEqual(d.payable, { total: 2500, count: 1, top: [{ supplierId: d.payable.top[0].supplierId, name: "Gupta Traders", due: 2500 }] });

  // 20 kg × ₹40 + 3 × ₹140 = ₹1,220; one item has no cost; tel (3) is low
  assert.equal(d.stock.value, 1220);
  assert.equal(d.stock.items, 3);
  assert.equal(d.stock.withoutCost, 1);
  assert.equal(d.stock.lowStock, 1);
});

test("business summary: empty shop, bad range, signed-out", async () => {
  const empty = await registerUser(app);
  const res = await business(empty);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.sales.total, 0);
  assert.equal(res.body.data.profit.grossProfit, null, "no cost prices → no profit figure, not ₹0");
  assert.equal(res.body.data.udhaar.total, 0);
  assert.equal(res.body.data.payable.total, 0);

  assert.equal((await business(owner, "?start=2026-02-01&end=2026-01-01")).status, 400);
  assert.equal((await request(app).get("/api/analytics/business")).status, 401);
});
