// WhatsApp AI Business Assistant, end to end with Meta and the AI faked:
// number linking (OTP), the dedicated webhook, the agent's tool calls,
// confirmations, bills, photos, voice notes, permissions and isolation.
const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const { startApp, stopApp, registerUser, postWebhook, stub } = require("./helpers");

const ASSISTANT_NUMBER_ID = "777000111";
const OWNER_NUMBER = "919876543210";
const OTHER_NUMBER = "919811111111";

let app, User, Product, Customer, Order, Message, models, processor, whatsapp, ai;
let shopA, shopB;
let restores = [];
let sent; // everything the assistant sent on WhatsApp
let script; // the fake AI's next turns
let aiRequests;
let otpCodes;

const fake = (object, method, implementation) => restores.push(stub(object, method, implementation));
const auth = (shop) => ({ Authorization: `Bearer ${shop.token}` });

// A WhatsApp webhook body for the Assistant number
let counter = 0;
const inbound = (from, message) => ({
  object: "whatsapp_business_account",
  entry: [
    {
      id: "WABA",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: { display_phone_number: "15550001111", phone_number_id: ASSISTANT_NUMBER_ID },
            contacts: [{ wa_id: from, profile: { name: "Owner" } }],
            messages: [{ from, timestamp: String(Math.floor(Date.now() / 1000)), ...message, id: message.id || `wamid.A${++counter}` }],
          },
        },
      ],
    },
  ],
});
const say = async (text, from = OWNER_NUMBER, id) => {
  const res = await postWebhook(app, "/api/assistant-whatsapp/webhook", inbound(from, { id, type: "text", text: { body: text } }));
  assert.equal(res.status, 200);
  await processor.drain();
};
const tap = async (buttonId, title = "✅ Confirm", from = OWNER_NUMBER) => {
  await postWebhook(app, "/api/assistant-whatsapp/webhook", inbound(from, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: buttonId, title } } }));
  await processor.drain();
};
const last = () => sent[sent.length - 1];

// Scripted AI: each turn returns the next entry; a function gets the request
const ai_ = (...turns) => {
  script = turns;
};
const call = (name, input) => ({ text: "", toolCalls: [{ id: `t_${name}_${Math.random()}`, name, input }] });
const say_ = (text) => ({ text, toolCalls: [] });
const lastToolOutput = (req) => req.messages[req.messages.length - 1].results?.[0]?.output;

// Through the API (the linking tests) or straight into the database, so the
// other tests don't run into the OTP rate limit
async function linkViaApi(shop, number) {
  await request(app).post("/api/business-assistant/link/request-otp").set(auth(shop)).send({ phone: `+${number}` });
  const res = await request(app).post("/api/business-assistant/link/verify").set(auth(shop)).send({ code: otpCodes[number] });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}
async function link(shop, number) {
  await models.AssistantConnection.create({ userId: shop.user.id, whatsappNumber: number, verified: true, verifiedAt: new Date() });
}

before(async () => {
  app = await startApp("converzi-test-business-assistant");
  Object.assign(process.env, {
    BUSINESS_ASSISTANT_PHONE_NUMBER_ID: ASSISTANT_NUMBER_ID,
    BUSINESS_ASSISTANT_ACCESS_TOKEN: "assistant-token",
    BUSINESS_ASSISTANT_OTP_TEMPLATE: "converzi_otp",
    BUSINESS_ASSISTANT_VERIFY_TOKEN: "assistant-verify",
  });
  User = require("../src/models/User.model");
  Product = require("../src/models/Product.model");
  Customer = require("../src/models/Customer.model");
  Order = require("../src/models/Order.model");
  Message = require("../src/models/Message.model");
  models = require("../src/businessAssistant/models");
  processor = require("../src/businessAssistant/processor");
  whatsapp = require("../src/businessAssistant/whatsappClient");
  ai = require("../src/businessAssistant/ai");
  shopA = await registerUser(app);
  shopB = await registerUser(app);
});

after(stopApp);

beforeEach(async () => {
  sent = [];
  script = [];
  aiRequests = [];
  otpCodes = {};
  fake(whatsapp, "sendText", async (to, text) => sent.push({ to, text }));
  fake(whatsapp, "sendButtons", async (to, text, buttons) => sent.push({ to, text, buttons }));
  fake(whatsapp, "sendList", async (to, text, button, rows) => sent.push({ to, text, list: rows, button }));
  fake(whatsapp, "sendDocument", async (to, buffer, fileName) => sent.push({ to, document: fileName, bytes: buffer.length, pdf: buffer.subarray(0, 4).toString() }));
  fake(whatsapp, "sendOtp", async (to, code) => {
    otpCodes[to] = code;
  });
  fake(whatsapp, "markRead", async () => {});
  fake(ai, "turn", async (req) => {
    aiRequests.push(req);
    const next = script.shift();
    if (!next) return { text: "(no script)", toolCalls: [] };
    return typeof next === "function" ? next(req) : next;
  });
  await Promise.all([
    Product.deleteMany({}),
    Customer.deleteMany({}),
    Order.deleteMany({}),
    Message.deleteMany({}),
    ...Object.values(models).filter((m) => m.deleteMany).map((m) => m.deleteMany({})),
  ]);
});

afterEach(() => {
  restores.reverse().forEach((restore) => restore());
  restores = [];
});

// ---------- linking ----------

test("linking: OTP is sent, stored hashed, limited, and links the number", async () => {
  const res = await request(app).post("/api/business-assistant/link/request-otp").set(auth(shopA)).send({ phone: "98765 43210" });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.pendingVerification, true);
  const code = otpCodes[OWNER_NUMBER];
  assert.match(code, /^\d{6}$/);

  const stored = await models.AssistantConnection.findOne({ userId: shopA.user.id }).select("+otp.hash");
  assert.notEqual(stored.otp.hash, code);
  assert.equal(stored.otp.hash.length, 64);

  const again = await request(app).post("/api/business-assistant/link/request-otp").set(auth(shopA)).send({ phone: "98765 43210" });
  assert.equal(again.body.code, "RESEND_COOLDOWN");

  const wrong = await request(app).post("/api/business-assistant/link/verify").set(auth(shopA)).send({ code: code === "000000" ? "111111" : "000000" });
  assert.equal(wrong.body.code, "WRONG_CODE");
  assert.match(wrong.body.message, /4 attempts left/);

  const ok = await request(app).post("/api/business-assistant/link/verify").set(auth(shopA)).send({ code });
  assert.equal(ok.body.data.linked, true);
  assert.equal(ok.body.data.whatsappNumber, `+${OWNER_NUMBER}`);
  const audit = await models.AssistantAuditLog.find({ userId: shopA.user.id }).sort({ timestamp: 1 });
  assert.deepEqual(audit.map((a) => a.action), ["link.otp_sent", "link.verify_failed", "link.verified"]);
});

test("linking: a number linked to one shop can't be linked to another; codes expire after 5 tries", async () => {
  await linkViaApi(shopA, OWNER_NUMBER);
  const taken = await request(app).post("/api/business-assistant/link/request-otp").set(auth(shopB)).send({ phone: `+${OWNER_NUMBER}` });
  assert.equal(taken.status, 409);

  await request(app).post("/api/business-assistant/link/request-otp").set(auth(shopB)).send({ phone: `+${OTHER_NUMBER}` });
  for (let i = 0; i < 5; i += 1) await request(app).post("/api/business-assistant/link/verify").set(auth(shopB)).send({ code: "000001" });
  const blocked = await request(app).post("/api/business-assistant/link/verify").set(auth(shopB)).send({ code: otpCodes[OTHER_NUMBER] });
  assert.equal(blocked.body.code, "TOO_MANY_ATTEMPTS");
});

// ---------- webhook basics ----------

test("webhook: verification, bad signatures, unknown numbers and duplicates", async () => {
  const verify = await request(app).get("/api/assistant-whatsapp/webhook").query({ "hub.mode": "subscribe", "hub.verify_token": "assistant-verify", "hub.challenge": "42" });
  assert.equal(verify.text, "42");

  const forged = await postWebhook(app, "/api/assistant-whatsapp/webhook", inbound(OWNER_NUMBER, { type: "text", text: { body: "hi" } }), "sha256=00");
  assert.equal(forged.status, 401);

  // Not linked: one "how to link" reply, nothing stored, no AI call
  await say("stock batao", "919800000000");
  await say("stock batao", "919800000000");
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /linked nahi hai/);
  assert.equal(aiRequests.length, 0);
  assert.equal(await models.AssistantMessage.countDocuments(), 0);

  // A re-delivered message is processed once
  await link(shopA, OWNER_NUMBER);
  sent = [];
  ai_(say_("Namaste!"));
  await say("hello", OWNER_NUMBER, "wamid.SAME");
  await say("hello", OWNER_NUMBER, "wamid.SAME");
  assert.equal(aiRequests.length, 1);
  assert.equal(sent.length, 1);
});

// ---------- reads ----------

test("reads: inventory questions use real data and the reply is sent", async () => {
  await link(shopA, OWNER_NUMBER);
  await Product.create([
    { userId: shopA.user.id, name: "Blue Shirt", price: 500, stock: 25 },
    { userId: shopA.user.id, name: "Sports Shoes", price: 1500, stock: 0 },
    { userId: shopB.user.id, name: "Other Shop Item", price: 99, stock: 7 },
  ]);
  let seen;
  ai_(call("list_products", {}), (req) => {
    seen = lastToolOutput(req);
    return say_("Blue Shirt – 25, Sports Shoes – 0");
  });
  await say("Mere paas kitna stock hai?");

  assert.deepEqual(seen.products.map((p) => [p.name, p.stock]), [["Blue Shirt", 25], ["Sports Shoes", 0]], "only this shop's products");
  assert.equal(last().text, "Blue Shirt – 25, Sports Shoes – 0");
  assert.match(aiRequests[0].system, /Hinglish/);

  const activity = await request(app).get("/api/business-assistant/activity").set(auth(shopA));
  assert.equal(activity.body.data.items[0].intent, "list_products");
  assert.equal(activity.body.data.items[0].reply.text, "Blue Shirt – 25, Sports Shoes – 0");
  // Not in the customer inbox
  assert.equal(await Message.countDocuments(), 0);
});

// ---------- writes and confirmation ----------

test("writes: stock update waits for confirmation, runs once, and is audited", async () => {
  await link(shopA, OWNER_NUMBER);
  const shirt = await Product.create({ userId: shopA.user.id, name: "Blue Shirt", price: 500, stock: 25 });
  ai_(
    call("search_products", { query: "blue shirt" }),
    (req) => call("update_stock", { productId: lastToolOutput(req).matches[0].id, newStock: 40 }),
    say_("NOTHING_LEFT")
  );
  await say("Blue shirt ka stock 25 se 40 kar do");

  const question = last();
  assert.match(question.text, /Current stock: 25\nNew stock: 40/);
  assert.equal(question.buttons.length, 2);
  assert.equal((await Product.findById(shirt._id)).stock, 25, "nothing changes before confirmation");

  const before = sent.length;
  await say("Haan");
  assert.match(last().text, /40/);
  assert.equal((await Product.findById(shirt._id)).stock, 40);
  // The yes itself is decided by the backend; the AI is only asked afterwards
  // whether a step is left, and "nothing left" sends nothing more
  assert.equal(aiRequests.length, 3);
  assert.match(aiRequests[2].messages.at(-1).content[0].text, /confirmed and this is done/);
  assert.equal(sent.length, before + 1, "only the outcome is sent");

  // Tapping the old button again does nothing
  await tap(question.buttons[0].id);
  assert.match(last().text, /pehle hi ho chuka/);
  const audit = await models.AssistantAuditLog.findOne({ userId: shopA.user.id, action: "update_stock" });
  assert.deepEqual([audit.beforeData.stock, audit.afterData.stock], [25, 40]);
});

test("multi-step: after the new customer is confirmed the assistant goes on to the bill", async () => {
  await link(shopA, OWNER_NUMBER);
  const bottle = await Product.create({ userId: shopA.user.id, name: "Crystal Bottle", price: 189, stock: 10 });
  ai_(
    call("search_customers", { query: "Anjali" }),
    call("add_customer", { name: "Anjali Gupta" }),
    // after "Haan": the follow-up finds the new customer and prepares the bill
    call("search_customers", { query: "Anjali" }),
    (req) => call("create_bill", { customerId: lastToolOutput(req).matches[0].id, items: [{ productId: String(bottle._id), quantity: 2 }], withoutGst: true })
  );
  await say("Anjali ke naam 2 crystal bottle ka bill bana do bina gst");
  assert.match(last().text, /New customer[\s\S]*Anjali Gupta/);

  await say("Haan");
  const billQuestion = last();
  assert.match(billQuestion.text, /Bill summary[\s\S]*Anjali Gupta[\s\S]*Crystal Bottle × 2 = ₹378/);
  assert.match(billQuestion.text, /without GST/);
  assert.equal(billQuestion.buttons.length, 2);
});

test("customers: list_customers totals come from real orders, not stored counters", async () => {
  await link(shopA, OWNER_NUMBER);
  const Customer = require("../src/models/Customer.model");
  const Order = require("../src/models/Order.model");
  const rich = await Customer.create({ userId: shopA.user.id, name: "Vikas Singh", phone: "+919876566666", platform: "whatsapp", totalSpent: 5, totalOrders: 9 });
  await Customer.create({ userId: shopA.user.id, name: "Quiet Person", phone: "+919876500000", platform: "whatsapp" });
  const order = (total, extra = {}) =>
    Order.create({ userId: shopA.user.id, customerId: rich._id, orderNumber: `T${Math.random().toString().slice(2, 8)}`, items: [{ name: "x", quantity: 1, price: total }], subtotal: total, total, platform: "whatsapp", paymentStatus: "paid", ...extra });
  await order(1000);
  await order(500, { paymentStatus: "pending" });
  await order(9999, { status: "cancelled" });

  ai_(call("list_customers", {}), say_("ok"));
  await say("sabhi customers bhejo kisne kitna kharida");
  const output = lastToolOutput(aiRequests[1]);
  assert.equal(output.totalCustomers, 2);
  assert.deepEqual([output.customers[0].name, output.customers[0].orders, output.customers[0].totalPurchased, output.customers[0].unpaid], ["Vikas Singh", 2, 1500, 500]);
});

test("writes: a bare 'yes' after another question confirms nothing; expired actions don't run", async () => {
  await link(shopA, OWNER_NUMBER);
  const shirt = await Product.create({ userId: shopA.user.id, name: "Blue Shirt", price: 500, stock: 25 });
  ai_(call("update_stock", { productId: String(shirt._id), newStock: 50 }));
  await say("blue shirt 50 kar do");
  const question = last();

  ai_(say_("Aaj ki sale ₹0 hai."));
  await say("aaj kitni sale hui?");
  ai_(say_("Kis cheez ke liye haan?"));
  await say("yes");
  assert.equal((await Product.findById(shirt._id)).stock, 25);
  assert.equal(last().text, "Kis cheez ke liye haan?");

  // The explicit button still names its action, but not after it expires
  await models.PendingAssistantAction.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  await tap(question.buttons[0].id);
  assert.match(last().text, /expire/);
  assert.equal((await Product.findById(shirt._id)).stock, 25);
});

test("writes: another shop's product id from the model is refused; deletes go to the dashboard", async () => {
  await link(shopA, OWNER_NUMBER);
  const foreign = await Product.create({ userId: shopB.user.id, name: "B's item", price: 10, stock: 3 });
  let toolError;
  ai_(call("update_stock", { productId: String(foreign._id), newStock: 99 }), (req) => {
    toolError = lastToolOutput(req).error;
    return say_("Ye product nahi mila.");
  });
  await say("stock 99 kar do");
  assert.match(toolError, /not found in this shop/);
  assert.equal((await Product.findById(foreign._id)).stock, 3);
  assert.equal(await models.PendingAssistantAction.countDocuments(), 0);

  ai_(call("delete_product", { productId: String(foreign._id) }));
  await say("is product ko delete kar do");
  assert.match(last().text, /dashboard|Products/);
  assert.ok(await Product.exists({ _id: foreign._id }));
});

test("settings: read-only mode hides write tools, and a change before confirming cancels it", async () => {
  await link(shopA, OWNER_NUMBER);
  const shirt = await Product.create({ userId: shopA.user.id, name: "Blue Shirt", price: 500, stock: 25 });
  ai_(call("update_price", { productId: String(shirt._id), newPrice: 550 }));
  await say("blue shirt ka price 550 kar do");
  assert.match(last().text, /New price: ₹550/);

  await request(app).put("/api/business-assistant/settings").set(auth(shopA)).send({ allowWrites: false });
  await say("haan");
  assert.match(last().text, /read-only/);
  assert.equal((await Product.findById(shirt._id)).price, 500);

  ai_(say_("Read-only mode hai."));
  await say("price 600 kar do");
  assert.ok(!aiRequests.at(-1).tools.some((t) => t.kind === "write"));
  assert.match(aiRequests.at(-1).system, /read-only/);
});

// ---------- billing ----------

test("billing: summary → confirm → order with stock taken and a PDF sent", async () => {
  await link(shopA, OWNER_NUMBER);
  const rahul = await Customer.create({ userId: shopA.user.id, name: "Rahul", phone: "+919800011111", platform: "whatsapp" });
  const [shirt, jeans] = await Product.create([
    { userId: shopA.user.id, name: "Blue Shirt", price: 500, stock: 10 },
    { userId: shopA.user.id, name: "Black Jeans", price: 1200, stock: 5 },
  ]);
  ai_(call("create_bill", { customerId: String(rahul._id), items: [{ productId: String(shirt._id), quantity: 2 }, { productId: String(jeans._id), quantity: 1 }] }));
  await say("Rahul ke naam ka bill banao. 2 blue shirts aur 1 black jeans");
  const question = last();
  assert.match(question.text, /Blue Shirt × 2 = ₹1,000\nBlack Jeans × 1 = ₹1,200/);
  assert.match(question.text, /Total: ₹2,200/);
  assert.equal(await Order.countDocuments(), 0);

  await tap(question.buttons[0].id);
  const order = await Order.findOne({ userId: shopA.user.id });
  assert.equal(order.total, 2200);
  assert.equal(order.paymentStatus, "paid");
  assert.equal((await Product.findById(shirt._id)).stock, 8);
  assert.equal((await Product.findById(jeans._id)).stock, 4);
  const pdfMessage = sent.find((m) => m.document);
  assert.match(pdfMessage.document, /^bill-.*\.pdf$/);
  assert.equal(pdfMessage.pdf, "%PDF");

  // A second tap can't bill twice
  await tap(question.buttons[0].id);
  assert.equal(await Order.countDocuments(), 1);
  assert.equal((await Product.findById(shirt._id)).stock, 8);
});

test("billing: not enough stock is explained before anything is prepared", async () => {
  await link(shopA, OWNER_NUMBER);
  const rahul = await Customer.create({ userId: shopA.user.id, name: "Rahul", platform: "whatsapp" });
  const shirt = await Product.create({ userId: shopA.user.id, name: "Blue Shirt", price: 500, stock: 1 });
  let error;
  ai_(call("create_bill", { customerId: String(rahul._id), items: [{ productId: String(shirt._id), quantity: 3 }] }), (req) => {
    error = lastToolOutput(req).error;
    return say_("Sirf 1 Blue Shirt stock mein hai.");
  });
  await say("Rahul ko 3 blue shirt ka bill");
  assert.match(error, /Only 1 Blue Shirt in stock/);
});

// ---------- customer-wise prices ----------

test("pricing: '2 kg chini 45 wali, rate yaad rakho' bills loose kg at the owner's rate, snapshots cost, moves stock, remembers", async () => {
  const { StockMovement } = require("../src/inventory/stockMovement.model");
  const CustomerPrice = require("../src/pricing/customerPrice.model");
  await link(shopA, OWNER_NUMBER);
  const ramesh = await Customer.create({ userId: shopA.user.id, name: "Ramesh", platform: "whatsapp" });
  const sugar = await Product.create({ userId: shopA.user.id, name: "Chini", price: 48, stock: 10, baseUnit: "kg", avgCostPaise: 4000 });

  ai_(call("create_bill", { customerId: String(ramesh._id), items: [{ productId: String(sugar._id), quantity: 2, price: 45, rememberPrice: true }] }));
  await say("Ramesh ka bill banao, 2 kg chini 45 wali, ye rate yaad rakho");
  const question = last();
  assert.match(question.text, /Chini × 2 kg = ₹90/);
  assert.match(question.text, /@ ₹45\/kg · price you gave \(usual ₹48\)/);
  assert.match(question.text, /Will be saved as this customer's price/);
  assert.equal(await Order.countDocuments(), 0, "nothing is saved before the owner confirms");

  await tap(question.buttons[0].id);
  const order = await Order.findOne({ userId: shopA.user.id }).lean();
  assert.equal(order.total, 90);
  assert.deepEqual([order.items[0].unit, order.items[0].netPaise, order.items[0].costPaise], ["kg", 9000, 8000]);
  assert.equal((await Product.findById(sugar._id)).stock, 8);
  const move = await StockMovement.findOne({ tenantId: shopA.user.id, productId: sugar._id }).lean();
  assert.deepEqual([move.type, move.baseQty, move.sourceType, String(move.sourceId), move.balanceAfter], ["SALE", -2, "Order", String(order._id), 8]);
  const saved = await CustomerPrice.findOne({ tenantId: shopA.user.id, customerId: ramesh._id, productId: sugar._id });
  assert.equal(saved.pricePaise, 4500);
  // The PDF the customer gets is the plain bill: no cost in it
  assert.ok(sent.some((m) => m.document));

  // Next time no rate is given: Ramesh's saved price applies, loose 0.5 kg is fine
  ai_(call("create_bill", { customerId: String(ramesh._id), items: [{ productId: String(sugar._id), quantity: 0.5 }] }));
  await say("Ramesh ko aadha kilo chini");
  assert.match(last().text, /Chini × 0\.5 kg = ₹22\.5/);
  assert.match(last().text, /saved price for this customer/);
  assert.match(last().text, /Last time: ₹45\/kg/);
});

test("bill for someone not saved yet: one summary, one confirm; the customer is saved with the bill and reused next time", async () => {
  await link(shopA, OWNER_NUMBER);
  const sugar = await Product.create({ userId: shopA.user.id, name: "Chini", price: 48, stock: 10, baseUnit: "kg" });

  ai_(call("create_bill", { newCustomer: { name: "Suresh Yadav", phone: "98765 11111" }, items: [{ productId: String(sugar._id), quantity: 2 }] }));
  await say("Suresh Yadav 9876511111 ka bill bana do 2 kg chini");
  const question = last();
  assert.match(question.text, /Customer: Suresh Yadav \(\+919876511111\)/);
  assert.match(question.text, /New customer: will be saved with this bill/);
  assert.match(question.text, /Chini × 2 kg = ₹96/);
  assert.equal(await Customer.countDocuments({ userId: shopA.user.id, name: "Suresh Yadav" }), 0, "not saved before the owner confirms");

  await tap(question.buttons[0].id);
  const suresh = await Customer.findOne({ userId: shopA.user.id, name: "Suresh Yadav" }).lean();
  assert.equal(suresh.phone, "+919876511111");
  const order = await Order.findOne({ userId: shopA.user.id, customerId: suresh._id }).lean();
  assert.equal(order.total, 96);
  assert.match(sent.map((m) => m.text || "").join("\n"), /customer list mein bhi save ho gaye/);

  // Same phone again (written differently): the saved customer, not a copy
  ai_(call("create_bill", { newCustomer: { name: "Suresh", phone: "+91 98765-11111" }, items: [{ productId: String(sugar._id), quantity: 1 }] }));
  await say("suresh 9876511111 ko 1 kg chini");
  assert.doesNotMatch(last().text, /New customer/);
  await tap(last().buttons[0].id);
  assert.equal(await Customer.countDocuments({ userId: shopA.user.id, phone: "+919876511111" }), 1);
  assert.equal(await Order.countDocuments({ userId: shopA.user.id, customerId: suresh._id }), 2);
});

test("pricing: customer_price answers from the shop's data; wholesale customers get the wholesale rate; below cost warns", async () => {
  await link(shopA, OWNER_NUMBER);
  const gupta = await Customer.create({ userId: shopA.user.id, name: "Gupta Traders", platform: "whatsapp", priceType: "wholesale" });
  const oil = await Product.create({ userId: shopA.user.id, name: "Sarson Tel", price: 160, wholesalePricePaise: 15000, avgCostPaise: 14000, stock: 24, units: [{ name: "peti", factor: 12 }] });

  let answer;
  ai_(call("customer_price", { customerId: String(gupta._id), productId: String(oil._id), unit: "peti" }), (req) => {
    answer = lastToolOutput(req);
    return say_("Gupta ji ko peti ₹1,800 me.");
  });
  await say("Gupta ko tel ki peti kitne me deni hai");
  assert.deepEqual([answer.priceForThisCustomer, answer.priceComesFrom, answer.purchaseCost, answer.unit], [1800, "wholesale price", 1680, "peti"]);

  ai_(call("create_bill", { customerId: String(gupta._id), items: [{ productId: String(oil._id), quantity: 1, price: 130 }] }));
  await say("Gupta ko 1 tel 130 me");
  assert.match(last().text, /⚠️ Below purchase cost \(₹140\)/);

  // Price type changes only after confirmation
  ai_(call("update_customer", { customerId: String(gupta._id), priceType: "retail" }));
  await say("Gupta ko retail customer bana do");
  assert.equal((await Customer.findById(gupta._id)).priceType, "wholesale");
  await tap(last().buttons[0].id);
  assert.equal((await Customer.findById(gupta._id)).priceType, "retail");
});

test("pricing: a saved rate for another shop's customer or product is refused", async () => {
  await link(shopA, OWNER_NUMBER);
  const theirs = await Customer.create({ userId: shopB.user.id, name: "B's customer", platform: "whatsapp" });
  const mine = await Product.create({ userId: shopA.user.id, name: "Atta", price: 40, stock: 5 });
  let error;
  ai_(call("set_customer_price", { customerId: String(theirs._id), productId: String(mine._id), price: 35 }), (req) => {
    error = lastToolOutput(req).error;
    return say_("Ye customer nahi mila.");
  });
  await say("us customer ko atta 35 me dena");
  assert.match(error, /Customer not found in this shop/);
  assert.equal(await models.PendingAssistantAction.countDocuments(), 0);
});

// ---------- photos and voice ----------

test("photos: the image reaches the AI, and a new product is only added after confirmation", async () => {
  await link(shopA, OWNER_NUMBER);
  fake(whatsapp, "downloadMedia", async (id, kind) => {
    assert.equal(kind, "image");
    return { buffer: Buffer.from("fake-jpeg"), mimeType: "image/jpeg" };
  });
  ai_((req) => {
    const parts = req.messages.at(-1).content;
    assert.equal(parts[0].type, "image");
    assert.equal(parts[0].data, Buffer.from("fake-jpeg").toString("base64"));
    return say_("Ye ek blue cotton shirt lag rahi hai. Selling price aur stock kitna hai?");
  });
  await postWebhook(app, "/api/assistant-whatsapp/webhook", inbound(OWNER_NUMBER, { type: "image", image: { id: "MEDIA1", mime_type: "image/jpeg", caption: "Is product ko add karo" } }));
  await processor.drain();
  assert.match(last().text, /price aur stock/);

  ai_(call("add_product", { name: "Blue Cotton Shirt", price: 799, stock: 12, costPrice: 450, category: "Shirts" }));
  await say("799 price, 12 stock, purchase 450");
  assert.match(last().text, /Selling price: ₹799\nPurchase price: ₹450\nStock: 12/);
  await say("confirm");
  const product = await Product.findOne({ userId: shopA.user.id, name: "Blue Cotton Shirt" });
  assert.equal(product.stock, 12);
  assert.equal(product.costPrice, 450);
});

test("voice notes are transcribed and handled like text", async () => {
  await link(shopA, OWNER_NUMBER);
  fake(whatsapp, "downloadMedia", async () => ({ buffer: Buffer.from("ogg"), mimeType: "audio/ogg" }));
  fake(ai, "transcribe", async () => "Aaj kitni sale hui?");
  ai_(call("sales_summary", { period: "today" }), say_("Aaj ki sale ₹0 hai."));
  await postWebhook(app, "/api/assistant-whatsapp/webhook", inbound(OWNER_NUMBER, { type: "audio", audio: { id: "MEDIA2", mime_type: "audio/ogg; codecs=opus", voice: true } }));
  await processor.drain();
  assert.equal(last().text, "Aaj ki sale ₹0 hai.");
  const saved = await models.AssistantMessage.findOne({ direction: "incoming" });
  assert.equal(saved.transcription, "Aaj kitni sale hui?");
});

// ---------- supplier bills ----------

const billPdf = () => Buffer.concat([Buffer.from("%PDF-1.4\n"), require("crypto").randomBytes(32)]);
const purchaseReading = () => ({
  isPurchaseBill: true,
  readable: true,
  supplier: { name: "Gupta Traders", phone: null, gstin: null, address: null },
  billNo: "G-45",
  billDate: "2026-12-01",
  items: [
    { name: "Sugar", nameLatin: null, qty: 50, unit: "kg", rate: 42, discount: null, taxPct: null, taxAmount: null, amount: 2100, hsn: null, barcode: null, unclear: [] },
    { name: "चाय पत्ती 250g", nameLatin: "Chai patti 250g", qty: 10, unit: "pkt", rate: 90, discount: null, taxPct: null, taxAmount: null, amount: 900, hsn: null, barcode: null, unclear: [] },
  ],
  charges: [],
  billDiscount: null,
  roundOff: null,
  taxTotal: null,
  amountsIncludeTax: false,
  total: 3000,
  paid: null,
  unclear: [],
  notes: null,
});

async function purchaseSetup() {
  const extract = require("../src/purchases/extract");
  const purchaseModels = require("../src/purchases/models");
  process.env.PURCHASE_FILES_DIR = require("path").join(require("os").tmpdir(), `converzi-assistant-bills-${Date.now()}`);
  extract.setExtractorForTests(async () => purchaseReading());
  restores.push(() => {
    extract.setExtractorForTests(null);
    delete process.env.PURCHASE_FILES_DIR;
  });
  for (const shop of [shopA, shopB]) {
    await purchaseModels.PurchaseBill.deleteMany({ tenantId: shop.user.id });
    await purchaseModels.Supplier.deleteMany({ tenantId: shop.user.id });
    await purchaseModels.SupplierItemMap.deleteMany({ tenantId: shop.user.id });
  }
  return purchaseModels;
}

test("supplier bill PDF: read into a draft, owner answers on chat, backend preview with Confirm / Edit / Cancel, stock only after Confirm", async () => {
  const { PurchaseBill, Supplier } = await purchaseSetup();
  await link(shopA, OWNER_NUMBER);
  const sugar = await Product.create({ userId: shopA.user.id, name: "Sugar", price: 45, stock: 10, baseUnit: "kg", avgCostPaise: 4000, lastCostPaise: 4000 });
  const file = billPdf();
  fake(whatsapp, "downloadMedia", async (id, kind) => {
    assert.equal(kind, "document");
    return { buffer: file, mimeType: "application/pdf" };
  });

  let scanned;
  ai_(
    (req) => {
      // A PDF can't be shown to the chat model: it is told a file came in
      assert.match(req.messages.at(-1).content.at(-1).text, /scan_purchase_bill/);
      return call("scan_purchase_bill", {});
    },
    (req) => {
      scanned = lastToolOutput(req);
      return say_("Bill padh liya. Item 2 (चाय पत्ती 250g) kaunsa product hai? Naya hai to selling price bataiye.");
    }
  );
  const pdfMessage = inbound(OWNER_NUMBER, { id: "wamid.BILL1", type: "document", document: { id: "MEDIA9", mime_type: "application/pdf", filename: "gupta-45.pdf" } });
  await postWebhook(app, "/api/assistant-whatsapp/webhook", pdfMessage);
  await processor.drain();
  assert.equal(scanned.readyToConfirm, false);
  assert.equal(scanned.items[0].match, "Sugar");
  assert.equal(scanned.items[1].match, null);
  assert.ok(scanned.problems.some((p) => /Item 2/.test(p)));
  assert.equal((await Product.findById(sugar._id)).stock, 10); // nothing added yet

  // Meta re-delivers the same message: handled once, no second draft
  const calls = aiRequests.length;
  await postWebhook(app, "/api/assistant-whatsapp/webhook", pdfMessage);
  await processor.drain();
  assert.equal(aiRequests.length, calls);
  assert.equal(await PurchaseBill.countDocuments({ tenantId: shopA.user.id }), 1);

  // The owner answers; the model fixes the draft, then asks to confirm
  ai_(call("edit_purchase_bill", { billId: scanned.billId, items: [{ no: 2, newProductName: "Chai Patti 250g", newProductPrice: 120, newProductUnit: "pack" }] }), (req) => {
    assert.equal(lastToolOutput(req).readyToConfirm, true, JSON.stringify(lastToolOutput(req).problems));
    return call("confirm_purchase", { billId: scanned.billId });
  });
  await say("chai patti naya product hai, 120 me bechna");
  const preview = last();
  assert.match(preview.text, /Purchase bill: Gupta Traders \(new supplier\)/);
  assert.match(preview.text, /1\. Sugar × 50 kg = ₹2,100/);
  assert.match(preview.text, /Chai Patti 250g \(new product\) × 10 pack = ₹900/);
  assert.match(preview.text, /Total ₹3,000 · Paid ₹0 · Udhaar to supplier ₹3,000/);
  assert.deepEqual(preview.buttons.map((b) => b.id.split(":")[0]), ["act", "edit", "act"]);
  assert.equal((await Product.findById(sugar._id)).stock, 10);

  // ✏️ Edit sends the dashboard page; the request stays open
  await tap(preview.buttons[1].id, "✏️ Edit");
  assert.match(last().text, new RegExp(`/dashboard/billing/purchases/${scanned.billId}`));

  await tap(preview.buttons[0].id);
  assert.match(sent.find((m) => /Purchase saved/.test(m.text || "")).text, /PB-\d{6} · Gupta Traders · ₹3,000/);
  assert.equal((await Product.findById(sugar._id)).stock, 60);
  const chai = await Product.findOne({ userId: shopA.user.id, name: "Chai Patti 250g" });
  assert.deepEqual([chai.stock, chai.price, chai.baseUnit], [10, 120, "pack"]);
  assert.equal((await Supplier.findOne({ tenantId: shopA.user.id })).payablePaise, 300000);

  // A second tap does nothing
  await tap(preview.buttons[0].id);
  assert.match(last().text, /pehle hi ho chuka/);
  assert.equal((await Product.findById(sugar._id)).stock, 60);

  // The same PDF again is recognised
  ai_(call("scan_purchase_bill", {}), (req) => {
    assert.equal(lastToolOutput(req).duplicate, true);
    return say_("Ye bill pehle hi entry ho chuka hai.");
  });
  await postWebhook(app, "/api/assistant-whatsapp/webhook", inbound(OWNER_NUMBER, { type: "document", document: { id: "MEDIA10", mime_type: "application/pdf", filename: "again.pdf" } }));
  await processor.drain();
  assert.equal(await PurchaseBill.countDocuments({ tenantId: shopA.user.id }), 1);
});

test("supplier bills: a number that isn't linked can't scan, and one shop can't touch another's draft", async () => {
  const { PurchaseBill } = await purchaseSetup();
  await link(shopA, OWNER_NUMBER);
  fake(whatsapp, "downloadMedia", async () => ({ buffer: billPdf(), mimeType: "application/pdf" }));
  ai_(call("scan_purchase_bill", {}));
  await postWebhook(app, "/api/assistant-whatsapp/webhook", inbound(OTHER_NUMBER, { type: "document", document: { id: "MEDIA11", mime_type: "application/pdf", filename: "x.pdf" } }));
  await processor.drain();
  assert.equal(aiRequests.length, 0);
  assert.equal(await PurchaseBill.countDocuments({ tenantId: shopA.user.id }), 0);

  // Shop B's draft, asked about from shop A's number
  const purchases = require("../src/purchases/purchase.service");
  const other = await purchases.createManual(await purchases.ownerReq(shopB.user.id));
  let output;
  ai_(call("edit_purchase_bill", { billId: String(other.bill._id), billNo: "X1" }), (req) => {
    output = lastToolOutput(req);
    return say_("Nahi mila.");
  });
  await say("bill X1 set karo");
  assert.match(output.error, /nahi mila/i);
  ai_(call("confirm_purchase", { billId: String(other.bill._id) }), (req) => {
    output = lastToolOutput(req);
    return say_("Nahi mila.");
  });
  await say("confirm karo");
  assert.match(output.error, /nahi mila/i);
  assert.equal((await PurchaseBill.findOne({ tenantId: shopB.user.id, _id: other.bill._id })).billNo, null);
});

// ---------- udhaar, pickers, supplier rates, bill to customer (Phase 3) ----------

const daysAgo = (n) => new Date(Date.now() - n * 24 * 3600 * 1000);
async function unpaidOrder(shop, customer, number, total, when) {
  const order = await Order.create({
    userId: shop.user.id,
    customerId: customer._id,
    orderNumber: `${number}-${shop.user.id.slice(-4)}`,
    platform: "store",
    items: [{ name: "Saman", quantity: 1, price: total, total }],
    subtotal: total,
    total,
    status: "delivered",
    paymentStatus: "pending",
    createdAt: when,
  });
  return order;
}

test("udhaar: 'Suresh ne 500 diye' → backend preview → confirm settles the oldest bills first, once", async () => {
  const { CustomerPayment } = require("../src/khata/models");
  await CustomerPayment.deleteMany({});
  await link(shopA, OWNER_NUMBER);
  const suresh = await Customer.create({ userId: shopA.user.id, name: "Suresh", platform: "whatsapp" });
  const o1 = await unpaidOrder(shopA, suresh, "U-1", 300, daysAgo(10));
  const o2 = await unpaidOrder(shopA, suresh, "U-2", 400, daysAgo(2));
  await Order.create({ userId: shopA.user.id, customerId: suresh._id, orderNumber: `P-1-${Date.now()}`, platform: "store", items: [], subtotal: 999, total: 999, paymentStatus: "paid" });

  ai_(call("record_payment", { customerId: String(suresh._id), amount: 500 }));
  await say("Suresh ne 500 diye");
  const preview = last();
  assert.match(preview.text, /Payment from Suresh\nAmount: ₹500 \(Cash\)\nUdhaar before: ₹700/);
  assert.match(preview.text, new RegExp(`Bill ${o1.orderNumber}: ₹300 \\(poora clear\\)`));
  assert.match(preview.text, new RegExp(`Bill ${o2.orderNumber}: ₹200 \\(baaki ₹200\\)`));
  assert.match(preview.text, /Udhaar after: ₹200/);
  assert.equal(await CustomerPayment.countDocuments(), 0, "nothing saved before Confirm");
  assert.equal((await Order.findById(o1._id)).paymentStatus, "pending");

  await tap(preview.buttons[0].id);
  assert.match(sent.find((m) => /jama ho gaye/.test(m.text || "")).text, /₹500 jama ho gaye \(Suresh\)\. Receipt RCV-\d{6}\.\nAb baaki udhaar: ₹200/);
  const [a, b] = await Promise.all([Order.findById(o1._id).lean(), Order.findById(o2._id).lean()]);
  assert.deepEqual([a.paymentStatus, a.amountPaidPaise], ["paid", 30000]);
  assert.deepEqual([b.paymentStatus, b.amountPaidPaise], ["pending", 20000]);
  const payment = await CustomerPayment.findOne({ userId: shopA.user.id }).lean();
  assert.deepEqual([payment.amountPaise, payment.method, payment.source, payment.status], [50000, "CASH", "WHATSAPP", "DONE"]);
  assert.deepEqual(payment.allocations.map((x) => [x.number, x.amountPaise]), [[o1.orderNumber, 30000], [o2.orderNumber, 20000]]);

  // Double tap / re-delivered webhook: no second payment
  await tap(preview.buttons[0].id);
  assert.equal(await CustomerPayment.countDocuments(), 1);
  assert.equal((await Order.findById(o2._id)).amountPaidPaise, 20000);

  // "kiska kitna udhaar baaki hai" and the customer list agree
  let balances, customers;
  ai_(call("udhaar_balances", {}), (req) => {
    balances = lastToolOutput(req);
    return call("list_customers", { sort: "unpaid" });
  }, (req) => {
    customers = lastToolOutput(req);
    return say_("Suresh: ₹200");
  });
  await say("kiska kitna udhaar baaki hai");
  assert.equal(balances.totalOwed, 200);
  assert.deepEqual([balances.customers[0].name, balances.customers[0].owed, balances.customers[0].openBills], ["Suresh", 200, 1]);
  assert.equal(customers.customers[0].unpaid, 200);

  // More than is owed is refused (advances aren't kept yet)
  let output;
  ai_(call("record_payment", { customerId: String(suresh._id), amount: 300 }), (req) => {
    output = lastToolOutput(req);
    return say_("Sirf ₹200 baaki hai.");
  });
  await say("Suresh ne 300 diye");
  assert.match(output.error, /Sirf ₹200 baaki hai/);

  // The bills change between preview and Confirm: nothing is saved
  ai_(call("record_payment", { customerId: String(suresh._id), amount: 100, method: "upi" }));
  await say("Suresh se 100 UPI aaye");
  const stale = last();
  assert.match(stale.text, /₹100 \(UPI\)/);
  await Order.updateOne({ _id: o2._id }, { $set: { amountPaidPaise: 25000 } });
  await tap(stale.buttons[0].id);
  assert.match(sent.find((m) => /Nahi ho paya/.test(m.text || "")).text, /badla hai/);
  assert.equal(await CustomerPayment.countDocuments(), 1);
  assert.equal((await Order.findById(o2._id)).amountPaidPaise, 25000);

  // Another shop's customer: refused
  const other = await Customer.create({ userId: shopB.user.id, name: "Suresh B", platform: "whatsapp" });
  await unpaidOrder(shopB, other, "B-1", 100, daysAgo(1));
  ai_(call("record_payment", { customerId: String(other._id), amount: 50 }), (req) => {
    output = lastToolOutput(req);
    return say_("Nahi mila.");
  });
  await say("Suresh B ne 50 diye");
  assert.match(output.error, /not found/i);
});

test("which one?: two customers named Ramesh → buttons from the shop's records → the pick goes back to the agent, once", async () => {
  await link(shopA, OWNER_NUMBER);
  fake(whatsapp, "sendList", async (to, text, button, rows) => sent.push({ to, text, list: rows, button }));
  const [kumar, gupta] = await Customer.create([
    { userId: shopA.user.id, name: "Ramesh Kumar", phone: "+919800003210", platform: "whatsapp" },
    { userId: shopA.user.id, name: "Ramesh Gupta", platform: "whatsapp" },
  ]);
  const foreign = await Customer.create({ userId: shopB.user.id, name: "Ramesh Other", platform: "whatsapp" });

  ai_(call("ask_owner_to_pick", { kind: "customer", ids: [String(kumar._id), String(gupta._id)], question: "Kaunse Ramesh?" }));
  await say("Ramesh ka udhaar kitna hai");
  const question = last();
  assert.match(question.text, /Kaunse Ramesh\?\n\n1\. Ramesh Kumar \(Phone …3210\)\n2\. Ramesh Gupta \(No phone\)/);
  assert.deepEqual(question.buttons.map((b) => b.title), ["Ramesh Kumar", "Ramesh Gupta", "Inme se koi nahi"]);
  assert.ok(question.buttons.every((b) => /^pick:[a-f0-9]{24}:(\d|none)$/.test(b.id)));

  let picked;
  ai_((req) => {
    picked = req.messages.at(-1).content.at(-1).text;
    return say_("Ramesh Gupta ka udhaar ₹0 hai.");
  });
  await tap(question.buttons[1].id, "Ramesh Gupta");
  assert.match(picked, new RegExp(`Owner picked customer: "Ramesh Gupta" \\(customerId: ${gupta._id}\\)`));

  // Each question is answered once
  await tap(question.buttons[0].id, "Ramesh Kumar");
  assert.match(last().text, /purana/);

  // Three or more (or names that don't fit a button): a list; a typed number picks
  const third = await Customer.create({ userId: shopA.user.id, name: "Ramesh Kirana Wale", platform: "whatsapp" });
  ai_(call("ask_owner_to_pick", { kind: "customer", ids: [String(kumar._id), String(gupta._id), String(third._id), String(foreign._id)], question: "Kaunse Ramesh?" }));
  await say("Ramesh ko bill bhejo");
  const list = last();
  assert.equal(list.list.length, 4, "another shop's customer is left out; plus 'none of these'");
  assert.deepEqual(list.list.map((r) => r.title).slice(0, 3), ["Ramesh Kumar", "Ramesh Gupta", "Ramesh Kirana Wale"]);
  ai_((req) => {
    picked = req.messages.at(-1).content.at(-1).text;
    return say_("ok");
  });
  await say("9");
  assert.match(last().text, /1 se 3 ke beech/);
  await say("3");
  assert.match(picked, new RegExp(`customerId: ${third._id}`));

  // A typed number with no open question is just a message to the agent
  ai_((req) => {
    picked = req.messages.at(-1).content.at(-1).text;
    return say_("2 kya?");
  });
  await say("2");
  assert.equal(picked, "2");

  // Only another shop's ids: refused, nothing sent as options
  let output;
  ai_(call("ask_owner_to_pick", { kind: "customer", ids: [String(foreign._id), String(kumar._id)], question: "Kaunse?" }), (req) => {
    output = lastToolOutput(req);
    return say_("Ramesh Kumar le leta hoon.");
  });
  await say("Ramesh");
  assert.match(output.error, /Only one customer matches \(Ramesh Kumar\)/);
});

test("supplier rates: 'Gupta traders se pichli baar kya rate pe maal liya' answers from confirmed purchase bills of this shop only", async () => {
  const { Supplier, PurchaseBill } = await purchaseSetup();
  const D = require("../src/purchases/domain");
  await link(shopA, OWNER_NUMBER);
  const sugar = await Product.create({ userId: shopA.user.id, name: "Sugar", price: 45, stock: 10, baseUnit: "kg" });
  const [gupta, brothers] = await Supplier.create([
    { tenantId: shopA.user.id, name: "Gupta Traders", nameKey: D.nameKey("Gupta Traders") },
    { tenantId: shopA.user.id, name: "Gupta Brothers", nameKey: D.nameKey("Gupta Brothers") },
  ]);
  const bill = (supplier, billNo, billDate, ratePaise, status = "CONFIRMED", tenantId = shopA.user.id) => ({
    tenantId: new (require("mongoose").Types.ObjectId)(tenantId),
    status,
    source: "MANUAL",
    supplierId: supplier._id,
    supplier: { name: supplier.name },
    billNo,
    billDate,
    totalPaise: ratePaise * 50,
    lines: [{ no: 1, name: "Chini", qty: 50, unit: "kg", ratePaise, amountPaise: ratePaise * 50, status: "MATCHED", productId: sugar._id, unitCostPaise: ratePaise, productUnit: "kg" }],
    createdAt: new Date(),
  });
  await PurchaseBill.collection.insertMany([
    bill(gupta, "G-10", "2026-11-01", 4000),
    bill(gupta, "G-11", "2026-12-01", 4200),
    bill(gupta, "G-12", "2026-12-10", 3000, "DRAFT"),
    bill(brothers, "B-1", "2026-12-12", 3900),
  ]);
  const shopBSupplier = await Supplier.create({ tenantId: shopB.user.id, name: "Gupta Traders", nameKey: D.nameKey("Gupta Traders") });
  await PurchaseBill.collection.insertOne(bill(shopBSupplier, "X-1", "2026-12-13", 100, "CONFIRMED", shopB.user.id));

  let out;
  ai_(call("supplier_purchases", { supplier: "Gupta traders", product: "chini" }), (req) => {
    out = lastToolOutput(req);
    return say_("Pichli baar ₹42/kg.");
  });
  await say("Gupta traders se pichli baar chini kya rate pe li");
  assert.equal(out.supplier, "Gupta Traders");
  assert.deepEqual(out.lastPurchases.map((p) => [p.billNo, p.rate, p.unit]), [["G-11", 42, "kg"], ["G-10", 40, "kg"]], "draft and other suppliers/shops left out");

  // Just "gupta": two suppliers match → the model is told to ask
  ai_(call("supplier_purchases", { supplier: "gupta" }), (req) => {
    out = lastToolOutput(req);
    return say_("Kaunse Gupta?");
  });
  await say("gupta se last maal kab aaya");
  assert.deepEqual(out.multipleSuppliers.map((s) => s.name).sort(), ["Gupta Brothers", "Gupta Traders"]);

  // Another shop's supplier id: refused
  ai_(call("supplier_purchases", { supplierId: String(shopBSupplier._id) }), (req) => {
    out = lastToolOutput(req);
    return say_("Nahi mila.");
  });
  await say("uska last bill");
  assert.match(out.error, /not found/i);
});

test("bill to customer: from the shop's own number as a PDF inside 24 h, as the approved template outside it, only after Confirm", async () => {
  const axios = require("axios");
  await link(shopA, OWNER_NUMBER);
  await User.updateOne({ _id: shopA.user.id }, { $set: { "whatsappConfig.isConnected": true, "whatsappConfig.phoneNumberId": "SHOPNUM1", "whatsappConfig.accessToken": "shop-token" } });
  const rahul = await Customer.create({ userId: shopA.user.id, name: "Rahul", phone: "+91 98000 11111", platform: "whatsapp", platformId: "919800011111" });
  const order = await Order.create({
    userId: shopA.user.id, customerId: rahul._id, orderNumber: `ORD-${Date.now()}-77`, platform: "store",
    items: [{ name: "Blue Shirt", quantity: 1, price: 500, total: 500, costPaise: 30000 }], subtotal: 500, total: 500, paymentStatus: "paid",
  });
  const incoming = await Message.create({ userId: shopA.user.id, customerId: rahul._id, platform: "whatsapp", direction: "incoming", type: "text", content: { text: "bill bhejo" }, status: "received" });

  const graph = [];
  fake(axios, "post", async (url, body, options) => {
    graph.push({ url, body, auth: options?.headers?.Authorization });
    if (url.endsWith("/media")) return { data: { id: "MEDIA-BILL-1" } };
    return { data: { messages: [{ id: `wamid.OUT${graph.length}` }] } };
  });

  ai_(call("send_bill_to_customer", { orderNumber: "77" }));
  await say("Rahul ko bill bhej do");
  const preview = last();
  assert.match(preview.text, /Send bill to customer\nBill ORD-\d+-77: ₹500\nTo: Rahul \(\+919800011111\)\nAs a PDF from your shop's WhatsApp number/);
  assert.equal(graph.length, 0, "nothing sent before Confirm");

  await tap(preview.buttons[0].id);
  assert.deepEqual(graph.map((g) => g.url.replace(/^.*\/(SHOPNUM1\/\w+)$/, "$1")), ["SHOPNUM1/media", "SHOPNUM1/messages"]);
  assert.ok(graph.every((g) => g.auth === "Bearer shop-token"), "the shop's own token, not the assistant's");
  const doc = graph[1].body;
  assert.deepEqual([doc.to, doc.type, doc.document.id, doc.document.filename], ["919800011111", "document", "MEDIA-BILL-1", `bill-${order.orderNumber}.pdf`]);
  const inbox = await Message.findOne({ userId: shopA.user.id, customerId: rahul._id, direction: "outgoing" }).lean();
  assert.deepEqual([inbox.type, inbox.status, inbox.content.mediaId], ["document", "sent", "MEDIA-BILL-1"]);
  assert.match(sent.find((m) => /WhatsApp par bhej diya/.test(m.text || "")).text, /Rahul ko/);

  // 2 days since Rahul wrote: no template set up → explained, nothing prepared
  await Message.collection.updateOne({ _id: incoming._id }, { $set: { createdAt: daysAgo(2) } });
  let output;
  ai_(call("send_bill_to_customer", { orderNumber: "77" }), (req) => {
    output = lastToolOutput(req);
    return say_("24 ghante ho gaye; PDF aapko bhej deta hoon.");
  });
  await say("Rahul ko bill bhejo");
  assert.match(output.error, /24 ghante/);
  assert.equal(graph.length, 2);

  // With the shop's approved template: the PDF goes as its document header
  process.env.WHATSAPP_BILL_TEMPLATE = "converzi_bill";
  restores.push(() => delete process.env.WHATSAPP_BILL_TEMPLATE);
  ai_(call("send_bill_to_customer", { customerId: String(rahul._id) }));
  await say("Rahul ko bill bhejo");
  assert.match(last().text, /approved bill template/);
  await tap(last().buttons[0].id);
  const t = graph.at(-1).body;
  assert.equal(t.type, "template");
  assert.equal(t.template.name, "converzi_bill");
  assert.deepEqual(t.template.components[0], { type: "header", parameters: [{ type: "document", document: { id: "MEDIA-BILL-1", filename: `bill-${order.orderNumber}.pdf` } }] });
  assert.deepEqual(t.template.components[1].parameters.map((p) => p.text).filter((x) => x !== "Rahul").slice(1), [order.orderNumber, "Rs. 500.00"]);
});

test("khata on WhatsApp: statement with running balance; reminders show the exact message and go out only after Confirm, once", async () => {
  const axios = require("axios");
  const { PaymentReminder } = require("../src/khata/models");
  await PaymentReminder.deleteMany({});
  process.env.PUBLIC_BASE_URL = "https://api.example.com";
  process.env.KHATA_LINK_SECRET = "test-secret";
  restores.push(() => {
    delete process.env.PUBLIC_BASE_URL;
    delete process.env.KHATA_LINK_SECRET;
  });
  await link(shopA, OWNER_NUMBER);
  await User.updateOne(
    { _id: shopA.user.id },
    { $set: { "businessInfo.upiId": "shopa@okaxis", "whatsappConfig.isConnected": true, "whatsappConfig.phoneNumberId": "SHOPNUM1", "whatsappConfig.accessToken": "shop-token" } }
  );
  const [suresh, mohan, nophone] = await Customer.create([
    { userId: shopA.user.id, name: "Suresh", phone: "+919811100001", platform: "whatsapp", platformId: "919811100001" },
    { userId: shopA.user.id, name: "Mohan", phone: "+919811100002", platform: "whatsapp", platformId: "919811100002" },
    { userId: shopA.user.id, name: "Bina Number", platform: "whatsapp" },
  ]);
  await unpaidOrder(shopA, suresh, "S-1", 300, daysAgo(40));
  await unpaidOrder(shopA, suresh, "S-2", 200, daysAgo(3));
  await unpaidOrder(shopA, mohan, "M-1", 150, daysAgo(35));
  await unpaidOrder(shopA, nophone, "N-1", 90, daysAgo(31));
  for (const c of [suresh, mohan]) await Message.create({ userId: shopA.user.id, customerId: c._id, platform: "whatsapp", direction: "incoming", type: "text", content: { text: "hi" }, status: "received" });
  const graph = [];
  fake(axios, "post", async (url, body) => {
    graph.push({ url, body });
    return { data: { messages: [{ id: `wamid.K${graph.length}` }] } };
  });

  // "Suresh ka hisaab"
  let khataOut;
  ai_(call("udhaar_balances", { customerId: String(suresh._id) }), (req) => {
    khataOut = lastToolOutput(req);
    return say_("Suresh: ₹500 baaki.");
  });
  await say("Suresh ka hisaab dikhao");
  assert.deepEqual(khataOut.statement.map((e) => [e.debit, e.balance]), [[300, 300], [200, 500]]);

  // One customer: the exact message is shown; nothing goes out before Confirm
  ai_(call("send_payment_reminder", { customerIds: [String(suresh._id)] }));
  await say("Suresh ko payment reminder bhejo");
  const preview = last();
  assert.match(preview.text, /To: Suresh \(\+919811100001\)/);
  assert.match(preview.text, /Namaste Suresh ji[\s\S]*₹500 baaki hai \(2 bill[\s\S]*https:\/\/api\.example\.com\/api\/khata\/pay\/[\s\S]*UPI ID: shopa@okaxis/);
  assert.equal(graph.length, 0);
  await tap(preview.buttons[0].id);
  assert.equal(graph.length, 1);
  assert.equal(graph[0].body.to, "919811100001");
  assert.match(sent.find((m) => /Reminder bhej diya/.test(m.text || "")).text, /Suresh/);
  await tap(preview.buttons[0].id);
  assert.equal(graph.length, 1, "double tap sends nothing more");

  // Everyone 30+ days behind: Suresh already reminded today, no number for one
  ai_(call("send_payment_reminder", { all: true, minDays: 30 }));
  await say("jinka 30 din se baaki hai sabko yaad dilao");
  const bulk = last();
  assert.match(bulk.text, /To: Mohan \(\+919811100002\)[\s\S]*₹150 baaki hai/, "only one is ready, so its exact message is shown");
  assert.match(bulk.text, /Skipped: [^\n]*Suresh \(Suresh ko aaj reminder pehle hi[^\n]*Bina Number \(Bina Number ka WhatsApp number saved nahi/);
  await tap(bulk.buttons[0].id);
  assert.deepEqual(graph.map((g) => g.body.to), ["919811100001", "919811100002"]);
  assert.equal(await PaymentReminder.countDocuments({ userId: shopA.user.id, status: "SENT" }), 2);

  // Another shop's customer: refused before anything is shown
  const other = await Customer.create({ userId: shopB.user.id, name: "X", platform: "whatsapp" });
  let output;
  ai_(call("send_payment_reminder", { customerIds: [String(other._id)] }), (req) => {
    output = lastToolOutput(req);
    return say_("Nahi mila.");
  });
  await say("X ko reminder");
  assert.match(output.error, /weren't found/);
});

test("launch: reminders without the shop's business number come back as wa.me links the owner taps to send", async () => {
  const { PaymentReminder } = require("../src/khata/models");
  await PaymentReminder.deleteMany({});
  process.env.PUBLIC_BASE_URL = "https://api.example.com";
  process.env.KHATA_LINK_SECRET = "test-secret";
  restores.push(() => {
    delete process.env.PUBLIC_BASE_URL;
    delete process.env.KHATA_LINK_SECRET;
  });
  await link(shopA, OWNER_NUMBER);
  await User.updateOne({ _id: shopA.user.id }, { $set: { "businessInfo.upiId": "shopa@okaxis", "whatsappConfig.isConnected": false } });
  const [raju, nophone] = await Customer.create([
    { userId: shopA.user.id, name: "Raju", phone: "9811100009", platform: "whatsapp" },
    { userId: shopA.user.id, name: "No Phone", platform: "whatsapp" },
  ]);
  await unpaidOrder(shopA, raju, "RJ-1", 420, daysAgo(5));
  await unpaidOrder(shopA, nophone, "NP-1", 60, daysAgo(5));

  let output;
  ai_(call("send_payment_reminder", { customerIds: [String(raju._id), String(nophone._id)] }), (req) => {
    output = lastToolOutput(req);
    return say_("Link kholiye, message taiyaar milega.");
  });
  await say("Raju aur No Phone ko reminder bhejo");
  assert.match(output.error, /1\. Raju \(₹420\): https:\/\/wa\.me\/919811100009\?text=Namaste%20Raju%20ji/);
  assert.match(decodeURIComponent(output.error.match(/text=(\S+)/)[1]), /₹420 baaki hai[\s\S]*https:\/\/api\.example\.com\/api\/khata\/pay\//);
  assert.match(output.error, /Not possible for: No Phone/);
  assert.equal(await PaymentReminder.countDocuments({}), 0, "nothing recorded as sent");
});

// ---------- reports ----------

test("reports: sales summary counts only paid orders, and profit only with cost prices", async () => {
  await link(shopA, OWNER_NUMBER);
  const customer = await Customer.create({ userId: shopA.user.id, name: "C", platform: "whatsapp" });
  const shirt = await Product.create({ userId: shopA.user.id, name: "Blue Shirt", price: 500, stock: 10, costPrice: 300 });
  await Order.create([
    { userId: shopA.user.id, customerId: customer._id, orderNumber: "O-1", platform: "whatsapp", items: [{ productId: shirt._id, name: "Blue Shirt", quantity: 2, price: 500, total: 1000 }], subtotal: 1000, total: 1000, paymentStatus: "paid" },
    { userId: shopA.user.id, customerId: customer._id, orderNumber: "O-2", platform: "whatsapp", items: [{ name: "Loose item", quantity: 1, price: 200, total: 200 }], subtotal: 200, total: 200, paymentStatus: "paid" },
    { userId: shopA.user.id, customerId: customer._id, orderNumber: "O-3", platform: "whatsapp", items: [{ name: "Unpaid", quantity: 1, price: 900, total: 900 }], subtotal: 900, total: 900 },
  ]);
  let summary;
  ai_(call("sales_summary", { period: "today" }), (req) => {
    summary = lastToolOutput(req);
    return say_("ok");
  });
  await say("aaj ka revenue aur profit?");
  assert.equal(summary.revenue, 1200);
  assert.equal(summary.profit.grossProfit, 400);
  assert.equal(summary.profit.coveragePct, 83);

  ai_(call("send_report_pdf", { report: "low_stock" }), say_("Report bhej di."));
  await say("low stock report bhejo");
  assert.ok(sent.some((m) => m.document === "low-stock-report.pdf" && m.pdf === "%PDF"));
});

// ---------- separation from the customer inbox ----------

test("the shared WhatsApp webhook hands the Assistant number's messages to the assistant only", async () => {
  await link(shopA, OWNER_NUMBER);
  ai_(say_("Namaste!"));
  const res = await postWebhook(app, "/api/whatsapp/webhook", inbound(OWNER_NUMBER, { type: "text", text: { body: "hi" } }));
  assert.equal(res.status, 200);
  await processor.drain();
  assert.equal(last().text, "Namaste!");
  assert.equal(await Message.countDocuments(), 0, "not in the customer inbox");
  assert.equal(await Customer.countDocuments(), 0, "no customer created");
});

test("billing: with EMI & Billing approved, a bill is a GST tax invoice from the real checkout", async () => {
  // A shop whose EMI & Billing the Super Admin approved (it gets a store)
  const root = await registerUser(app, { name: "Platform", email: `root-${Date.now()}@example.com` });
  await User.updateOne({ _id: root.user.id }, { role: "admin" });
  const shopC = await registerUser(app, { businessName: "GST Shop" });
  const emi = (token, method, url, body) => request(app)[method](`/api/emi${url}`).set("Authorization", `Bearer ${token}`).send(body);
  await emi(shopC.token, "get", "/me");
  const approved = await emi(root.token, "patch", `/super/tenants/${shopC.user.id}`, { status: "ACTIVE" });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal((await emi(shopC.token, "get", "/me")).status, 200);

  await link(shopC, OTHER_NUMBER);
  const customer = await Customer.create({ userId: shopC.user.id, name: "Rahul", phone: "+919800022222", platform: "whatsapp" });
  const shirt = await Product.create({ userId: shopC.user.id, name: "Blue Shirt", price: 1180, gstRatePct: 18, stock: 5 });

  ai_(call("create_bill", { customerId: String(customer._id), items: [{ productId: String(shirt._id), quantity: 1 }], paymentMethod: "upi" }));
  await say("Rahul ka bill, 1 blue shirt, UPI", OTHER_NUMBER);
  const question = last();
  assert.match(question.text, /Taxable ₹1,000 \+ GST ₹180 \(included\)/);
  assert.match(question.text, /Type: GST tax invoice/);

  await say("haan", OTHER_NUMBER);
  const { Invoice } = require("../src/emi/models/sales");
  const invoices = await Invoice.find({ tenantId: shopC.user.id });
  assert.equal(invoices.length, 1);
  assert.equal(invoices[0].grossTotal, 118000);
  assert.equal((await Product.findById(shirt._id)).stock, 4);
  assert.match(sent.find((m) => m.text?.startsWith("✅ Bill"))?.text || "", /₹1,180/);
  assert.ok(sent.some((m) => m.document?.startsWith("bill-")), "bill PDF sent");
});

// ---------- launch checks: new customers, walk-ins, GST shop, bill terms ----------

// A shop with EMI & Billing open (no approval needed any more)
async function gstShop(name) {
  const shop = await registerUser(app, { businessName: name });
  const emi = (method, url, body) => request(app)[method](`/api/emi${url}`).set("Authorization", `Bearer ${shop.token}`).send(body);
  const me = await emi("get", "/me");
  assert.equal(me.status, 200, "billing opens on the first visit, no approval");
  assert.equal(me.body.data.tenant.status, "ACTIVE");
  return { shop, emi };
}

// What the tool said back to the AI after a failed prepare
const toolErrorOf = (holder) => (req) => {
  holder.output = lastToolOutput(req);
  return say_(holder.output?.error || "ok");
};

test("launch: GST shop, new customer → one confirm makes the customer and a GST invoice that carries the shop's terms", async () => {
  const { shop, emi } = await gstShop("Terms GST Shop");
  const terms = "Goods once sold will not be taken back.\nSubject to Indore jurisdiction.";
  assert.equal((await emi("put", "/tenant", { invoiceTerms: terms })).status, 200);
  assert.equal((await emi("put", "/tenant", { invoiceTerms: "x".repeat(1001) })).status, 400, "terms over 1000 characters are refused");
  await link(shop, OTHER_NUMBER);
  const shirt = await Product.create({ userId: shop.user.id, name: "Blue Shirt", price: 1180, gstRatePct: 18, stock: 5 });

  ai_(call("create_bill", { newCustomer: { name: "Anil Sharma", phone: "9800033333" }, items: [{ productId: String(shirt._id), quantity: 1 }], paymentMethod: "upi" }));
  await say("Anil Sharma 9800033333 ka bill 1 blue shirt UPI", OTHER_NUMBER);
  const question = last();
  assert.match(question.text, /New customer: will be saved with this bill/);
  assert.match(question.text, /Taxable ₹1,000 \+ GST ₹180 \(included\)/);
  assert.equal(await Customer.countDocuments({ userId: shop.user.id }), 0);

  await say("haan", OTHER_NUMBER);
  const { Invoice } = require("../src/emi/models/sales");
  const anil = await Customer.findOne({ userId: shop.user.id, name: "Anil Sharma" });
  assert.ok(anil, "customer saved on confirm");
  const invoice = await Invoice.findOne({ tenantId: shop.user.id }).lean();
  assert.equal(String(invoice.customerId), String(anil._id));
  assert.equal(invoice.grossTotal, 118000);
  assert.equal(invoice.seller.terms, terms, "terms are snapshotted on the invoice");
  assert.equal((await Product.findById(shirt._id)).stock, 4);

  // The PDF route works for it (fonts load, terms render)
  const pdf = await emi("get", `/invoices/${invoice._id}/pdf`);
  assert.equal(pdf.status, 200);
});

test("launch: walk-in bills reuse one walk-in customer; an exact saved name is reused, not copied", async () => {
  await link(shopA, OWNER_NUMBER);
  const atta = await Product.create({ userId: shopA.user.id, name: "Atta 5kg", price: 250, stock: 20 });
  const mohan = await Customer.create({ userId: shopA.user.id, name: "Mohan Lal", phone: "+919811122222", platform: "whatsapp" });

  for (let i = 0; i < 2; i++) {
    ai_(call("create_bill", { newCustomer: { name: "Walk-in customer" }, items: [{ productId: String(atta._id), quantity: 1 }] }));
    await say("1 atta");
    await tap(last().buttons[0].id);
  }
  assert.equal(await Customer.countDocuments({ userId: shopA.user.id, name: "Walk-in customer" }), 1);
  assert.equal(await Order.countDocuments({ userId: shopA.user.id }), 2);

  ai_(call("create_bill", { newCustomer: { name: "mohan lal" }, items: [{ productId: String(atta._id), quantity: 2 }] }));
  await say("mohan lal ko 2 atta");
  assert.doesNotMatch(last().text, /New customer/);
  assert.match(last().text, /Customer: Mohan Lal/);
  await tap(last().buttons[0].id);
  assert.equal(await Customer.countDocuments({ userId: shopA.user.id, name: /mohan/i }), 1);
  assert.equal(await Order.countDocuments({ customerId: mohan._id }), 1);
});

test("launch: cancel, bad phone, short stock and a missing customer never save a customer or a bill", async () => {
  await link(shopA, OWNER_NUMBER);
  const oil = await Product.create({ userId: shopA.user.id, name: "Sarson Tel", price: 160, stock: 2 });

  // Cancel
  ai_(call("create_bill", { newCustomer: { name: "Cancel Wala", phone: "9811100000" }, items: [{ productId: String(oil._id), quantity: 1 }] }));
  await say("cancel wala 1 tel");
  const cancelBtn = last().buttons.find((b) => b.id.endsWith(":no"));
  await tap(cancelBtn.id, "❌ Cancel");

  // Bad phone
  const bad = {};
  ai_(call("create_bill", { newCustomer: { name: "Bad Phone", phone: "12345" }, items: [{ productId: String(oil._id), quantity: 1 }] }), toolErrorOf(bad));
  await say("bad phone 12345 1 tel");
  assert.match(bad.output.error, /sahi phone number nahi/);

  // More than in stock
  const short = {};
  ai_(call("create_bill", { newCustomer: { name: "Bada Order" }, items: [{ productId: String(oil._id), quantity: 5 }] }), toolErrorOf(short));
  await say("bada order 5 tel");
  assert.match(short.output.error, /Only 2 .*Sarson Tel in stock/);

  // Neither a customer id nor a new customer
  const none = {};
  ai_(call("create_bill", { items: [{ productId: String(oil._id), quantity: 1 }] }), toolErrorOf(none));
  await say("1 tel");
  assert.ok(none.output.error, "refused without a customer");

  assert.equal(await Customer.countDocuments({ userId: shopA.user.id }), 0);
  assert.equal(await Order.countDocuments({ userId: shopA.user.id }), 0);
  assert.equal((await Product.findById(oil._id)).stock, 2);
});

test("launch: update_shop_details changes bill terms, address and UPI only after Confirm; refuses terms before Billing is set up", async () => {
  // shopA never opened Billing: terms are refused, nothing changes
  await link(shopA, OWNER_NUMBER);
  const refused = {};
  ai_(call("update_shop_details", { termsAction: "add", terms: ["Maal wapas nahi hoga"] }), toolErrorOf(refused));
  await say("bill pe likh do maal wapas nahi hoga");
  assert.match(refused.output.error, /Open Billing once/);

  const { shop } = await gstShop("Details Shop");
  await link(shop, OTHER_NUMBER);
  const { Tenant, Store } = require("../src/emi/models/platform");

  ai_(call("update_shop_details", { termsAction: "add", terms: ["Maal wapas nahi hoga", "Udhaar 30 din mein"], address: "Sadar Bazar, Indore", upiId: "divshop@okaxis" }));
  await say("bill pe likh do maal wapas nahi hoga, udhaar 30 din mein; address Sadar Bazar Indore; upi divshop@okaxis", OTHER_NUMBER);
  const question = last();
  assert.match(question.text, /1\. Maal wapas nahi hoga\n2\. Udhaar 30 din mein/);
  assert.match(question.text, /UPI ID: — → divshop@okaxis/);
  assert.equal((await Tenant.findById(shop.user.id)).invoiceTerms, undefined, "nothing changes before Confirm");

  await say("haan", OTHER_NUMBER);
  const tenant = await Tenant.findById(shop.user.id).lean();
  assert.equal(tenant.invoiceTerms, "Maal wapas nahi hoga\nUdhaar 30 din mein");
  assert.equal(tenant.address, "Sadar Bazar, Indore");
  assert.equal((await Store.findOne({ tenantId: shop.user.id })).address, "Sadar Bazar, Indore", "the store printing the address follows");
  assert.equal((await User.findById(shop.user.id)).businessInfo.upiId, "divshop@okaxis");

  // Asking for what's already there is a no-op
  const same = {};
  ai_(call("update_shop_details", { termsAction: "add", terms: ["Maal wapas nahi hoga"] }), toolErrorOf(same));
  await say("bill pe likh do maal wapas nahi hoga", OTHER_NUMBER);
  assert.match(same.output.error, /Nothing to change/);

  // Bad UPI is refused by the schema
  const badUpi = {};
  ai_(call("update_shop_details", { upiId: "not-a-upi" }), toolErrorOf(badUpi));
  await say("upi not-a-upi", OTHER_NUMBER);
  assert.ok(badUpi.output.error);

  // Clear
  ai_(call("update_shop_details", { termsAction: "clear" }));
  await say("saari terms hata do", OTHER_NUMBER);
  assert.match(last().text, /Terms: remove all/);
  await say("haan", OTHER_NUMBER);
  assert.equal((await Tenant.findById(shop.user.id)).invoiceTerms, "");
});

test("WhatsApp: return some items, cancel a bill, pay a supplier, record an expense — each shown first, done once on Confirm", async () => {
  const { shop, emi } = await gstShop("Money Tools Shop");
  // After a confirm the assistant may add a line of its own; look at the last few
  const saidRecently = (re) => assert.ok(sent.slice(-3).some((m) => re.test(m.text || "")), `${re} not in ${JSON.stringify(sent.slice(-3).map((m) => m.text))}`);
  await models.AssistantConnection.deleteMany({ whatsappNumber: OTHER_NUMBER });
  await link(shop, OTHER_NUMBER);
  const { Invoice } = require("../src/emi/models/sales");
  const { Supplier } = require("../src/purchases/models");
  const { Expense } = require("../src/expenses/models");
  const tid = shop.user.id;
  const cooker = await Product.create({ userId: tid, name: "Pressure Cooker", price: 1180, gstRatePct: 18, stock: 10, costPrice: 600 });
  const mohan = await Customer.create({ userId: tid, name: "Mohan", phone: "+919800044444", platform: "whatsapp" });
  const store = (await emi("get", "/me")).body.data.stores[0];
  const sale = await request(app)
    .post(`/api/emi/stores/${store._id}/checkout`)
    .set("Authorization", `Bearer ${shop.token}`)
    .set("Idempotency-Key", "wa-money-1")
    .send({ customerId: String(mohan._id), items: [{ productId: String(cooker._id), qty: 3 }], payments: [], finance: { type: "CREDIT" } });
  assert.equal(sale.status, 201, JSON.stringify(sale.body));
  assert.equal((await Product.findById(cooker._id)).stock, 7);

  // "Mohan ne 1 cooker wapas kiya": the bill and money shown, nothing changes yet
  ai_(call("return_items", { customerId: String(mohan._id), items: [{ name: "cooker", qty: 1 }] }));
  await say("Mohan ne 1 cooker wapas kiya", OTHER_NUMBER);
  let preview = last();
  assert.match(preview.text, /Return on bill .*Mohan/);
  assert.match(preview.text, /Pressure Cooker × 1: ₹1,180/);
  assert.match(preview.text, /Udhaar se kam: ₹1,180/);
  assert.equal((await Product.findById(cooker._id)).stock, 7);
  await tap(preview.buttons[0].id, "✅ Confirm", OTHER_NUMBER);
  saidRecently(/Return .*-R1 ho gaya: ₹1,180/);
  let invoice = await Invoice.findOne({ tenantId: tid, _id: sale.body.data.invoiceId }).lean();
  assert.deepEqual([invoice.balanceDue, invoice.returnedTotal], [236000, 118000]);
  assert.equal((await Product.findById(cooker._id)).stock, 8);

  // An item not on the bill: explained, nothing shown to confirm
  const held = {};
  ai_(call("return_items", { customerId: String(mohan._id), items: [{ name: "kadhai" }] }), toolErrorOf(held));
  await say("Mohan ki kadhai wapas", OTHER_NUMBER);
  assert.match(held.output.error, /"kadhai" is not on bill/);

  // "abhi wala bill cancel karo": the shop's latest bill
  ai_(call("cancel_bill", { last: true, reason: "Galat bill" }));
  await say("last bill cancel karo", OTHER_NUMBER);
  preview = last();
  assert.match(preview.text, /Cancel bill .*Mohan/);
  assert.match(preview.text, /Pressure Cooker × 2/);
  await tap(preview.buttons[0].id, "✅ Confirm", OTHER_NUMBER);
  saidRecently(/cancel ho gaya/);
  invoice = await Invoice.findOne({ tenantId: tid, _id: sale.body.data.invoiceId }).lean();
  assert.equal(invoice.status, "CANCELLED");
  assert.equal((await Product.findById(cooker._id)).stock, 10, "all stock back, not double");
  // Cancelling it again: explained
  ai_(call("cancel_bill", { billNumber: invoice.invoiceNo }), toolErrorOf(held));
  await say(`${invoice.invoiceNo} cancel`, OTHER_NUMBER);
  assert.match(held.output.error, /pehle hi cancel/);

  // "Gupta ko 1000 UPI kiye"
  const gupta = await Supplier.create({ tenantId: tid, name: "Gupta Traders", nameKey: "gupta traders", payablePaise: 300000 });
  ai_(call("pay_supplier", { supplier: "Gupta", amount: 1000, method: "upi" }));
  await say("Gupta ko 1000 UPI kiye", OTHER_NUMBER);
  preview = last();
  assert.match(preview.text, /Payment to Gupta Traders[\s\S]*₹1,000 \(UPI\)[\s\S]*Owed before: ₹3,000[\s\S]*Owed after: ₹2,000/);
  await tap(preview.buttons[0].id, "✅ Confirm", OTHER_NUMBER);
  saidRecently(/Gupta Traders ko ₹1,000 diye[\s\S]*baaki: ₹2,000/);
  assert.equal((await Supplier.findOne({ tenantId: tid, _id: gupta._id })).payablePaise, 200000);
  ai_(call("pay_supplier", { supplier: "Gupta", amount: 5000 }), toolErrorOf(held));
  await say("Gupta ko 5000 diye", OTHER_NUMBER);
  assert.match(held.output.error, /sirf ₹2,000 dena baaki/);

  // "aaj 1200 bijli ka bill diya"
  ai_(call("add_expense", { amount: 1200, category: "ELECTRICITY" }));
  await say("aaj 1200 bijli ka bill diya", OTHER_NUMBER);
  preview = last();
  assert.match(preview.text, /Electricity: ₹1,200 \(Cash\)/);
  assert.equal(await Expense.countDocuments({ tenantId: tid }), 0);
  await tap(preview.buttons[0].id, "✅ Confirm", OTHER_NUMBER);
  assert.equal(await Expense.countDocuments({ tenantId: tid }), 1);
  saidRecently(/Kharcha likh liya/);
});
