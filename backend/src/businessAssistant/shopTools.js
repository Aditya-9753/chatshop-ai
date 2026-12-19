const mongoose = require("mongoose");
const { z } = require("zod");
const Customer = require("../models/Customer.model");
const Order = require("../models/Order.model");
const Product = require("../models/Product.model");
const User = require("../models/User.model");
const khata = require("../khata/khata.service");
const reminders = require("../khata/reminder.service");
const delivery = require("../services/billDelivery.service");
const { Supplier, PurchaseBill } = require("../purchases/models");
const D = require("../purchases/domain");
const pdf = require("./pdf");

// Phase 3 WhatsApp tools: udhaar, payments, supplier rates, sending a bill
// to the customer, and "which one?" pickers. Same rules as tools.js: the
// model only picks a tool and its arguments; every id is re-checked against
// this shop, and anything that changes money or messages a customer is a
// "write" (the owner confirms the backend's own summary first).

const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), "Invalid id");
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rupees = (paise) => (paise == null ? null : Math.round(paise) / 100);
const fmt = (paise) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(rupees(paise) || 0)}`;
const istDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : null);
const billDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null);
const last4 = (phone) => (phone ? `…${String(phone).replace(/\D/g, "").slice(-4)}` : "");

class ShopToolError extends Error {}

// Service errors whose message is meant for the owner
const asToolError = (error) => {
  if (error instanceof khata.KhataError || error instanceof delivery.DeliveryError || error instanceof reminders.ReminderError) return new ShopToolError(error.message);
  return error;
};

async function ownCustomer(userId, customerId) {
  const customer = await Customer.findOne({ _id: customerId, userId }).lean();
  if (!customer) throw new ShopToolError("Customer not found in this shop. Search for them first.");
  return customer;
}

// ---------- "which one?" ----------

// Labels come from the shop's own records, never from the model's text
async function pickOptions(userId, kind, ids) {
  const unique = [...new Set(ids)];
  if (kind === "customer") {
    const rows = await Customer.find({ userId, _id: { $in: unique } }).select("name phone").lean();
    return rows.map((c) => ({ id: String(c._id), label: c.name, detail: c.phone ? `Phone ${last4(c.phone)}` : "No phone" }));
  }
  if (kind === "product") {
    const rows = await Product.find({ userId, _id: { $in: unique } }).select("name stock baseUnit price").lean();
    return rows.map((p) => ({ id: String(p._id), label: p.name, detail: `Stock ${p.stock || 0}${p.baseUnit && p.baseUnit !== "pc" ? ` ${p.baseUnit}` : ""} · ₹${p.price}` }));
  }
  const rows = await Supplier.find({ tenantId: userId, _id: { $in: unique } }).select("name phone gstin").lean();
  return rows.map((s) => ({ id: String(s._id), label: s.name, detail: s.phone ? `Phone ${last4(s.phone)}` : s.gstin ? `GSTIN …${s.gstin.slice(-4)}` : "" }));
}

// ---------- supplier purchases ----------

async function findSuppliers(userId, query) {
  const key = D.nameKey(query);
  if (!key) return [];
  const words = key.split(" ").filter((w) => w.length > 1 && !["traders", "trader", "and", "co", "company", "store", "stores", "agency", "agencies", "enterprises"].includes(w));
  const filter = { tenantId: userId, active: { $ne: false } };
  filter.$and = (words.length ? words : [key]).map((w) => ({ nameKey: new RegExp(escapeRegex(w)) }));
  const found = await Supplier.find(filter).sort({ lastPurchaseAt: -1 }).limit(10).lean();
  // The exact name wins over looser matches ("Gupta Traders" vs "Gupta Brothers")
  const exact = found.filter((s) => s.nameKey === key);
  return exact.length === 1 ? exact : found;
}

const lineView = (bill, l) => ({
  date: billDate(bill.billDate),
  billNo: bill.billNo || bill.purchaseNo,
  item: l.name,
  qty: l.qty,
  unit: l.unit,
  rate: rupees(l.ratePaise),
  amount: rupees(l.amountPaise),
  // What one unit of stock really cost (GST if not claimable, freight share)
  landedCostPerStockUnit: rupees(l.unitCostPaise),
  stockUnit: l.productUnit || null,
});

// ---------- tools ----------

const SHOP_TOOLS = [
  {
    name: "udhaar_balances",
    group: "customers",
    kind: "read",
    description:
      "Udhaar: money customers still owe (unpaid counter bills and pay-later invoices). Without customerId: who owes how much, most first ('kiska kitna udhaar baaki hai'). With customerId: that customer's khata ('Suresh ka hisaab'): open bills, the statement (bills and payments with running balance) and recent payments.",
    parameters: { type: "object", properties: { customerId: { type: "string" }, limit: { type: "integer", description: "Default 20" } } },
    schema: z.object({ customerId: objectId.optional(), limit: z.number().int().min(1).max(50).optional() }),
    run: async (ctx, { customerId, limit = 20 }) => {
      if (customerId) {
        const customer = await ownCustomer(ctx.userId, customerId);
        const [dues, payments, statement] = await Promise.all([khata.openDues(ctx.userId, customer._id), khata.payments(ctx.userId, customer._id, { limit: 5 }), khata.ledger(ctx.userId, customer._id)]);
        return {
          customer: customer.name,
          totalOwed: rupees(dues.reduce((s, d) => s + d.duePaise, 0)),
          statement: statement.entries.slice(-15).map((e) => ({ date: istDate(e.date), entry: e.description, debit: rupees(e.debitPaise) || undefined, credit: rupees(e.creditPaise) || undefined, balance: rupees(e.balancePaise) })),
          openBills: dues.slice(0, 20).map((d) => ({ bill: d.number, date: istDate(d.date), total: rupees(d.totalPaise), paid: rupees(d.paidPaise), owed: rupees(d.duePaise) })),
          recentPayments: payments.map((p) => ({ receipt: p.receiptNo, amount: rupees(p.amountPaise), method: p.method, date: istDate(p.createdAt) })),
        };
      }
      const b = await khata.balances(ctx.userId, { limit });
      return {
        totalOwed: rupees(b.totalPaise),
        customersWhoOwe: b.customerCount,
        showing: b.customers.length,
        customers: b.customers.map((c) => ({ customerId: c.customerId, name: c.name, phone: c.phone, owed: rupees(c.duePaise), openBills: c.bills, since: istDate(c.oldest) })),
      };
    },
  },
  {
    name: "record_payment",
    group: "customers",
    kind: "write",
    description:
      "Record money a customer paid against their udhaar ('Suresh ne 500 diye', 'Ramesh se 1000 UPI aaye'). amount in rupees, exactly as the owner said; method cash (default) or upi. Converzi settles the oldest unpaid bills first and shows the owner what will be cleared before saving. Needs customerId from search_customers.",
    parameters: {
      type: "object",
      properties: { customerId: { type: "string" }, amount: { type: "number", description: "Rupees" }, method: { type: "string", enum: ["cash", "upi"] } },
      required: ["customerId", "amount"],
    },
    schema: z.object({ customerId: objectId, amount: z.number().positive().max(10000000), method: z.enum(["cash", "upi"]).optional() }),
    prepare: async (ctx, { customerId, amount, method = "cash" }) => {
      const amountPaise = Math.round(amount * 100);
      let plan;
      try {
        plan = await khata.planPayment(ctx.userId, customerId, amountPaise);
      } catch (error) {
        throw asToolError(error);
      }
      const lines = plan.allocations.map((a) => `• ${a.kind === "INVOICE" ? "Invoice" : "Bill"} ${a.number}: ${fmt(a.amountPaise)}${a.clears ? " (poora clear)" : ` (baaki ${fmt(a.duePaise - a.amountPaise)})`}`);
      return {
        actionType: "record_payment",
        payload: {
          customerId: String(plan.customer._id),
          customerName: plan.customer.name,
          amountPaise,
          method: method === "upi" ? "UPI" : "CASH",
          expected: plan.allocations.map((a) => ({ kind: a.kind, refId: a.refId, amountPaise: a.amountPaise, duePaise: a.duePaise })),
        },
        summary: [
          `💵 Payment from ${plan.customer.name}`,
          `Amount: ${fmt(amountPaise)} (${method === "upi" ? "UPI" : "Cash"})`,
          `Udhaar before: ${fmt(plan.owedPaise)}`,
          "",
          "Settles:",
          ...lines,
          "",
          `Udhaar after: ${fmt(plan.remainingPaise)}`,
        ].join("\n"),
      };
    },
  },
  {
    name: "send_payment_reminder",
    group: "customers",
    kind: "write",
    description:
      "Send udhaar reminders to customers on their WhatsApp, from the shop's number, with a UPI pay link for the amount owed ('Suresh ko payment reminder bhejo', 'sabko yaad dilao jinka 30 din se baaki hai'). customerIds: specific customers (ids from search_customers / udhaar_balances); or all: true with minDays (oldest unpaid bill at least that many days old; 0 = everyone who owes). Up to 25 at a time. Converzi shows the owner the exact message and list first and sends only after Confirm; at most one reminder per customer per day.",
    parameters: {
      type: "object",
      properties: { customerIds: { type: "array", items: { type: "string" } }, all: { type: "boolean" }, minDays: { type: "integer" } },
    },
    schema: z
      .object({ customerIds: z.array(objectId).min(1).max(25).optional(), all: z.boolean().optional(), minDays: z.number().int().min(0).max(365).optional() })
      .refine((a) => Boolean(a.customerIds?.length) !== Boolean(a.all), "Give customerIds, or all: true"),
    prepare: async (ctx, { customerIds, all, minDays = 0 }) => {
      if (customerIds) {
        const owned = await Customer.countDocuments({ userId: ctx.userId, _id: { $in: customerIds } });
        if (owned !== new Set(customerIds).size) throw new ShopToolError("Some customers weren't found in this shop. Search for them first.");
      }
      let plans;
      try {
        plans = await reminders.planReminders(ctx.userId, all ? { minDays } : { customerIds: [...new Set(customerIds)] });
      } catch (error) {
        throw asToolError(error);
      }
      const { ready, skipped, more } = plans;
      // The shop's business number isn't connected: the owner sends from
      // their own WhatsApp; each link opens the chat with the message typed
      const manual = skipped.filter((x) => x.manual);
      if (!ready.length && manual.length) {
        const others = skipped.filter((x) => !x.manual);
        throw new ShopToolError(
          [
            "Reminder aapke WhatsApp se jayega. Give the owner these links exactly as written (each opens the customer's chat with the reminder and UPI pay link already typed; they just tap Send):",
            ...manual.map((x, i) => `${i + 1}. ${x.name} (${fmt(x.duePaise)}): ${x.waLink}`),
            others.length ? `Not possible for: ${others.map((x) => `${x.name} (${x.problem})`).join("; ")}` : null,
          ]
            .filter(Boolean)
            .join("\n")
        );
      }
      if (!ready.length) throw new ShopToolError(skipped.length ? `Kisi ko reminder nahi bhej sakte: ${skipped.map((x) => `${x.name}: ${x.problem}`).join(" ")}` : "Kisi ka udhaar baaki nahi hai.");
      const single = ready.length === 1;
      return {
        actionType: "send_payment_reminder",
        payload: { items: ready.map((r) => ({ customerId: r.customer.id, name: r.customer.name, duePaise: r.duePaise })) },
        summary: [
          `🔔 Udhaar reminder${single ? "" : `s to ${ready.length} customers`} (WhatsApp, from your shop number, with UPI pay link)`,
          "",
          ...(single
            ? [`To: ${ready[0].customer.name} (+${ready[0].to})${ready[0].mode === "TEMPLATE" ? " · as your approved template" : ""}`, "", ready[0].text]
            : ready.map((r, i) => `${i + 1}. ${r.customer.name}: ${fmt(r.duePaise)}${r.mode === "TEMPLATE" ? " (template)" : ""}`)),
          skipped.length ? `\nSkipped: ${skipped.map((x) => `${x.name} (${x.problem})`).join("; ")}` : null,
          more ? `\n${more} more not included (25 at a time).` : null,
        ]
          .filter((l) => l !== null)
          .join("\n"),
      };
    },
  },
  {
    name: "supplier_purchases",
    group: "inventory",
    kind: "read",
    description:
      "What the shop bought from a supplier and at what rate, from confirmed purchase bills ('Gupta traders se pichli baar kya rate pe maal liya', 'chini last time kitne me aayi'). supplier: name as the owner said it (or supplierId). product (optional): only that item's last purchases. Without supplier but with product: the last purchases of that item from any supplier.",
    parameters: { type: "object", properties: { supplier: { type: "string" }, supplierId: { type: "string" }, product: { type: "string" } } },
    schema: z
      .object({ supplier: z.string().trim().min(1).max(80).optional(), supplierId: objectId.optional(), product: z.string().trim().min(1).max(80).optional() })
      .refine((a) => a.supplier || a.supplierId || a.product, "Give a supplier or a product"),
    run: async (ctx, { supplier, supplierId, product }) => {
      let chosen = null;
      if (supplierId) {
        chosen = await Supplier.findOne({ tenantId: ctx.userId, _id: supplierId }).lean();
        if (!chosen) throw new ShopToolError("Supplier not found in this shop.");
      } else if (supplier) {
        const found = await findSuppliers(ctx.userId, supplier);
        if (!found.length) return { matches: [], note: `No supplier named "${supplier}". Purchases are known only from supplier bills entered in Converzi.` };
        if (found.length > 1) {
          return {
            multipleSuppliers: found.map((s) => ({ supplierId: String(s._id), name: s.name, phone: s.phone || null, lastPurchase: istDate(s.lastPurchaseAt) })),
            note: "Several suppliers match: ask the owner which one with ask_owner_to_pick (kind supplier).",
          };
        }
        chosen = found[0];
      }

      const filter = { tenantId: ctx.userId, status: "CONFIRMED", ...(chosen && { supplierId: chosen._id }) };
      const bills = await PurchaseBill.find(filter).sort({ billDate: -1, confirmedAt: -1 }).limit(product ? 60 : 5).lean();
      if (!bills.length) return { supplier: chosen?.name || null, note: "No confirmed purchase bills found." };

      if (product) {
        const words = D.nameKey(product).split(" ").filter((w) => w.length > 1);
        const products = await Product.find({ userId: ctx.userId, $and: words.map((w) => ({ name: new RegExp(escapeRegex(w.replace(/s$/, "")), "i") })) })
          .select("_id")
          .limit(20)
          .lean();
        const ids = new Set(products.map((p) => String(p._id)));
        const nameRx = words.length ? new RegExp(words.map(escapeRegex).join(".*"), "i") : null;
        const hits = [];
        for (const bill of bills) {
          for (const l of bill.lines || []) {
            if (l.status === "SKIP") continue;
            if ((l.productId && ids.has(String(l.productId))) || (nameRx && nameRx.test(`${l.name || ""} ${l.nameLatin || ""}`))) {
              hits.push({ ...lineView(bill, l), supplier: bill.supplier?.name });
            }
          }
          if (hits.length >= 8) break;
        }
        return {
          supplier: chosen?.name || "any supplier",
          product,
          lastPurchases: hits,
          note: hits.length ? "Newest first. rate is per the bill's unit, before GST unless the bill included it." : "This item isn't on any confirmed purchase bill" + (chosen ? " from this supplier." : "."),
        };
      }

      const latest = bills[0];
      return {
        supplier: chosen?.name || latest.supplier?.name,
        payableNow: chosen ? rupees(chosen.payablePaise) : undefined,
        lastBill: {
          date: billDate(latest.billDate),
          billNo: latest.billNo || latest.purchaseNo,
          total: rupees(latest.totalPaise),
          items: (latest.lines || []).filter((l) => l.status !== "SKIP").slice(0, 20).map((l) => lineView(latest, l)),
        },
        earlierBills: bills.slice(1).map((b) => ({ date: billDate(b.billDate), billNo: b.billNo || b.purchaseNo, total: rupees(b.totalPaise) })),
      };
    },
  },
  {
    name: "ask_owner_to_pick",
    // Not in any switchable group: it only asks a question
    group: "general",
    kind: "choice",
    description:
      "When a name matches more than one customer, product or supplier, ask the owner which one: Converzi sends them buttons or a list built from the shop's records (2 to 9 options, ids from the search results). Their pick comes back to you as a message. Use this instead of guessing.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["customer", "product", "supplier"] },
        ids: { type: "array", items: { type: "string" } },
        question: { type: "string", description: "Short question in the owner's language, e.g. 'Kaunse Ramesh?'" },
      },
      required: ["kind", "ids", "question"],
    },
    schema: z.object({ kind: z.enum(["customer", "product", "supplier"]), ids: z.array(objectId).min(2).max(9), question: z.string().trim().min(2).max(200) }),
    choose: async (ctx, { kind, ids, question }) => {
      const options = await pickOptions(ctx.userId, kind, ids);
      if (options.length < 2) throw new ShopToolError(options.length ? `Only one ${kind} matches (${options[0].label}); use it.` : `None of these ${kind}s are in this shop. Search again.`);
      // Keep the model's order
      options.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      return { kind, question, options };
    },
  },
  {
    name: "send_bill_to_customer",
    group: "billing",
    kind: "write",
    description:
      "Send a bill PDF to the customer's own WhatsApp, from the shop's WhatsApp number ('Ramesh ko bill bhej do'). orderNumber (or its last digits), or customerId for their latest bill; empty = the latest bill. Converzi checks WhatsApp's 24-hour rule and tells the owner if it can't be sent. To send the PDF to the owner instead, use send_bill_pdf.",
    parameters: { type: "object", properties: { orderNumber: { type: "string" }, customerId: { type: "string" } } },
    schema: z.object({ orderNumber: z.string().trim().max(60).optional(), customerId: objectId.optional() }),
    prepare: async (ctx, { orderNumber, customerId }) => {
      const filter = { userId: ctx.userId, status: { $ne: "cancelled" } };
      if (orderNumber) filter.orderNumber = new RegExp(`${escapeRegex(orderNumber.replace(/^#/, ""))}$`, "i");
      if (customerId) filter.customerId = customerId;
      const order = await Order.findOne(filter).sort({ createdAt: -1 }).lean();
      if (!order) throw new ShopToolError(orderNumber ? `No bill ends with ${orderNumber}.` : "No bill found for this customer.");
      const [customer, user] = await Promise.all([Customer.findOne({ _id: order.customerId, userId: ctx.userId }).lean(), User.findById(ctx.userId).select("whatsappConfig")]);
      if (!customer) throw new ShopToolError("This bill has no customer.");
      const plan = await delivery.planDelivery(ctx.userId, { order, customer, user });
      if (!plan.ok) throw new ShopToolError(plan.problem);
      return {
        actionType: "send_bill_to_customer",
        payload: { orderId: String(order._id), orderNumber: order.orderNumber, customerName: customer.name, mode: plan.mode },
        summary: [
          "📤 Send bill to customer",
          `Bill ${order.orderNumber}: ${fmt(Math.round(order.total * 100))}`,
          `To: ${customer.name} (+${plan.to})`,
          plan.mode === "SESSION" ? "As a PDF from your shop's WhatsApp number." : "As your approved bill template with the PDF (the customer hasn't written in the last 24 hours).",
        ].join("\n"),
      };
    },
  },
];

// The PDF a customer gets: the GST tax invoice when there is one, else the
// counter bill. Neither has purchase cost in it.
async function customerPdf(order, shop) {
  if (order.invoiceId) {
    const invoicePdf = require("../emi/services/invoicePdf.service");
    const data = await invoicePdf.loadInvoice(order.userId, order.invoiceId).catch(() => null);
    if (data) return invoicePdf.renderInvoicePdf(data);
  }
  return pdf.billPdf(order, shop);
}

const SHOP_EXECUTORS = {
  async record_payment(ctx, p, idempotencyKey) {
    let result;
    try {
      result = await khata.recordPayment(ctx.userId, {
        customerId: p.customerId,
        amountPaise: p.amountPaise,
        method: p.method,
        expected: p.expected,
        idempotencyKey: `wa:${idempotencyKey}`,
        source: "WHATSAPP",
        createdBy: ctx.userId,
      });
    } catch (error) {
      throw asToolError(error);
    }
    const pay = result.payment;
    return {
      message: [
        `✅ ${fmt(pay.amountPaise)} jama ho gaye (${p.customerName}). Receipt ${pay.receiptNo}.`,
        `Ab baaki udhaar: ${fmt(result.remainingPaise)}`,
        result.partial ? `⚠️ Poora apply nahi ho paya: ${pay.error}. Baaki dashboard mein check kijiye.` : null,
      ]
        .filter(Boolean)
        .join("\n"),
      before: { owedPaise: result.remainingPaise + pay.amountPaise },
      after: { owedPaise: result.remainingPaise, receiptNo: pay.receiptNo, allocations: pay.allocations },
      entityType: "customer",
      entityId: p.customerId,
    };
  },
  async send_payment_reminder(ctx, p) {
    const sent = [];
    const failed = [];
    for (const item of p.items) {
      try {
        await reminders.sendReminder(ctx.userId, item.customerId, { expectedDuePaise: item.duePaise, source: "WHATSAPP", approvedBy: ctx.userId });
        sent.push(item);
      } catch (error) {
        failed.push(`${item.name}: ${error.message}`);
      }
    }
    if (!sent.length) throw new ShopToolError(failed.join(" "));
    return {
      message: [`✅ Reminder bhej diya: ${sent.map((x) => x.name).join(", ")}.`, failed.length ? `⚠️ Nahi gaya: ${failed.join("; ")}` : null, "Payment aane par likhiye, jaise \"Suresh ne 500 diye\"."]
        .filter(Boolean)
        .join("\n"),
      before: null,
      after: { sent: sent.map((x) => x.customerId), failed },
      entityType: "customer",
      entityId: sent.length === 1 ? sent[0].customerId : "bulk",
    };
  },
  async send_bill_to_customer(ctx, p) {
    const { shopInfo } = require("./tools");
    let sent;
    try {
      sent = await delivery.deliver(ctx.userId, p.orderId, { pdfFor: customerPdf, shop: await shopInfo(ctx.userId) });
    } catch (error) {
      throw asToolError(error);
    }
    return {
      message: `✅ Bill ${p.orderNumber} ${p.customerName} ko WhatsApp par bhej diya${sent.mode === "TEMPLATE" ? " (template message)" : ""}.`,
      before: null,
      after: { mode: sent.mode, messageId: sent.messageId },
      entityType: "order",
      entityId: p.orderId,
    };
  },
};

module.exports = { SHOP_TOOLS, SHOP_EXECUTORS, ShopToolError, customerPdf, findSuppliers };
