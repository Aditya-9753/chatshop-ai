const mongoose = require("mongoose");
const { z } = require("zod");
const Product = require("../models/Product.model");
const Customer = require("../models/Customer.model");
const Order = require("../models/Order.model");
const User = require("../models/User.model");
const reportService = require("../services/report.service");
const businessService = require("../services/business.service");
const productService = require("../services/product.service");
const customerService = require("../services/customer.service");
const orderService = require("../services/order.service");
const { REVENUE_MATCH, ORDER_MATCH } = require("../utils/revenue");
const { prepareBill, createBill, fmt } = require("./billing");
const pricing = require("../pricing/pricing.service");
const stockService = require("../inventory/stock.service");
const { allowsDecimal, qtyProblem } = require("../inventory/units");
const pdf = require("./pdf");
const { PURCHASE_TOOLS, PURCHASE_EXECUTORS } = require("./purchaseTools");
const { SHOP_TOOLS, SHOP_EXECUTORS } = require("./shopTools");
const { MONEY_TOOLS, MONEY_EXECUTORS } = require("./moneyTools");

// The only things the AI can do. Every tool:
//  - runs for ctx.userId (the shop the verified WhatsApp number belongs to);
//    ids the model passes are re-checked against that shop
//  - validates its input with zod (never trusts the model's arguments)
//  - belongs to a group the owner can switch off in Settings
//
// kind "read"  → runs straight away
// kind "write" → prepare() returns an exact plan; nothing changes until the
//                owner confirms, then EXECUTORS[actionType] runs it once
// kind "high"  → never runs from WhatsApp; the owner is sent to the dashboard

const LOW_STOCK = 5;
const TZ_OFFSET_MIN = 330; // India Standard Time
const DAY = 24 * 3600 * 1000;

const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), "Invalid id");
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

class ToolError extends Error {}

// ---------- helpers ----------

// What each customer really bought, from the orders themselves (the counters
// stored on Customer can lag behind). Cancelled orders don't count; "paid" is
// what has been paid. Map of customerId → { orders, purchased, paid, lastOrder }
async function purchaseTotals(userId, customerIds) {
  const match = { userId: new mongoose.Types.ObjectId(String(userId)), customerId: { $ne: null }, ...ORDER_MATCH };
  if (customerIds) match.customerId = { $in: customerIds.map((id) => new mongoose.Types.ObjectId(String(id))) };
  const rows = await Order.aggregate([
    { $match: match },
    {
      $group: {
        _id: "$customerId",
        orders: { $sum: 1 },
        purchased: { $sum: "$total" },
        // Part payments on an unpaid bill (udhaar) count as paid
        paid: { $sum: { $cond: [{ $eq: ["$paymentStatus", REVENUE_MATCH.paymentStatus] }, "$total", { $divide: [{ $ifNull: ["$amountPaidPaise", 0] }, 100] }] } },
        lastOrder: { $max: "$createdAt" },
      },
    },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
}

const customerView = (c, totals) => {
  const t = totals.get(String(c._id));
  return {
    id: String(c._id),
    name: c.name,
    phone: c.phone || null,
    channel: c.platform || null,
    orders: t?.orders || 0,
    totalPurchased: Math.round((t?.purchased || 0) * 100) / 100,
    unpaid: Math.round(((t?.purchased || 0) - (t?.paid || 0)) * 100) / 100,
    lastOrder: t?.lastOrder ? istDate(t.lastOrder) : null,
  };
};

// Prices in rupees per base unit. This chat is the owner's own, so the
// purchase cost is included (never put it in anything sent to a customer)
const productView = (p) => {
  const cost = pricing.costPerBasePaise(p);
  return {
    id: String(p._id),
    name: p.name,
    stock: p.stock || 0,
    unit: p.baseUnit || "pc",
    packs: (p.units || []).map((u) => `${u.name} = ${u.factor} ${p.baseUnit || "pc"}`),
    price: p.price,
    wholesalePrice: Number.isInteger(p.wholesalePricePaise) ? p.wholesalePricePaise / 100 : null,
    purchaseCost: cost === null ? null : cost / 100,
    sku: p.sku || null,
    category: p.category || null,
    active: p.isActive !== false,
  };
};

// A stock number the owner gave, checked against the product's unit
function checkStockNumber(product, n) {
  if (n === 0) return;
  const problem = qtyProblem(Math.abs(n), { decimal: allowsDecimal(product) });
  if (problem) throw new ToolError(`${product.name}: ${problem}.`);
}

async function ownProduct(userId, productId) {
  const product = await Product.findOne({ _id: productId, userId });
  if (!product) throw new ToolError("Product not found in this shop. Search for it first.");
  return product;
}

async function ownCustomer(userId, customerId) {
  const customer = await Customer.findOne({ _id: customerId, userId });
  if (!customer) throw new ToolError("Customer not found in this shop. Search for them first.");
  return customer;
}

// Products whose name contains every word of the query (any order),
// best matches first
async function searchProducts(userId, query, limit = 8) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter((w) => w.length > 1).slice(0, 5);
  const filter = { userId };
  if (words.length) filter.$and = words.map((w) => ({ $or: [{ name: new RegExp(escapeRegex(w.replace(/s$/, "")), "i") }, { sku: new RegExp(`^${escapeRegex(w)}`, "i") }] }));
  const found = await Product.find(filter).sort({ isActive: -1, name: 1 }).limit(50).lean();
  const q = String(query || "").toLowerCase().trim();
  const score = (p) => (p.name.toLowerCase() === q ? 0 : p.name.toLowerCase().startsWith(q) ? 1 : 2);
  return found.sort((a, b) => score(a) - score(b)).slice(0, limit);
}

// Start of a day in IST, as a UTC Date
const istDayStart = (ms) => {
  const shifted = ms + TZ_OFFSET_MIN * 60000;
  return new Date(shifted - (shifted % DAY) - TZ_OFFSET_MIN * 60000);
};
const istDate = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

const PERIODS = ["today", "yesterday", "this_week", "last_7_days", "this_month", "last_month", "last_30_days", "custom"];

function periodRange(period, from, to) {
  const now = Date.now();
  const today = istDayStart(now);
  const istNow = new Date(now + TZ_OFFSET_MIN * 60000);
  const monthStart = (y, m) => new Date(Date.UTC(y, m, 1) - TZ_OFFSET_MIN * 60000);
  switch (period) {
    case "yesterday":
      return { start: new Date(today - DAY), end: today, label: `Yesterday (${istDate(today - DAY)})` };
    case "this_week": {
      const dow = (istNow.getUTCDay() + 6) % 7; // Monday = 0
      return { start: new Date(today - dow * DAY), end: new Date(now), label: "This week" };
    }
    case "last_7_days":
      return { start: new Date(today - 6 * DAY), end: new Date(now), label: "Last 7 days" };
    case "last_30_days":
      return { start: new Date(today - 29 * DAY), end: new Date(now), label: "Last 30 days" };
    case "this_month":
      return { start: monthStart(istNow.getUTCFullYear(), istNow.getUTCMonth()), end: new Date(now), label: istNow.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }) };
    case "last_month": {
      const start = monthStart(istNow.getUTCFullYear(), istNow.getUTCMonth() - 1);
      const end = monthStart(istNow.getUTCFullYear(), istNow.getUTCMonth());
      return { start, end, label: new Date(start.getTime() + TZ_OFFSET_MIN * 60000).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }) };
    }
    case "custom": {
      const parse = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) ? new Date(`${s}T00:00:00+05:30`) : null);
      const start = parse(from);
      const endDay = parse(to) || start;
      if (!start || !endDay || endDay < start) throw new ToolError("Give dates as YYYY-MM-DD (from ≤ to).");
      if (endDay - start > 366 * DAY) throw new ToolError("Pick a range of at most one year.");
      return { start, end: new Date(endDay.getTime() + DAY), label: `${istDate(start)} – ${istDate(endDay)}` };
    }
    default:
      return { start: today, end: new Date(now), label: `Today (${istDate(today)})` };
  }
}

// Revenue, orders and (where cost prices are known) profit for a period
async function salesFor(userId, period, from, to) {
  const { start, end, label } = periodRange(period, from, to);
  const report = await reportService.report(userId, { start: start.toISOString(), end: end.toISOString(), tz: "Asia/Kolkata" });
  // Gross profit (shared with the dashboard's Reports): paid bills only here,
  // like the revenue the assistant reports
  const p = await businessService.profitFor(userId, { start, end, match: REVENUE_MATCH });
  const profit = { itemRevenue: p.salesWithoutGst, costedRevenue: p.costedSales, cost: p.cost, legacyRevenue: p.legacySales };
  const coverage = p.salesWithoutGst ? p.costedSales / p.salesWithoutGst : 0;
  const spent = await require("../expenses/expense.service").totalFor(userId, { start, end });
  const expenses = Math.round(spent.totalPaise) / 100;
  const grossProfit = Math.round((profit.costedRevenue - profit.cost) * 100) / 100;

  return {
    period: label,
    revenue: report.kpis.revenue.current,
    previousPeriodRevenue: report.kpis.revenue.previous,
    orders: report.kpis.orders.current,
    averageOrderValue: Math.round(report.kpis.averageOrderValue.current * 100) / 100,
    newCustomers: report.kpis.newCustomers.current,
    topProducts: report.topProducts.map((p) => ({ name: p.name, quantity: p.quantity, revenue: p.revenue })),
    profit:
      coverage > 0
        ? {
            grossProfit,
            expenses,
            netProfit: Math.round((grossProfit - expenses) * 100) / 100,
            basedOnSalesWorth: Math.round(profit.costedRevenue * 100) / 100,
            coveragePct: Math.round(coverage * 100),
            note: [
              coverage < 1 ? "Only items with a cost price are counted; add cost prices to products for full profit." : null,
              "Net profit = gross profit − shop expenses recorded for the period (rent, salary, bijli…).",
              "GST bills count their value without GST.",
              profit.legacyRevenue > 0 ? "Bills from before cost tracking use today's cost price." : null,
            ]
              .filter(Boolean)
              .join(" "),
          }
        : { expenses, note: "No cost prices recorded, so profit can't be calculated. Add each product's cost price to see profit." },
    expensesByCategory: spent.byCategory.map((c) => ({ category: c.label, amount: Math.round(c.totalPaise) / 100 })),
    note: "Revenue counts paid orders, excluding cancelled ones.",
  };
}

const shopInfo = async (userId) => {
  const user = await User.findById(userId).select("name phone businessInfo").lean();
  const info = user?.businessInfo || {};
  return { name: info.businessName || user?.name, address: info.address, phone: info.businessPhone || user?.phone, gstNumber: info.gstNumber };
};

// The shop details printed on bills: the billing shop (Tenant) when there is
// one, else the profile. Terms are one point per line.
async function billDetails(userId) {
  const { Tenant } = require("../emi/models/platform");
  const [user, tenant] = await Promise.all([User.findById(userId).select("name phone businessInfo").lean(), Tenant.findById(userId).lean()]);
  const info = user?.businessInfo || {};
  return {
    shopName: tenant?.name || info.businessName || user?.name || "",
    address: tenant?.address ?? info.address ?? "",
    phone: tenant?.phone || info.businessPhone || user?.phone || "",
    upiId: info.upiId || "",
    terms: String(tenant?.invoiceTerms || "").split("\n").map((t) => t.trim()).filter(Boolean),
  };
}

const UPI_ID = /^[\w.-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;
const SHOP_FIELDS = { shopName: "Shop name", address: "Address", phone: "Phone", upiId: "UPI ID" };

const attach = (ctx, buffer, fileName, caption) => ctx.attachments.push({ buffer, fileName, caption });

// ---------- tools ----------

const TOOLS = [
  // ----- inventory (read) -----
  {
    name: "search_products",
    group: "inventory",
    kind: "read",
    description: "Find products by name or SKU (partial names are fine, e.g. 'blue shirt'). Returns ids, stock and prices. Use before any product update.",
    parameters: { type: "object", properties: { query: { type: "string", description: "Product name or SKU" } }, required: ["query"] },
    schema: z.object({ query: z.string().trim().min(1).max(80) }),
    run: async (ctx, { query }) => {
      const products = await searchProducts(ctx.userId, query);
      return { matches: products.map(productView), note: products.length ? undefined : "No product matched. Ask the owner for the exact name." };
    },
  },
  {
    name: "list_products",
    group: "inventory",
    kind: "read",
    description: "List the shop's products with stock and price (up to 50, active first). Use for 'saare products', 'stock summary'.",
    parameters: { type: "object", properties: { category: { type: "string" } } },
    schema: z.object({ category: z.string().trim().max(60).optional() }),
    run: async (ctx, { category }) => {
      const filter = { userId: ctx.userId, isActive: true, ...(category && { category: new RegExp(`^${escapeRegex(category)}$`, "i") }) };
      const [products, total, totalUnits] = await Promise.all([
        Product.find(filter).sort({ name: 1 }).limit(50).lean(),
        Product.countDocuments(filter),
        Product.aggregate([{ $match: { userId: new mongoose.Types.ObjectId(String(ctx.userId)), isActive: true } }, { $group: { _id: null, units: { $sum: "$stock" } } }]),
      ]);
      return { totalProducts: total, totalUnitsInStock: totalUnits[0]?.units || 0, lowStockThreshold: LOW_STOCK, products: products.map(productView), truncated: total > products.length };
    },
  },
  {
    name: "low_stock_products",
    group: "inventory",
    kind: "read",
    description: "Products at or below the low-stock level (default 5 units), including out of stock.",
    parameters: { type: "object", properties: { threshold: { type: "integer", description: "Units, default 5" } } },
    schema: z.object({ threshold: z.number().int().min(0).max(10000).optional() }),
    run: async (ctx, { threshold = LOW_STOCK }) => {
      const products = await Product.find({ userId: ctx.userId, isActive: true, stock: { $lte: threshold } }).sort({ stock: 1 }).limit(50).lean();
      return { threshold, count: products.length, products: products.map(productView) };
    },
  },

  // ----- inventory (write) -----
  {
    name: "update_stock",
    group: "inventory",
    kind: "write",
    description: "Change one product's stock: set it to newStock, or add/subtract with change (e.g. +10 when goods arrive). Needs the product id from search_products.",
    parameters: {
      type: "object",
      properties: {
        productId: { type: "string" },
        newStock: { type: "number", description: "Set stock to this number, in the product's unit (decimals for kg/litre)" },
        change: { type: "number", description: "Add (positive) or remove (negative), in the product's unit" },
      },
      required: ["productId"],
    },
    schema: z
      .object({ productId: objectId, newStock: z.number().min(0).max(1000000).optional(), change: z.number().min(-1000000).max(1000000).optional() })
      .refine((a) => (a.newStock === undefined) !== (a.change === undefined), "Give either newStock or change"),
    prepare: async (ctx, { productId, newStock, change }) => {
      const product = await ownProduct(ctx.userId, productId);
      if (product.serialized) throw new ToolError(`${product.name} is counted by IMEI/serial number; add or sell units in EMI & Billing → Stock.`);
      const from = product.stock || 0;
      checkStockNumber(product, newStock !== undefined ? newStock : change);
      const to = Math.round((newStock !== undefined ? newStock : from + change) * 1000) / 1000;
      if (to < 0) throw new ToolError(`Stock can't go below 0 (current stock is ${from}).`);
      if (to === from) throw new ToolError(`${product.name} already has ${from} in stock.`);
      const unit = product.baseUnit && product.baseUnit !== "pc" ? ` ${product.baseUnit}` : "";
      return {
        actionType: "update_stock",
        payload: { productId: String(product._id), name: product.name, from, to },
        summary: `📦 ${product.name}\nCurrent stock: ${from}${unit}\nNew stock: ${to}${unit}`,
      };
    },
  },
  {
    name: "bulk_update_stock",
    group: "inventory",
    kind: "write",
    description:
      "Update stock for several products at once, e.g. from a handwritten stock list photo. Each line: productId with newStock or change. Up to 25 lines; put products you couldn't match in unmatched.",
    parameters: {
      type: "object",
      properties: {
        lines: {
          type: "array",
          items: { type: "object", properties: { productId: { type: "string" }, newStock: { type: "number" }, change: { type: "number" } }, required: ["productId"] },
        },
        unmatched: { type: "array", items: { type: "string" }, description: "Names from the list that matched no product" },
      },
      required: ["lines"],
    },
    schema: z.object({
      lines: z
        .array(z.object({ productId: objectId, newStock: z.number().min(0).max(1000000).optional(), change: z.number().min(-1000000).max(1000000).optional() }))
        .min(1)
        .max(25, "Up to 25 products at a time from WhatsApp; use the dashboard for bigger changes."),
      unmatched: z.array(z.string().max(80)).max(50).optional(),
    }),
    prepare: async (ctx, { lines, unmatched = [] }) => {
      const ids = [...new Set(lines.map((l) => l.productId))];
      if (ids.length !== lines.length) throw new ToolError("Each product can appear only once.");
      const products = await Product.find({ _id: { $in: ids }, userId: ctx.userId });
      if (products.length !== ids.length) throw new ToolError("Some products weren't found in this shop. Search for them first.");
      const byId = new Map(products.map((p) => [String(p._id), p]));
      const changes = lines.map((l) => {
        const p = byId.get(l.productId);
        if (p.serialized) throw new ToolError(`${p.name} is counted by IMEI/serial number; use the dashboard.`);
        if ((l.newStock === undefined) === (l.change === undefined)) throw new ToolError(`For ${p.name} give either newStock or change.`);
        const from = p.stock || 0;
        checkStockNumber(p, l.newStock !== undefined ? l.newStock : l.change);
        const to = Math.round((l.newStock !== undefined ? l.newStock : from + l.change) * 1000) / 1000;
        if (to < 0) throw new ToolError(`${p.name}: stock can't go below 0.`);
        return { productId: String(p._id), name: p.name, from, to };
      });
      return {
        actionType: "bulk_update_stock",
        payload: { changes },
        summary: [
          `📦 Stock update for ${changes.length} product${changes.length === 1 ? "" : "s"}:`,
          ...changes.map((c, i) => `${i + 1}. ${c.name}: ${c.from} → ${c.to}`),
          unmatched.length ? `\nNot found (skipped): ${unmatched.join(", ")}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    },
  },
  {
    name: "update_price",
    group: "inventory",
    kind: "write",
    description: "Change a product's selling price (in rupees). Needs the product id.",
    parameters: { type: "object", properties: { productId: { type: "string" }, newPrice: { type: "number" } }, required: ["productId", "newPrice"] },
    schema: z.object({ productId: objectId, newPrice: z.number().positive().max(10000000) }),
    prepare: async (ctx, { productId, newPrice }) => {
      const product = await ownProduct(ctx.userId, productId);
      const to = Math.round(newPrice * 100) / 100;
      if (to === product.price) throw new ToolError(`${product.name} already costs ${fmt(to)}.`);
      return {
        actionType: "update_price",
        payload: { productId: String(product._id), name: product.name, from: product.price, to },
        summary: `💰 ${product.name}\nCurrent price: ${fmt(product.price)}\nNew price: ${fmt(to)}`,
      };
    },
  },
  {
    name: "add_product",
    group: "inventory",
    kind: "write",
    description:
      "Add a new product. name, price (selling price) and stock MUST come from the owner; never guess them. category/sku/costPrice/description are optional (from the owner or clearly visible in a photo).",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        price: { type: "number", description: "Selling price in rupees, as told by the owner" },
        stock: { type: "number", description: "Opening stock, as told by the owner, in `unit`" },
        unit: { type: "string", enum: ["pc", "kg", "g", "l", "ml", "m", "dozen", "pack", "box"], description: "Unit stock and price are counted in (default pc; kg for loose sugar/rice, l for oil)" },
        costPrice: { type: "number", description: "Purchase price per unit, if the owner said it" },
        category: { type: "string" },
        sku: { type: "string" },
        description: { type: "string" },
      },
      required: ["name", "price", "stock"],
    },
    schema: z.object({
      name: z.string().trim().min(2).max(120),
      price: z.number().positive().max(10000000),
      stock: z.number().min(0).max(1000000),
      unit: z.enum(["pc", "kg", "g", "l", "ml", "m", "dozen", "pack", "box"]).optional(),
      costPrice: z.number().min(0).max(10000000).optional(),
      category: z.string().trim().max(60).optional(),
      sku: z.string().trim().max(40).optional(),
      description: z.string().trim().max(500).optional(),
    }),
    prepare: async (ctx, data) => {
      const existing = await Product.findOne({ userId: ctx.userId, name: new RegExp(`^${escapeRegex(data.name)}$`, "i") });
      if (existing) throw new ToolError(`A product named "${existing.name}" already exists (stock ${existing.stock || 0}). Update its stock instead?`);
      if (data.sku && (await Product.exists({ userId: ctx.userId, sku: data.sku }))) throw new ToolError(`SKU ${data.sku} is already used by another product.`);
      checkStockNumber({ name: data.name, baseUnit: data.unit || "pc" }, data.stock);
      return {
        actionType: "add_product",
        payload: data,
        summary: [
          "🆕 New product",
          `Name: ${data.name}`,
          data.category && `Category: ${data.category}`,
          `Selling price: ${fmt(data.price)}${data.unit && data.unit !== "pc" ? ` per ${data.unit}` : ""}`,
          data.costPrice !== undefined && `Purchase price: ${fmt(data.costPrice)}`,
          `Stock: ${data.stock}${data.unit ? ` ${data.unit}` : ""}`,
          data.sku && `SKU: ${data.sku}`,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    },
  },
  {
    name: "delete_product",
    group: "inventory",
    kind: "high",
    description: "Delete a product. Not allowed from WhatsApp; explains how to do it in the dashboard.",
    parameters: { type: "object", properties: { productId: { type: "string" } } },
    schema: z.object({ productId: z.string().optional() }),
  },

  // ----- sales / reports (read) -----
  {
    name: "sales_summary",
    group: "sales",
    kind: "read",
    description: `Revenue, orders, average order value, top products and profit (when cost prices exist) for a period: ${PERIODS.join(", ")}. For custom give from/to as YYYY-MM-DD.`,
    parameters: {
      type: "object",
      properties: { period: { type: "string", enum: PERIODS }, from: { type: "string" }, to: { type: "string" } },
      required: ["period"],
    },
    schema: z.object({ period: z.enum(PERIODS), from: z.string().optional(), to: z.string().optional() }),
    run: (ctx, { period, from, to }) => salesFor(ctx.userId, period, from, to),
  },
  {
    name: "pending_payments",
    group: "sales",
    kind: "read",
    description: "Orders not paid yet (excluding cancelled): count, total due and the biggest ones.",
    parameters: { type: "object", properties: {} },
    schema: z.object({}),
    run: async (ctx) => {
      const filter = { userId: ctx.userId, paymentStatus: "pending", status: { $ne: "cancelled" } };
      const [orders, totals] = await Promise.all([
        Order.find(filter).populate("customerId", "name phone").sort({ total: -1 }).limit(10).lean(),
        Order.aggregate([
          { $match: { ...filter, userId: new mongoose.Types.ObjectId(String(ctx.userId)) } },
          { $group: { _id: null, count: { $sum: 1 }, due: { $sum: { $subtract: ["$total", { $divide: [{ $ifNull: ["$amountPaidPaise", 0] }, 100] }] } } } },
        ]),
      ]);
      return {
        count: totals[0]?.count || 0,
        totalDue: Math.round((totals[0]?.due || 0) * 100) / 100,
        largest: orders.map((o) => ({ orderNumber: o.orderNumber, customer: o.customerId?.name, total: o.total, paidSoFar: (o.amountPaidPaise || 0) / 100, date: istDate(o.createdAt) })),
        note: "For udhaar per customer (including pay-later invoices) use udhaar_balances.",
      };
    },
  },
  {
    name: "business_summary",
    group: "reports",
    kind: "read",
    description: "Today's snapshot: sales, orders, pending orders, unpaid orders, low stock and unanswered customer chats.",
    parameters: { type: "object", properties: {} },
    schema: z.object({}),
    run: async (ctx) => {
      const uid = ctx.userId;
      const [today, pendingOrders, unpaid, lowStock, products] = await Promise.all([
        salesFor(uid, "today"),
        Order.countDocuments({ userId: uid, status: "pending" }),
        Order.countDocuments({ userId: uid, paymentStatus: "pending", status: { $ne: "cancelled" } }),
        Product.countDocuments({ userId: uid, isActive: true, stock: { $lte: LOW_STOCK } }),
        Product.countDocuments({ userId: uid, isActive: true }),
      ]);
      return { today: { revenue: today.revenue, orders: today.orders, topProducts: today.topProducts.slice(0, 3) }, pendingOrders, unpaidOrders: unpaid, lowStockProducts: lowStock, activeProducts: products };
    },
  },
  {
    name: "send_report_pdf",
    group: "reports",
    kind: "read",
    description: "Make a PDF report and send it on WhatsApp: report = sales (needs a period), low_stock or inventory.",
    parameters: {
      type: "object",
      properties: { report: { type: "string", enum: ["sales", "low_stock", "inventory"] }, period: { type: "string", enum: PERIODS }, from: { type: "string" }, to: { type: "string" } },
      required: ["report"],
    },
    schema: z.object({ report: z.enum(["sales", "low_stock", "inventory"]), period: z.enum(PERIODS).optional(), from: z.string().optional(), to: z.string().optional() }),
    run: async (ctx, { report, period = "today", from, to }) => {
      const shop = await shopInfo(ctx.userId);
      let doc;
      let fileName;
      if (report === "sales") {
        const s = await salesFor(ctx.userId, period, from, to);
        doc = {
          title: "Sales report",
          period: s.period,
          summary: [
            ["Revenue", pdf.money(s.revenue)],
            ["Orders", s.orders],
            ["Average order", pdf.money(s.averageOrderValue)],
            ["New customers", s.newCustomers],
            ...(s.profit.grossProfit !== undefined ? [["Gross profit", `${pdf.money(s.profit.grossProfit)} (on ${s.profit.coveragePct}% of sales with cost prices)`]] : []),
          ],
          sections: [
            {
              title: "Top products",
              columns: [{ label: "Product", width: 260 }, { label: "Qty", width: 80, align: "right" }, { label: "Revenue", width: 150, align: "right" }],
              rows: s.topProducts.map((p) => [p.name, p.quantity, pdf.money(p.revenue)]),
              note: [s.note, s.profit.note].filter(Boolean).join(" "),
            },
          ],
        };
        fileName = `sales-report-${period}.pdf`;
      } else {
        const filter = { userId: ctx.userId, isActive: true, ...(report === "low_stock" && { stock: { $lte: LOW_STOCK } }) };
        const products = await Product.find(filter).sort(report === "low_stock" ? { stock: 1 } : { name: 1 }).limit(500).lean();
        doc = {
          title: report === "low_stock" ? "Low stock report" : "Inventory report",
          period: `As of ${istDate(new Date())}`,
          summary: [["Products", products.length], ["Units in stock", products.reduce((s, p) => s + (p.stock || 0), 0)]],
          sections: [
            {
              title: report === "low_stock" ? `Products with ${LOW_STOCK} or fewer units` : "All products",
              columns: [{ label: "Product", width: 230 }, { label: "SKU", width: 90 }, { label: "Stock", width: 70, align: "right" }, { label: "Price", width: 110, align: "right" }],
              rows: products.map((p) => [p.name, p.sku || "", p.stock || 0, pdf.money(p.price)]),
            },
          ],
        };
        fileName = `${report === "low_stock" ? "low-stock" : "inventory"}-report.pdf`;
      }
      attach(ctx, await pdf.reportPdf(doc, shop), fileName, doc.title);
      return { sent: true, fileName, summary: doc.summary.map(([k, v]) => `${k}: ${v}`) };
    },
  },

  // ----- orders -----
  {
    name: "list_orders",
    group: "orders",
    kind: "read",
    description: "Recent orders, optionally by status (pending, confirmed, processing, shipped, delivered, cancelled).",
    parameters: { type: "object", properties: { status: { type: "string", enum: ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled"] } } },
    schema: z.object({ status: z.enum(["pending", "confirmed", "processing", "shipped", "delivered", "cancelled"]).optional() }),
    run: async (ctx, { status }) => {
      const filter = { userId: ctx.userId, ...(status && { status }) };
      const [orders, count] = await Promise.all([Order.find(filter).populate("customerId", "name").sort({ createdAt: -1 }).limit(15).lean(), Order.countDocuments(filter)]);
      return {
        count,
        orders: orders.map((o) => ({ id: String(o._id), orderNumber: o.orderNumber, customer: o.customerId?.name, total: o.total, status: o.status, payment: o.paymentStatus, date: istDate(o.createdAt) })),
      };
    },
  },
  {
    name: "find_order",
    group: "orders",
    kind: "read",
    description: "Look up an order by its number or the last digits of it (e.g. '102'), or a customer's latest orders by customerId.",
    parameters: { type: "object", properties: { orderNumber: { type: "string" }, customerId: { type: "string" } } },
    schema: z.object({ orderNumber: z.string().trim().max(60).optional(), customerId: objectId.optional() }).refine((a) => a.orderNumber || a.customerId, "Give orderNumber or customerId"),
    run: async (ctx, { orderNumber, customerId }) => {
      const filter = { userId: ctx.userId };
      if (orderNumber) filter.orderNumber = new RegExp(`${escapeRegex(orderNumber.replace(/^#/, ""))}$`, "i");
      if (customerId) filter.customerId = customerId;
      const orders = await Order.find(filter).populate("customerId", "name phone").sort({ createdAt: -1 }).limit(5).lean();
      return {
        orders: orders.map((o) => ({
          id: String(o._id),
          orderNumber: o.orderNumber,
          customer: o.customerId?.name,
          items: o.items.map((i) => `${i.name} × ${i.quantity}`),
          total: o.total,
          status: o.status,
          payment: o.paymentStatus,
          date: istDate(o.createdAt),
        })),
      };
    },
  },
  {
    name: "update_order_status",
    group: "orders",
    kind: "write",
    description: "Change an order's status and/or payment status. Needs the order id from list_orders/find_order.",
    parameters: {
      type: "object",
      properties: {
        orderId: { type: "string" },
        status: { type: "string", enum: ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled"] },
        paymentStatus: { type: "string", enum: ["pending", "paid"] },
      },
      required: ["orderId"],
    },
    schema: z
      .object({ orderId: objectId, status: z.enum(["pending", "confirmed", "processing", "shipped", "delivered", "cancelled"]).optional(), paymentStatus: z.enum(["pending", "paid"]).optional() })
      .refine((a) => a.status || a.paymentStatus, "Give a status or paymentStatus"),
    prepare: async (ctx, { orderId, status, paymentStatus }) => {
      const order = await Order.findOne({ _id: orderId, userId: ctx.userId }).populate("customerId", "name");
      if (!order) throw new ToolError("Order not found in this shop.");
      if (order.invoiceId && (status === "cancelled" || paymentStatus)) throw new ToolError("This order has a GST invoice: cancel or change its payment from EMI & Billing → Invoices in the dashboard.");
      const lines = [`🛒 Order ${order.orderNumber} (${order.customerId?.name || "customer"}, ${fmt(order.total)})`];
      if (status && status !== order.status) lines.push(`Status: ${order.status} → ${status}`);
      if (paymentStatus && paymentStatus !== order.paymentStatus) lines.push(`Payment: ${order.paymentStatus} → ${paymentStatus}`);
      if (lines.length === 1) throw new ToolError("Nothing would change for this order.");
      return { actionType: "update_order_status", payload: { orderId: String(order._id), orderNumber: order.orderNumber, from: { status: order.status, paymentStatus: order.paymentStatus }, to: { status, paymentStatus } }, summary: lines.join("\n") };
    },
  },

  // ----- customers -----
  {
    name: "search_customers",
    group: "customers",
    kind: "read",
    description: "Find customers by name or phone number (part of a name works). Returns ids, phone, orders and how much each has bought (from real orders).",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    schema: z.object({ query: z.string().trim().min(1).max(80) }),
    run: async (ctx, { query }) => {
      const digits = query.replace(/\D/g, "");
      // Every word must match, in any order ("rohan goyal", "goyal rohan")
      const words = query.replace(/[+\d]/g, " ").split(/\s+/).filter((w) => w.length > 1);
      const or = [];
      if (words.length) or.push({ $and: words.map((w) => ({ name: new RegExp(escapeRegex(w), "i") })) });
      if (digits.length >= 4) or.push({ phone: new RegExp(digits.slice(-10).split("").map(escapeRegex).join("\\D*")) });
      if (!or.length) return { matches: [] };
      const customers = await Customer.find({ userId: ctx.userId, $or: or }).sort({ updatedAt: -1 }).limit(10).lean();
      const totals = await purchaseTotals(ctx.userId, customers.map((c) => c._id));
      return { matches: customers.map((c) => customerView(c, totals)) };
    },
  },
  {
    name: "list_customers",
    group: "customers",
    kind: "read",
    description:
      "All customers with how much each has bought (from real orders): use it for 'all customers', 'top customers', 'who bought the most', 'who hasn't paid'. sort: top_buyers (default), recent, unpaid, name. onlyBuyers: only customers with at least one order.",
    parameters: {
      type: "object",
      properties: {
        sort: { type: "string", enum: ["top_buyers", "recent", "unpaid", "name"] },
        onlyBuyers: { type: "boolean" },
        limit: { type: "integer", description: "Default 30, at most 50" },
      },
    },
    schema: z.object({ sort: z.enum(["top_buyers", "recent", "unpaid", "name"]).optional(), onlyBuyers: z.boolean().optional(), limit: z.number().int().min(1).max(50).optional() }),
    run: async (ctx, { sort = "top_buyers", onlyBuyers = false, limit = 30 }) => {
      const [customers, totals] = await Promise.all([Customer.find({ userId: ctx.userId }).select("name phone platform createdAt").lean(), purchaseTotals(ctx.userId)]);
      let rows = customers.map((c) => customerView(c, totals));
      if (onlyBuyers || sort === "unpaid") rows = rows.filter((r) => r.orders > 0);
      if (sort === "unpaid") rows = rows.filter((r) => r.unpaid > 0);
      const by = {
        top_buyers: (a, b) => b.totalPurchased - a.totalPurchased || a.name.localeCompare(b.name),
        recent: (a, b) => String(b.lastOrder || "").localeCompare(String(a.lastOrder || "")) || b.totalPurchased - a.totalPurchased,
        unpaid: (a, b) => b.unpaid - a.unpaid,
        name: (a, b) => a.name.localeCompare(b.name),
      }[sort];
      rows.sort(by);
      const buyers = rows.filter((r) => r.orders > 0);
      return {
        totalCustomers: customers.length,
        customersWhoBought: [...totals.keys()].length,
        totalPurchasedByAll: Math.round(buyers.reduce((s, r) => s + r.totalPurchased, 0) * 100) / 100,
        showing: Math.min(limit, rows.length),
        customers: rows.slice(0, limit),
      };
    },
  },
  {
    name: "customer_history",
    group: "customers",
    kind: "read",
    description: "A customer's details and their last 10 orders. Needs the customer id.",
    parameters: { type: "object", properties: { customerId: { type: "string" } }, required: ["customerId"] },
    schema: z.object({ customerId: objectId }),
    run: async (ctx, { customerId }) => {
      const customer = await ownCustomer(ctx.userId, customerId);
      const [orders, totals] = await Promise.all([Order.find({ userId: ctx.userId, customerId }).sort({ createdAt: -1 }).limit(10).lean(), purchaseTotals(ctx.userId, [customer._id])]);
      const view = customerView(customer, totals);
      return {
        customer: { name: customer.name, phone: customer.phone || null, email: customer.email || null, since: istDate(customer.createdAt), orders: view.orders, totalPurchased: view.totalPurchased, unpaid: view.unpaid },
        orders: orders.map((o) => ({ orderNumber: o.orderNumber, items: o.items.map((i) => `${i.name} × ${i.quantity}`), total: o.total, status: o.status, payment: o.paymentStatus, date: istDate(o.createdAt) })),
      };
    },
  },
  {
    name: "add_customer",
    group: "customers",
    kind: "write",
    description: "Add a customer. name is required; phone/email only if the owner gave them.",
    parameters: { type: "object", properties: { name: { type: "string" }, phone: { type: "string" }, email: { type: "string" } }, required: ["name"] },
    schema: z.object({ name: z.string().trim().min(2).max(80), phone: z.string().trim().max(20).optional(), email: z.string().trim().email().max(120).optional() }),
    prepare: async (ctx, { name, phone, email }) => {
      let normalizedPhone;
      if (phone) {
        const digits = phone.replace(/\D/g, "");
        if (digits.length < 10) throw new ToolError("That phone number looks incomplete.");
        normalizedPhone = digits.length === 10 ? `+91${digits}` : `+${digits}`;
        const last10 = digits.slice(-10);
        const existing = await Customer.findOne({ userId: ctx.userId, phone: new RegExp(`${last10.split("").join("\\D*")}$`) });
        if (existing) throw new ToolError(`${existing.name} already has this number (${existing.phone}).`);
      }
      return {
        actionType: "add_customer",
        payload: { name, phone: normalizedPhone, email },
        summary: ["👤 New customer", `Name: ${name}`, normalizedPhone && `Phone: ${normalizedPhone}`, email && `Email: ${email}`].filter(Boolean).join("\n"),
      };
    },
  },
  {
    name: "update_customer",
    group: "customers",
    kind: "write",
    description: "Change a customer's name, phone, email or price type (retail / wholesale: wholesale customers get each product's wholesale price). Needs the customer id.",
    parameters: {
      type: "object",
      properties: { customerId: { type: "string" }, name: { type: "string" }, phone: { type: "string" }, email: { type: "string" }, priceType: { type: "string", enum: ["retail", "wholesale"] } },
      required: ["customerId"],
    },
    schema: z
      .object({
        customerId: objectId,
        name: z.string().trim().min(2).max(80).optional(),
        phone: z.string().trim().max(20).optional(),
        email: z.string().trim().email().max(120).optional(),
        priceType: z.enum(["retail", "wholesale"]).optional(),
      })
      .refine((a) => a.name || a.phone || a.email || a.priceType, "Nothing to change"),
    prepare: async (ctx, { customerId, name, phone, email, priceType }) => {
      const customer = await ownCustomer(ctx.userId, customerId);
      const changes = {};
      if (name && name !== customer.name) changes.name = name;
      if (phone) {
        const digits = phone.replace(/\D/g, "");
        if (digits.length < 10) throw new ToolError("That phone number looks incomplete.");
        changes.phone = digits.length === 10 ? `+91${digits}` : `+${digits}`;
      }
      if (email && email !== customer.email) changes.email = email;
      if (priceType && priceType !== (customer.priceType || "retail")) changes.priceType = priceType;
      if (!Object.keys(changes).length) throw new ToolError("Nothing would change.");
      return {
        actionType: "update_customer",
        payload: { customerId: String(customer._id), from: { name: customer.name, phone: customer.phone, email: customer.email, priceType: customer.priceType || "retail" }, changes },
        summary: [`👤 ${customer.name}`, ...Object.entries(changes).map(([k, v]) => `${k}: ${customer[k] || "—"} → ${v}`)].join("\n"),
      };
    },
  },
  {
    name: "delete_customer",
    group: "customers",
    kind: "high",
    description: "Delete a customer. Not allowed from WhatsApp; explains how to do it in the dashboard.",
    parameters: { type: "object", properties: { customerId: { type: "string" } } },
    schema: z.object({ customerId: z.string().optional() }),
  },

  // ----- customer-wise prices -----
  {
    name: "customer_price",
    group: "customers",
    kind: "read",
    description:
      "The price a customer gets for a product (their saved price, wholesale or default), what they paid last time, and the purchase cost. Use for 'Ramesh ko chini kitne me di thi', 'Suresh ka tel ka rate kya hai'. Needs customerId and productId from the search tools.",
    parameters: { type: "object", properties: { customerId: { type: "string" }, productId: { type: "string" }, unit: { type: "string" } }, required: ["customerId", "productId"] },
    schema: z.object({ customerId: objectId, productId: objectId, unit: z.string().trim().max(20).optional() }),
    run: async (ctx, { customerId, productId, unit }) => {
      const [customer, product] = await Promise.all([ownCustomer(ctx.userId, customerId), ownProduct(ctx.userId, productId)]);
      let quote;
      try {
        quote = await pricing.quote(ctx.userId, { customerId, items: [{ productId, unit }] }, { showCost: true });
      } catch (error) {
        throw new ToolError(error.message);
      }
      const q = quote.lines[0];
      const r = (paise) => (paise === null || paise === undefined ? null : paise / 100);
      return {
        customer: customer.name,
        customerPriceType: quote.priceType,
        product: product.name,
        unit: q.unit,
        priceForThisCustomer: r(q.listPrice),
        priceComesFrom: { CUSTOMER: "saved for this customer", WHOLESALE: "wholesale price", DEFAULT: "default selling price" }[q.source],
        defaultPrice: r(q.defaultPrice),
        lastPaid: q.lastPrice ? { price: r(q.lastPrice.pricePaise), unit: q.lastPrice.unit, date: istDate(q.lastPrice.date), bill: q.lastPrice.ref } : null,
        purchaseCost: r(q.unitCostPaise),
        belowCost: q.belowCost,
      };
    },
  },
  {
    name: "set_customer_price",
    group: "customers",
    kind: "write",
    description: "Save a fixed rate for one customer and product (used on their future bills), e.g. 'Ramesh ko chini 44 me dena'. price in rupees per unit (the product's unit, or the pack in unit).",
    parameters: { type: "object", properties: { customerId: { type: "string" }, productId: { type: "string" }, price: { type: "number" }, unit: { type: "string" } }, required: ["customerId", "productId", "price"] },
    schema: z.object({ customerId: objectId, productId: objectId, price: z.number().positive().max(10000000), unit: z.string().trim().max(20).optional() }),
    prepare: async (ctx, { customerId, productId, price, unit }) => {
      const [customer, product] = await Promise.all([ownCustomer(ctx.userId, customerId), ownProduct(ctx.userId, productId)]);
      let quote;
      try {
        quote = await pricing.quote(ctx.userId, { customerId, items: [{ productId, unit }] }, { showCost: true });
      } catch (error) {
        throw new ToolError(error.message);
      }
      const q = quote.lines[0];
      const pricePaise = Math.round(price * 100);
      if (q.source === "CUSTOMER" && q.listPrice === pricePaise) throw new ToolError(`${customer.name} already gets ${product.name} at ${fmt(price)}.`);
      return {
        actionType: "set_customer_price",
        payload: { customerId: String(customer._id), customerName: customer.name, productId: String(product._id), productName: product.name, unit: q.unit, pricePaise, fromPaise: q.listPrice },
        summary: [
          `💾 Price for ${customer.name}`,
          `${product.name} (per ${q.unit}): ${fmt(q.listPrice / 100)} → ${fmt(price)}`,
          q.unitCostPaise !== null && pricePaise < q.unitCostPaise ? `⚠️ Below purchase cost (${fmt(q.unitCostPaise / 100)})` : null,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    },
  },

  // ----- billing -----
  {
    name: "create_bill",
    group: "billing",
    kind: "write",
    description:
      "Prepare a bill for a customer in ONE step: items are productId + quantity (ids from search_products). Customer: customerId from search_customers when they are saved; when search_customers finds nobody, pass newCustomer { name, phone? } instead (don't call add_customer first, don't ask whether to add them): Converzi shows them as a new customer in the same bill summary and saves them only when the owner confirms the bill. Quantity is in the product's unit and may be decimal for kg/litre (\"250 gram chini\" = 0.25 for a kg product). unit: only to sell in a pack the product has (e.g. carton). Prices are chosen by Converzi for this customer (saved price, wholesale or default); pass price (rupees per unit) ONLY when the owner said a rate (\"45 wali\", \"45 ke rate se\"). rememberPrice: true only when the owner asks to keep that rate for this customer. paymentMethod cash (default), upi or unpaid. withoutGst: true only when the owner asks for a bill without GST (bina GST / non-GST / kacha bill). After the owner confirms, the bill PDF is sent automatically.",
    parameters: {
      type: "object",
      properties: {
        customerId: { type: "string", description: "Saved customer's id; leave out when using newCustomer" },
        newCustomer: {
          type: "object",
          description: "Only when search_customers found no such customer",
          properties: { name: { type: "string" }, phone: { type: "string", description: "Only if the owner gave it" } },
          required: ["name"],
        },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              productId: { type: "string" },
              quantity: { type: "number" },
              unit: { type: "string" },
              price: { type: "number", description: "Rupees per unit, only if the owner said the rate" },
              rememberPrice: { type: "boolean" },
            },
            required: ["productId", "quantity"],
          },
        },
        paymentMethod: { type: "string", enum: ["cash", "upi", "unpaid"] },
        withoutGst: { type: "boolean" },
      },
      required: ["items"],
    },
    schema: z.object({
      customerId: objectId.optional(),
      newCustomer: z.object({ name: z.string().trim().min(1).max(80), phone: z.string().trim().max(20).optional() }).optional(),
      items: z
        .array(
          z.object({
            productId: objectId,
            quantity: z.number().positive().max(100000),
            unit: z.string().trim().min(1).max(20).optional(),
            price: z.number().positive().max(10000000).optional(),
            rememberPrice: z.boolean().optional(),
          })
        )
        .min(1)
        .max(30),
      paymentMethod: z.enum(["cash", "upi", "unpaid"]).optional(),
      withoutGst: z.boolean().optional(),
    }).refine((v) => v.customerId || v.newCustomer, "Give customerId, or newCustomer for someone not saved yet"),
    prepare: async (ctx, args) => {
      const { payload, summary } = await prepareBill(ctx.userId, args);
      return { actionType: "create_bill", payload, summary };
    },
  },
  {
    name: "send_bill_pdf",
    group: "billing",
    kind: "read",
    description: "Send a bill as a PDF on WhatsApp: the latest bill, or one by order number.",
    parameters: { type: "object", properties: { orderNumber: { type: "string", description: "Leave empty for the latest bill" } } },
    schema: z.object({ orderNumber: z.string().trim().max(60).optional() }),
    run: async (ctx, { orderNumber }) => {
      const filter = { userId: ctx.userId, ...(orderNumber && { orderNumber: new RegExp(`${escapeRegex(orderNumber.replace(/^#/, ""))}$`, "i") }) };
      const order = await Order.findOne(filter).populate("customerId", "name phone").sort({ createdAt: -1 });
      if (!order) throw new ToolError(orderNumber ? `No bill ends with ${orderNumber}.` : "No bills yet.");
      attach(ctx, await pdf.billPdf(order, await shopInfo(ctx.userId)), `bill-${order.orderNumber}.pdf`, `Bill ${order.orderNumber}`);
      return { sent: true, orderNumber: order.orderNumber, customer: order.customerId?.name, total: order.total };
    },
  },

  // ----- business -----
  {
    name: "business_profile",
    group: "reports",
    kind: "read",
    description: "The shop's own details: name, address, phone, GSTIN, UPI ID and the terms & conditions printed on bills.",
    parameters: { type: "object", properties: {} },
    schema: z.object({}),
    run: async (ctx) => ({ ...(await shopInfo(ctx.userId)), ...(await billDetails(ctx.userId)) }),
  },
  {
    name: "update_shop_details",
    group: "billing",
    kind: "write",
    description:
      "Change what is printed on the shop's bills: terms & conditions (add points, replace them all, or clear), shop name, address, phone, UPI ID. Only fields the owner asked to change. GSTIN/state can't be changed here (use update_business_settings). Read current values with business_profile first if unsure.",
    parameters: {
      type: "object",
      properties: {
        termsAction: { type: "string", enum: ["add", "replace", "clear"], description: "add = append these points; replace = these become the only terms; clear = remove all" },
        terms: { type: "array", items: { type: "string" }, description: "Terms points, one per item, as the owner said them" },
        shopName: { type: "string" },
        address: { type: "string" },
        phone: { type: "string" },
        upiId: { type: "string", description: "e.g. sharmakirana@okaxis" },
      },
    },
    schema: z.object({
      termsAction: z.enum(["add", "replace", "clear"]).optional(),
      terms: z.array(z.string().trim().min(1).max(200)).max(15).optional(),
      shopName: z.string().trim().min(2).max(120).optional(),
      address: z.string().trim().min(5).max(300).optional(),
      phone: z.string().trim().regex(/^\+?[\d\s-]{10,15}$/, "Phone number galat hai").optional(),
      upiId: z.string().trim().regex(UPI_ID, "UPI ID jaisa sharmakirana@okaxis likho").optional(),
    }),
    prepare: async (ctx, p) => {
      const now = await billDetails(ctx.userId);
      const to = {};
      for (const key of Object.keys(SHOP_FIELDS)) if (p[key] !== undefined && p[key] !== now[key]) to[key] = p[key];
      if (p.termsAction) {
        const { Tenant } = require("../emi/models/platform");
        if (!(await Tenant.exists({ _id: ctx.userId }))) throw new ToolError(`Bill terms go on GST bills. Open Billing once in the dashboard (${process.env.FRONTEND_URL || "Converzi"} → New bill) to set it up, then ask me again.`);
        if (p.termsAction !== "clear" && !p.terms?.length) throw new ToolError("Which terms should go on the bill? Send them one per line.");
        const next = p.termsAction === "clear" ? [] : p.termsAction === "add" ? [...now.terms, ...p.terms.filter((t) => !now.terms.includes(t))] : p.terms;
        if (next.join("\n").length > 1000) throw new ToolError("Terms are too long for a bill (1000 characters at most). Keep them short.");
        if (next.join("\n") !== now.terms.join("\n")) to.terms = next;
      }
      if (!Object.keys(to).length) throw new ToolError("Nothing to change: the bill already shows these details.");
      const lines = Object.keys(SHOP_FIELDS)
        .filter((k) => k in to)
        .map((k) => `${SHOP_FIELDS[k]}: ${now[k] || "—"} → ${to[k]}`);
      if (to.terms) lines.push(to.terms.length ? `Terms on every new bill:\n${to.terms.map((t, i) => `${i + 1}. ${t}`).join("\n")}` : "Terms: remove all");
      return {
        actionType: "update_shop_details",
        payload: { from: now, to },
        summary: `🧾 Bill details\n${lines.join("\n")}`,
      };
    },
  },
  {
    name: "update_business_settings",
    group: "reports",
    kind: "high",
    description: "Change GSTIN/GST state, plan or payment-gateway settings. Not allowed from WhatsApp; explains how to do it in the dashboard. (Bill terms, shop name, address, phone and UPI ID: use update_shop_details.)",
    parameters: { type: "object", properties: { what: { type: "string" } } },
    schema: z.object({ what: z.string().optional() }),
  },

  // ----- supplier bills (purchaseTools.js) -----
  ...PURCHASE_TOOLS,

  // ----- paying suppliers, expenses, cancel and return (moneyTools.js) -----
  ...MONEY_TOOLS,

  // ----- udhaar, payments, supplier rates, bill to customer, pickers (shopTools.js) -----
  ...SHOP_TOOLS,
];

const HIGH_RISK_REPLY = {
  delete_product: "Deleting products isn't possible from WhatsApp, to keep your shop safe. Open Converzi → Products, and delete it there.",
  delete_customer: "Deleting customers isn't possible from WhatsApp. Open Converzi → Customers to do it.",
  update_business_settings: "GST number, plan and payment settings can only be changed in the Converzi dashboard (Bill settings → Shop, or Settings), where you're signed in. Bill terms, shop name, address, phone and UPI ID I can change here.",
};

// ---------- what runs after confirmation ----------

// Each executor returns { message, before, after, entityType, entityId, attachment? }
const EXECUTORS = {
  async update_shop_details(ctx, { from, to }) {
    const { Tenant, Store } = require("../emi/models/platform");
    // Only if nobody changed the details since the summary was shown
    const now = await billDetails(ctx.userId);
    for (const key of [...Object.keys(SHOP_FIELDS), "terms"]) {
      if (key in to && JSON.stringify(now[key]) !== JSON.stringify(from[key])) throw new ToolError("Your bill details changed in the meantime. Please ask again.");
    }
    const tenantSet = {};
    const userSet = {};
    if ("shopName" in to) {
      Object.assign(tenantSet, { name: to.shopName, legalName: to.shopName });
      userSet["businessInfo.businessName"] = to.shopName;
    }
    if ("address" in to) {
      tenantSet.address = to.address;
      userSet["businessInfo.address"] = to.address;
    }
    if ("phone" in to) {
      tenantSet.phone = to.phone;
      userSet["businessInfo.businessPhone"] = to.phone;
    }
    if ("upiId" in to) userSet["businessInfo.upiId"] = to.upiId;
    if ("terms" in to) tenantSet.invoiceTerms = to.terms.join("\n");
    if (Object.keys(tenantSet).length) await Tenant.updateOne({ _id: ctx.userId }, { $set: tenantSet });
    if (Object.keys(userSet).length) await User.updateOne({ _id: ctx.userId }, { $set: userSet });
    // Stores that printed the old shop address/phone follow the change
    if ("address" in to) await Store.updateMany({ tenantId: ctx.userId, $or: [{ address: from.address }, { address: null }, { address: "" }] }, { $set: { address: to.address } });
    if ("phone" in to) await Store.updateMany({ tenantId: ctx.userId, $or: [{ phone: from.phone }, { phone: null }, { phone: "" }] }, { $set: { phone: to.phone } });
    return { message: "✅ Bill details updated. New bills will show them.", before: from, after: to, entityType: "shop", entityId: String(ctx.userId) };
  },
  async update_stock(ctx, p) {
    // Only if nobody changed the stock since the summary was shown
    try {
      await stockService.setLevel(ctx.userId, { productId: p.productId, to: p.to, expectFrom: p.from, sourceType: "Assistant", note: "WhatsApp stock update", createdBy: ctx.userId });
    } catch (error) {
      if (error instanceof stockService.StockError) throw new ToolError(`${p.name}'s stock changed in the meantime. Please ask again.`);
      throw error;
    }
    return { message: `✅ ${p.name} ka stock ab ${p.to} hai.`, before: { stock: p.from }, after: { stock: p.to }, entityType: "product", entityId: p.productId };
  },
  async bulk_update_stock(ctx, p) {
    const done = [];
    const skipped = [];
    for (const c of p.changes) {
      try {
        await stockService.setLevel(ctx.userId, { productId: c.productId, to: c.to, expectFrom: c.from, sourceType: "Assistant", note: "WhatsApp bulk stock update", createdBy: ctx.userId });
        done.push(c);
      } catch (error) {
        if (!(error instanceof stockService.StockError)) throw error;
        skipped.push(c);
      }
    }
    return {
      message: [`✅ ${done.length} product${done.length === 1 ? "" : "s"} updated.`, skipped.length ? `⚠️ Skipped (stock changed meanwhile): ${skipped.map((s) => s.name).join(", ")}` : null].filter(Boolean).join("\n"),
      before: p.changes.map((c) => ({ productId: c.productId, stock: c.from })),
      after: done.map((c) => ({ productId: c.productId, stock: c.to })),
      entityType: "product",
      entityId: "bulk",
    };
  },
  async update_price(ctx, p) {
    const res = await Product.updateOne({ _id: p.productId, userId: ctx.userId, price: p.from }, { $set: { price: p.to } });
    if (!res.modifiedCount) throw new ToolError(`${p.name}'s price changed in the meantime. Please ask again.`);
    return { message: `✅ ${p.name} ka price ab ${fmt(p.to)} hai.`, before: { price: p.from }, after: { price: p.to }, entityType: "product", entityId: p.productId };
  },
  async add_product(ctx, p) {
    const product = await productService.createProduct(ctx.userId, {
      name: p.name,
      price: p.price,
      stock: p.stock,
      baseUnit: p.unit,
      costPrice: p.costPrice,
      category: p.category,
      sku: p.sku,
      description: p.description,
      isActive: true,
    });
    return { message: `✅ ${p.name} add ho gaya (stock ${p.stock}, price ${fmt(p.price)}).`, before: null, after: p, entityType: "product", entityId: String(product._id) };
  },
  async add_customer(ctx, p) {
    const customer = await customerService.createCustomer(ctx.userId, { name: p.name, phone: p.phone, email: p.email, platform: "whatsapp", platformId: p.phone ? p.phone.replace(/\D/g, "") : undefined });
    return { message: `✅ ${p.name} customer list mein add ho gaye.`, before: null, after: p, entityType: "customer", entityId: String(customer._id) };
  },
  async set_customer_price(ctx, p) {
    await pricing.remember(ctx.userId, { customerId: p.customerId, productId: p.productId, unit: p.unit, pricePaise: p.pricePaise, setBy: ctx.userId, source: "whatsapp" });
    return {
      message: `✅ ${p.customerName} ko ${p.productName} ab ${fmt(p.pricePaise / 100)}/${p.unit} me milega.`,
      before: { pricePaise: p.fromPaise },
      after: { pricePaise: p.pricePaise, unit: p.unit },
      entityType: "customer",
      entityId: p.customerId,
    };
  },
  async update_customer(ctx, p) {
    await customerService.updateCustomer(ctx.userId, p.customerId, p.changes);
    return { message: "✅ Customer details update ho gaye.", before: p.from, after: p.changes, entityType: "customer", entityId: p.customerId };
  },
  async update_order_status(ctx, p) {
    const order = await Order.findOne({ _id: p.orderId, userId: ctx.userId });
    if (!order || order.status !== p.from.status || order.paymentStatus !== p.from.paymentStatus) throw new ToolError(`Order ${p.orderNumber} changed in the meantime. Please ask again.`);
    await orderService.updateOrderStatus(ctx.userId, p.orderId, p.to);
    return { message: `✅ Order ${p.orderNumber} update ho gaya.`, before: p.from, after: p.to, entityType: "order", entityId: p.orderId };
  },
  async create_bill(ctx, p, idempotencyKey) {
    const bill = await createBill(ctx.userId, p, idempotencyKey);
    let attachment = null;
    if (bill.orderId) {
      const order = await Order.findOne({ _id: bill.orderId, userId: ctx.userId }).populate("customerId", "name phone");
      if (order) attachment = { buffer: await pdf.billPdf(order, await shopInfo(ctx.userId)), fileName: `bill-${order.orderNumber}.pdf`, caption: `Bill ${order.orderNumber}` };
    }
    return {
      message: [
        `✅ Bill ban gaya: ${bill.number}, total ${fmt(bill.total)}.`,
        bill.newCustomerId && p.newCustomer ? `👤 ${p.newCustomer.name} customer list mein bhi save ho gaye.` : null,
        bill.needsApproval ? "⏳ This sale needs approval in EMI & Billing → Approvals." : null,
        bill.orderId ? "Customer ko WhatsApp par bhejna ho to likhiye: \"bill customer ko bhejo\"." : null,
      ]
        .filter(Boolean)
        .join("\n"),
      before: null,
      after: bill,
      entityType: bill.kind === "gst_invoice" ? "invoice" : "order",
      entityId: bill.invoiceId || bill.orderId,
      attachment,
    };
  },
  ...PURCHASE_EXECUTORS,
  ...SHOP_EXECUTORS,
  ...MONEY_EXECUTORS,
};

const byName = new Map(TOOLS.map((t) => [t.name, t]));

module.exports = { TOOLS, EXECUTORS, HIGH_RISK_REPLY, ToolError, byName, periodRange, salesFor, searchProducts, shopInfo, LOW_STOCK };
