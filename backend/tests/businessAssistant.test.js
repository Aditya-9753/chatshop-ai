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
const tap = async (buttonId, title = "✅ Confirm") => {
  await postWebhook(app, "/api/assistant-whatsapp/webhook", inbound(OWNER_NUMBER, { type: "interactive", interactive: { type: "button_reply", button_reply: { id: buttonId, title } } }));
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
