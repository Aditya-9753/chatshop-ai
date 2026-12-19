// Adds demo shop data (products, customers, orders, inbox chats) to ONE
// existing account, for testing the dashboard and the WhatsApp Assistant.
// Safe to re-run: it only adds what is missing and never deletes anything.
//
//   node seed-demo-user.js owner@example.com
//
// Refuses to run against a non-local database unless --force is given.
const mongoose = require("mongoose");
require("dotenv").config();

const User = require("./src/models/User.model");
const Customer = require("./src/models/Customer.model");
const Product = require("./src/models/Product.model");
const Order = require("./src/models/Order.model");
const Message = require("./src/models/Message.model");
const Conversation = require("./src/models/Conversation.model");

const uri = process.env.MONGODB_URI || "";
const local = /mongodb(\+srv)?:\/\/(localhost|127\.0\.0\.1)/.test(uri);
const email = (process.argv.slice(2).find((a) => !a.startsWith("--")) || "").trim().toLowerCase();

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (d, hour = 12) => {
  const t = new Date(Date.now() - d * DAY);
  t.setHours(hour, (d * 7) % 60, 0, 0);
  return t;
};

const PRODUCTS = [
  { name: "Redmi Note 13 Pro", category: "Mobiles", price: 23999, costPrice: 20500, stock: 12, hsn: "8517", gstRatePct: 18, sku: "MOB-RN13P" },
  { name: "Samsung Galaxy A55", category: "Mobiles", price: 36999, costPrice: 32000, stock: 6, hsn: "8517", gstRatePct: 18, sku: "MOB-A55" },
  { name: "iPhone 15 128GB", category: "Mobiles", price: 69900, costPrice: 63500, stock: 3, hsn: "8517", gstRatePct: 18, sku: "MOB-IP15" },
  { name: "boAt Airdopes 141", category: "Audio", price: 1299, costPrice: 850, stock: 40, hsn: "8518", gstRatePct: 18, sku: "AUD-AD141" },
  { name: "JBL Flip 6 Speaker", category: "Audio", price: 9999, costPrice: 8200, stock: 2, hsn: "8518", gstRatePct: 18, sku: "AUD-FLIP6" },
  { name: "Mi 20000mAh Power Bank", category: "Accessories", price: 2199, costPrice: 1600, stock: 25, hsn: "8507", gstRatePct: 18, sku: "ACC-PB20K" },
  { name: "Type-C Fast Charger 33W", category: "Accessories", price: 799, costPrice: 420, stock: 60, hsn: "8504", gstRatePct: 18, sku: "ACC-CHG33" },
  { name: "Tempered Glass (Universal)", category: "Accessories", price: 199, costPrice: 60, stock: 150, hsn: "7007", gstRatePct: 18, sku: "ACC-TG" },
  { name: "Silicone Back Cover", category: "Accessories", price: 299, costPrice: 90, stock: 0, hsn: "3926", gstRatePct: 18, sku: "ACC-COVER" },
  { name: "Noise ColorFit Smartwatch", category: "Wearables", price: 2999, costPrice: 2100, stock: 8, hsn: "8517", gstRatePct: 18, sku: "WR-NCF" },
];

const CUSTOMERS = [
  { name: "Rahul Verma", phone: "+919876544441", email: "rahul.demo@example.com", platform: "whatsapp", leadStatus: "won" },
  { name: "Sneha Reddy", phone: "+919876544442", platform: "whatsapp", leadStatus: "won" },
  { name: "Vikas Singh", phone: "+919876544443", platform: "instagram", leadStatus: "qualified" },
  { name: "Anjali Gupta", phone: "+919876544444", platform: "whatsapp", leadStatus: "contacted" },
  { name: "Karan Mehta", phone: "+919876544445", platform: "whatsapp", leadStatus: "won" },
  { name: "Pooja Yadav", phone: "+919876544446", platform: "facebook", leadStatus: "new" },
  { name: "Mohit Jain", phone: "+919876544447", platform: "whatsapp", leadStatus: "won" },
  { name: "Sunita Devi", phone: "+919876544448", platform: "whatsapp", leadStatus: "new" },
];

// [customer index, days ago, [[product index, qty], ...], status, paymentStatus, paymentMethod]
const ORDERS = [
  [0, 0, [[0, 1], [7, 1]], "confirmed", "paid", "upi"],
  [4, 0, [[3, 2]], "pending", "pending", "cod"],
  [6, 1, [[6, 2], [7, 2]], "delivered", "paid", "upi"],
  [1, 2, [[1, 1]], "shipped", "paid", "razorpay"],
  [2, 3, [[5, 1]], "delivered", "paid", "upi"],
  [3, 4, [[9, 1]], "processing", "pending", "cod"],
  [0, 6, [[3, 1], [6, 1]], "delivered", "paid", "upi"],
  [5, 8, [[4, 1]], "delivered", "paid", "razorpay"],
  [6, 10, [[2, 1]], "delivered", "paid", "emi"],
  [7, 12, [[7, 3]], "cancelled", "refunded", "upi"],
  [1, 15, [[0, 1], [8, 1]], "delivered", "paid", "cod"],
  [4, 18, [[5, 2]], "delivered", "paid", "upi"],
  [2, 22, [[9, 1], [3, 1]], "delivered", "paid", "razorpay"],
  [3, 27, [[1, 1]], "delivered", "paid", "emi"],
  [0, 35, [[6, 3]], "delivered", "paid", "cod"],
  [7, 45, [[3, 1]], "delivered", "paid", "upi"],
];

const CHATS = [
  {
    customer: 0, platform: "whatsapp", status: "open", unread: 0,
    messages: [
      ["incoming", 0, 10, "Hi, Redmi Note 13 Pro stock me hai?"],
      ["outgoing", 0, 10, "Haan ji, available hai. ₹23,999. Order kar du?"],
      ["incoming", 0, 11, "Haan, ek bhej do. Tempered glass bhi add kar dena."],
      ["outgoing", 0, 11, "Done! Order confirm ho gaya. UPI se payment receive ho gaya 🙏"],
    ],
  },
  {
    customer: 4, platform: "whatsapp", status: "open", unread: 2,
    messages: [
      ["incoming", 0, 15, "boAt Airdopes 141 ke 2 piece chahiye"],
      ["incoming", 0, 15, "Cash on delivery milega?"],
    ],
  },
  {
    customer: 2, platform: "instagram", status: "open", unread: 1,
    messages: [
      ["incoming", 1, 18, "Do you have JBL Flip 6 in blue?"],
      ["outgoing", 1, 18, "Yes! Only 2 left in stock. ₹9,999."],
      ["incoming", 1, 19, "Can you hold one for me till Sunday?"],
    ],
  },
  {
    customer: 5, platform: "facebook", status: "open", unread: 1,
    messages: [["incoming", 2, 12, "iPhone 15 pe EMI option hai kya?"]],
  },
];

async function findOrCreate(Model, filter, data) {
  const existing = await Model.findOne(filter);
  if (existing) return [existing, false];
  return [await Model.create({ ...filter, ...data }), true];
}

async function run() {
  if (!email) throw new Error("Usage: node seed-demo-user.js owner@example.com");
  if (!local && !process.argv.includes("--force")) {
    throw new Error("MONGODB_URI is not a local database. Use --force only for a staging copy.");
  }
  await mongoose.connect(uri);

  const owner = await User.findOne({ email });
  if (!owner) throw new Error(`No account with email ${email}`);
  const userId = owner._id;
  console.log(`🌱 Seeding demo data for ${owner.name} <${email}> (${userId})`);

  const products = [];
  let n = 0;
  for (const p of PRODUCTS) {
    const [doc, created] = await findOrCreate(Product, { userId, name: p.name }, { ...p, description: `${p.name} (demo)` });
    products.push(doc);
    if (created) n++;
  }
  console.log(`   Products: ${n} added, ${products.length - n} already existed`);

  const customers = [];
  n = 0;
  for (const c of CUSTOMERS) {
    const [doc, created] = await findOrCreate(Customer, { userId, phone: c.phone }, c);
    customers.push(doc);
    if (created) n++;
  }
  console.log(`   Customers: ${n} added, ${customers.length - n} already existed`);

  // Order numbers are tied to the user and the row, so a re-run finds them
  const suffix = String(userId).slice(-6).toUpperCase();
  n = 0;
  for (const [i, [ci, ago, lines, status, paymentStatus, paymentMethod]] of ORDERS.entries()) {
    const orderNumber = `DEMO-${suffix}-${String(i + 1).padStart(3, "0")}`;
    if (await Order.exists({ orderNumber })) continue;
    const items = lines.map(([pi, quantity]) => ({
      productId: products[pi]._id,
      name: products[pi].name,
      quantity,
      price: products[pi].price,
      total: products[pi].price * quantity,
    }));
    const subtotal = items.reduce((s, it) => s + it.total, 0);
    const createdAt = daysAgo(ago, 10 + (i % 8));
    const customer = customers[ci];
    // Prices are GST-inclusive, as on a shop counter
    await Order.create({
      userId, customerId: customer._id, orderNumber, platform: customer.platform, items,
      subtotal, total: subtotal, taxType: "none", status, paymentStatus, paymentMethod,
      shippingAddress: { name: customer.name, phone: customer.phone, city: "Indore", state: "Madhya Pradesh", pincode: "452001" },
      createdAt, updatedAt: createdAt,
    });
    n++;
  }
  console.log(`   Orders: ${n} added, ${ORDERS.length - n} already existed`);

  // Customer totals from their non-cancelled orders
  for (const c of customers) {
    const orders = await Order.find({ userId, customerId: c._id, status: { $ne: "cancelled" } }).select("total createdAt");
    const totalSpent = orders.reduce((s, o) => s + o.total, 0);
    const last = orders.map((o) => o.createdAt).sort((a, b) => b - a)[0];
    await Customer.updateOne({ _id: c._id }, { $set: { totalOrders: orders.length, totalSpent, ...(last && { lastMessageDate: last }) } });
  }

  n = 0;
  for (const chat of CHATS) {
    const customer = customers[chat.customer];
    if (await Conversation.exists({ userId, customerId: customer._id, platform: chat.platform })) continue;
    const msgs = chat.messages.map(([direction, ago, hour, text], k) => ({
      direction, text, createdAt: new Date(daysAgo(ago, hour).getTime() + k * 60 * 1000),
    }));
    const last = msgs[msgs.length - 1];
    const conv = await Conversation.create({
      userId, customerId: customer._id, platform: chat.platform, status: chat.status, unreadCount: chat.unread,
      lastMessage: { content: last.text, type: "text", timestamp: last.createdAt, direction: last.direction },
    });
    await Message.insertMany(msgs.map((m) => ({
      conversationId: conv._id, customerId: customer._id, userId, platform: chat.platform,
      direction: m.direction, content: { text: m.text }, createdAt: m.createdAt,
      status: m.direction === "incoming" ? "received" : "read",
    })));
    n++;
  }
  console.log(`   Conversations: ${n} added, ${CHATS.length - n} already existed`);

  // Dashboard counters
  const [totalCustomers, totalOrders, revenue, totalMessages] = await Promise.all([
    Customer.countDocuments({ userId }),
    Order.countDocuments({ userId }),
    Order.aggregate([{ $match: { userId, paymentStatus: "paid" } }, { $group: { _id: null, sum: { $sum: "$total" } } }]),
    Message.countDocuments({ userId }),
  ]);
  await User.updateOne({ _id: userId }, {
    $set: { "stats.totalCustomers": totalCustomers, "stats.totalOrders": totalOrders, "stats.totalRevenue": revenue[0]?.sum || 0, "stats.totalMessages": totalMessages },
  });

  console.log("✅ Done");
}

run()
  .then(() => mongoose.disconnect())
  .catch(async (error) => {
    console.error("❌", error.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
