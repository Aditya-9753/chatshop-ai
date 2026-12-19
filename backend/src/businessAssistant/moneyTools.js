const mongoose = require("mongoose");
const { z } = require("zod");
const Order = require("../models/Order.model");
const Customer = require("../models/Customer.model");
const purchases = require("../purchases/purchase.service");
const supplierPay = require("../purchases/supplierPayment.service");
const expenses = require("../expenses/expense.service");
const { Supplier } = require("../purchases/models");

// WhatsApp tools for money going out and bills going back: paying a
// supplier, shop expenses, cancelling a bill, items returned. Same rules as
// the other tools: every id is re-checked against this shop, and anything
// that changes money or stock is a "write" the owner confirms first.

const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), "Invalid id");
const fmt = (paise) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format((paise || 0) / 100)}`;
const METHOD = { cash: "CASH", upi: "UPI", bank: "BANK" };
const METHOD_LABEL = { CASH: "Cash", UPI: "UPI", BANK: "Bank" };
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const istDay = (d = Date.now()) => new Date(new Date(d).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
const shortDate = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

class MoneyToolError extends Error {}

// Service errors whose message is meant for the owner
const asToolError = (error) => (error.status && error.status < 500 ? new MoneyToolError(error.message) : error);

// ---------- suppliers ----------

async function resolveSupplier(userId, { supplierId, supplier }) {
  if (supplierId) {
    const found = await Supplier.findOne({ tenantId: userId, _id: supplierId }).lean();
    if (!found) throw new MoneyToolError("Supplier not found in this shop.");
    return found;
  }
  const { findSuppliers } = require("./shopTools");
  const found = await findSuppliers(userId, supplier);
  if (!found.length) throw new MoneyToolError(`"${supplier}" naam ka supplier nahi mila. Suppliers purchase bill se bante hain, ya dashboard → Parties → Suppliers mein add kijiye.`);
  if (found.length > 1) {
    throw new MoneyToolError(`More than one supplier matches: ${found.map((s) => `${s.name} (id ${s._id}, owed ${fmt(s.payablePaise)})`).join("; ")}. Ask the owner which one (ask_owner_to_pick with kind supplier).`);
  }
  return found[0];
}

// ---------- bills ----------

// The bill the owner means: by number ("INV-00012", "12", "ORD-…"), the
// customer's latest, or the shop's latest. Invoices first; an order that
// belongs to an invoice is that invoice.
async function findBill(userId, { billNumber, customerId, last }) {
  const { Invoice } = require("../emi/models/sales");
  const tenantId = new mongoose.Types.ObjectId(String(userId));
  if (billNumber) {
    const raw = String(billNumber).trim();
    const exact = new RegExp(`^${escapeRegex(raw)}$`, "i");
    const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
    const tail = digits ? new RegExp(`\\D0*${digits}$`) : null;
    let invoices = await Invoice.find({ tenantId, invoiceNo: exact }).limit(2);
    if (!invoices.length && tail) invoices = await Invoice.find({ tenantId, invoiceNo: tail }).sort({ createdAt: -1 }).limit(5);
    if (invoices.length === 1) return { kind: "invoice", invoice: invoices[0] };
    if (invoices.length > 1) throw new MoneyToolError(`Several bills match ${raw}: ${invoices.map((i) => `${i.invoiceNo} (${i.customer?.name}, ${fmt(i.grossTotal)})`).join("; ")}. Ask which one.`);
    const order = await Order.findOne({ userId: tenantId, orderNumber: exact });
    if (order) return order.invoiceId ? { kind: "invoice", invoice: await Invoice.findOne({ tenantId, _id: order.invoiceId }) } : { kind: "order", order };
    throw new MoneyToolError(`Bill ${raw} nahi mila. Customer ka naam batayiye, uska last bill dekh leta hoon.`);
  }
  const since = new Date(Date.now() - 90 * 24 * 3600 * 1000);
  const invoiceFilter = { tenantId, status: { $ne: "CANCELLED" }, createdAt: { $gte: since }, ...(customerId && { customerId }) };
  const orderFilter = { userId: tenantId, invoiceId: null, status: { $ne: "cancelled" }, createdAt: { $gte: since }, ...(customerId && { customerId }) };
  const [invoice, order] = await Promise.all([Invoice.findOne(invoiceFilter).sort({ createdAt: -1 }), Order.findOne(orderFilter).sort({ createdAt: -1 })]);
  const pick = invoice && (!order || invoice.createdAt >= order.createdAt) ? { kind: "invoice", invoice } : order ? { kind: "order", order } : null;
  if (!pick) throw new MoneyToolError(customerId ? "Is customer ka pichhle 90 din me koi bill nahi mila." : "Pichhle 90 din me koi bill nahi mila.");
  if (!customerId && !last) throw new MoneyToolError("Which bill? Give billNumber, customerId, or last: true.");
  return pick;
}

const billLabel = (b) =>
  b.kind === "invoice"
    ? `${b.invoice.invoiceNo} · ${b.invoice.customer?.name || "Customer"} · ${fmt(b.invoice.grossTotal)} · ${shortDate(b.invoice.createdAt)}`
    : `${b.order.orderNumber} · ${fmt(Math.round(b.order.total * 100))} · ${shortDate(b.order.createdAt)}`;

async function ownerBillingReq(userId) {
  const { gstContext } = require("./billing");
  const gst = await gstContext(userId);
  if (!gst) throw new MoneyToolError("Billing abhi set up nahi hai. Dashboard mein Billing ek baar kholiye.");
  return gst.req;
}

// Which lines of the bill came back: by line number or item name; qty
// defaults to all that is left of that line
function matchReturnLines(invoice, items) {
  const open = invoice.lines.map((l, index) => ({ l, index, left: Math.round((l.qty - (l.returnedQty || 0)) * 1000) / 1000 })).filter((x) => x.left > 0);
  const listing = () => open.map((x) => `${x.index + 1}. ${x.l.name}${x.l.imei ? ` (IMEI …${x.l.imei.slice(-4)})` : ""} × ${x.left}`).join("; ");
  return items.map((item) => {
    let found;
    if (item.line) {
      found = open.find((x) => x.index === item.line - 1);
      if (!found) throw new MoneyToolError(`Line ${item.line} is not on the bill (or already returned). Lines: ${listing()}`);
    } else {
      const words = String(item.name || "").toLowerCase().split(/\s+/).filter(Boolean);
      const hits = open.filter((x) => words.every((w) => x.l.name.toLowerCase().includes(w)));
      if (!hits.length) throw new MoneyToolError(`"${item.name}" is not on bill ${invoice.invoiceNo}. Lines: ${listing()}`);
      if (hits.length > 1) throw new MoneyToolError(`"${item.name}" matches several lines: ${hits.map((x) => `${x.index + 1}. ${x.l.name} × ${x.left}`).join("; ")}. Ask which one and pass line.`);
      found = hits[0];
    }
    return { index: found.index, qty: item.qty ?? found.left };
  });
}

// ---------- tools ----------

const MONEY_TOOLS = [
  {
    name: "pay_supplier",
    group: "inventory",
    kind: "write",
    description:
      "Record money the shop paid a supplier against what it owes them ('Gupta Traders ko 5000 de diye', 'supplier ko 2000 UPI kiya'). supplier: name as the owner said it (or supplierId). amount in rupees; method cash (default), upi or bank. Shows how much was owed and what will be left before saving.",
    parameters: {
      type: "object",
      properties: { supplier: { type: "string" }, supplierId: { type: "string" }, amount: { type: "number", description: "Rupees" }, method: { type: "string", enum: ["cash", "upi", "bank"] }, note: { type: "string" } },
      required: ["amount"],
    },
    schema: z
      .object({ supplier: z.string().trim().min(1).max(80).optional(), supplierId: objectId.optional(), amount: z.number().positive().max(1e8), method: z.enum(["cash", "upi", "bank"]).optional(), note: z.string().trim().max(200).optional() })
      .refine((a) => a.supplier || a.supplierId, "Give the supplier's name or supplierId"),
    prepare: async (ctx, { supplier, supplierId, amount, method = "cash", note }) => {
      const s = await resolveSupplier(ctx.userId, { supplier, supplierId });
      const amountPaise = Math.round(amount * 100);
      if (!s.payablePaise) throw new MoneyToolError(`${s.name} ka kuch baaki nahi hai (purchase bills ke hisaab se).`);
      if (amountPaise > s.payablePaise) throw new MoneyToolError(`${s.name} ko sirf ${fmt(s.payablePaise)} dena baaki hai; ${fmt(amountPaise)} zyada hai.`);
      return {
        actionType: "pay_supplier",
        payload: { supplierId: String(s._id), supplierName: s.name, amountPaise, method: METHOD[method], note, expectedPayablePaise: s.payablePaise },
        summary: [`🧾 Payment to ${s.name}`, `Amount: ${fmt(amountPaise)} (${METHOD_LABEL[METHOD[method]]})`, `Owed before: ${fmt(s.payablePaise)}`, `Owed after: ${fmt(s.payablePaise - amountPaise)}`, note ? `Note: ${note}` : null]
          .filter(Boolean)
          .join("\n"),
      };
    },
  },
  {
    name: "add_expense",
    group: "billing",
    kind: "write",
    description:
      "Record a shop expense (money spent running the shop, not stock bought): 'aaj 1200 bijli ka bill diya', 'staff ko 8000 salary di', '50 rupay chai'. amount in rupees; category one of RENT, SALARY, ELECTRICITY, TRANSPORT, TEA_SNACKS, REPAIRS, PHONE_INTERNET, PACKING, OTHER; method cash (default), upi or bank; date YYYY-MM-DD only if not today. Reports take expenses off gross profit to show net profit. Buying stock from a supplier is a purchase bill, not an expense.",
    parameters: {
      type: "object",
      properties: {
        amount: { type: "number", description: "Rupees" },
        category: { type: "string", enum: Object.keys(expenses.CATEGORIES) },
        method: { type: "string", enum: ["cash", "upi", "bank"] },
        date: { type: "string", description: "YYYY-MM-DD, only if not today" },
        note: { type: "string" },
      },
      required: ["amount", "category"],
    },
    schema: z.object({
      amount: z.number().positive().max(1e8),
      category: z.enum(Object.keys(expenses.CATEGORIES)),
      method: z.enum(["cash", "upi", "bank"]).optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      note: z.string().trim().max(200).optional(),
    }),
    prepare: async (ctx, { amount, category, method = "cash", date, note }) => {
      const day = date || istDay();
      if (day > istDay()) throw new MoneyToolError("Expense ki date aaj ya pehle ki honi chahiye.");
      const amountPaise = Math.round(amount * 100);
      return {
        actionType: "add_expense",
        payload: { amountPaise, category, method: METHOD[method], date: day, note },
        summary: [
          `💸 Shop expense`,
          `${expenses.CATEGORIES[category]}: ${fmt(amountPaise)} (${METHOD_LABEL[METHOD[method]]})`,
          `Date: ${shortDate(`${day}T12:00:00+05:30`)}`,
          note ? `Note: ${note}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
      };
    },
  },
  {
    name: "list_expenses",
    group: "billing",
    kind: "read",
    description: "Shop expenses for a period ('is mahine kitna kharcha hua', 'aaj ke kharche'): total, by category, and the latest entries. from/to YYYY-MM-DD (India dates, inclusive); default this month.",
    parameters: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } } },
    schema: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
    run: async (ctx, { from, to }) => {
      const range = { from: from || `${istDay().slice(0, 7)}-01`, to: to || istDay() };
      const list = await expenses.listExpenses(ctx.userId, range);
      return {
        ...range,
        total: list.totalPaise / 100,
        byCategory: list.byCategory.map((c) => ({ category: c.label, amount: c.totalPaise / 100, entries: c.count })),
        latest: list.rows.slice(0, 10).map((e) => ({ date: e.date, category: expenses.CATEGORIES[e.category], amount: e.amountPaise / 100, method: e.method, note: e.note })),
      };
    },
  },
  {
    name: "cancel_bill",
    group: "billing",
    kind: "write",
    description:
      "Cancel a whole sale bill ('bill INV-00012 cancel karo', 'Ramesh ka last bill cancel', 'abhi wala bill galat bana, cancel karo'). Give billNumber, or customerId (their latest bill), or last: true (the shop's latest bill). Stock comes back and the bill stops counting in sales and udhaar. For only some items coming back, use return_items instead. reason: a few words.",
    parameters: {
      type: "object",
      properties: { billNumber: { type: "string" }, customerId: { type: "string" }, last: { type: "boolean" }, reason: { type: "string" } },
    },
    schema: z
      .object({ billNumber: z.string().trim().min(1).max(40).optional(), customerId: objectId.optional(), last: z.boolean().optional(), reason: z.string().trim().max(200).optional() })
      .refine((a) => a.billNumber || a.customerId || a.last, "Give billNumber, customerId or last: true"),
    prepare: async (ctx, { billNumber, customerId, last, reason }) => {
      if (customerId && !(await Customer.exists({ _id: customerId, userId: ctx.userId }))) throw new MoneyToolError("Customer not found in this shop.");
      const bill = await findBill(ctx.userId, { billNumber, customerId, last });
      const why = reason && reason.length >= 3 ? reason : "Cancelled on WhatsApp";
      if (bill.kind === "invoice") {
        const inv = bill.invoice;
        if (inv.status === "CANCELLED") throw new MoneyToolError(`Bill ${inv.invoiceNo} pehle hi cancel hai.`);
        if (!["NONE", "CREDIT"].includes(inv.financeType)) throw new MoneyToolError("EMI / finance wala bill WhatsApp se cancel nahi hota; dashboard se kijiye.");
        const paid = inv.grossTotal - (inv.returnedTotal || 0) - (inv.balanceDue || 0);
        return {
          actionType: "cancel_bill",
          payload: { kind: "invoice", id: String(inv._id), number: inv.invoiceNo, reason: why },
          summary: [
            `❌ Cancel bill ${billLabel(bill)}`,
            ...inv.lines.slice(0, 10).map((l) => `• ${l.name} × ${l.qty - (l.returnedQty || 0)}`),
            "",
            "Stock wapas aayega. Sales aur udhaar se hat jayega.",
            paid > 0 ? `Customer ko ${fmt(paid)} wapas dena hoga (jo unhone diya tha).` : null,
            `Reason: ${why}`,
          ]
            .filter((l) => l !== null)
            .join("\n"),
        };
      }
      const o = bill.order;
      return {
        actionType: "cancel_bill",
        payload: { kind: "order", id: String(o._id), number: o.orderNumber, reason: why },
        summary: [
          `❌ Cancel bill ${billLabel(bill)}`,
          ...(o.items || []).slice(0, 10).map((i) => `• ${i.name} × ${i.quantity}`),
          "",
          "Stock wapas aayega. Sales aur udhaar se hat jayega.",
          o.paymentStatus === "paid" ? `Customer ko ${fmt(Math.round(o.total * 100))} wapas dena hoga.` : null,
        ]
          .filter((l) => l !== null)
          .join("\n"),
      };
    },
  },
  {
    name: "return_items",
    group: "billing",
    kind: "write",
    description:
      "Some items of a sale bill came back ('Ramesh ne 1 sabun wapas kiya', 'INV-00012 se 2 kg chini return'). Find the bill with billNumber, or customerId (their latest bill), or last: true. items: [{ name (as on the bill) or line (bill line number), qty (default: all of that line) }]. Money goes first off what the customer still owes on that bill; the rest is refunded by refundMethod cash (default), upi or bank. Stock comes back. For the whole bill, cancel_bill is simpler.",
    parameters: {
      type: "object",
      properties: {
        billNumber: { type: "string" },
        customerId: { type: "string" },
        last: { type: "boolean" },
        items: { type: "array", items: { type: "object", properties: { name: { type: "string" }, line: { type: "integer" }, qty: { type: "number" } } } },
        refundMethod: { type: "string", enum: ["cash", "upi", "bank"] },
        reason: { type: "string" },
      },
      required: ["items"],
    },
    schema: z
      .object({
        billNumber: z.string().trim().min(1).max(40).optional(),
        customerId: objectId.optional(),
        last: z.boolean().optional(),
        items: z.array(z.object({ name: z.string().trim().min(1).max(80).optional(), line: z.number().int().min(1).max(500).optional(), qty: z.number().positive().max(1e6).optional() }).refine((i) => i.name || i.line, "Give the item's name or line")).min(1).max(30),
        refundMethod: z.enum(["cash", "upi", "bank"]).optional(),
        reason: z.string().trim().max(200).optional(),
      })
      .refine((a) => a.billNumber || a.customerId || a.last, "Give billNumber, customerId or last: true"),
    prepare: async (ctx, { billNumber, customerId, last, items, refundMethod = "cash", reason }) => {
      if (customerId && !(await Customer.exists({ _id: customerId, userId: ctx.userId }))) throw new MoneyToolError("Customer not found in this shop.");
      const bill = await findBill(ctx.userId, { billNumber, customerId, last });
      if (bill.kind !== "invoice") {
        throw new MoneyToolError(`Bill ${bill.order.orderNumber} purane tareeke ka hai; isme kuch items ka return nahi hota. Poora bill cancel kar sakte hain (cancel_bill).`);
      }
      const inv = bill.invoice;
      const lines = matchReturnLines(inv, items);
      const { planReturn } = require("../emi/services/return.service");
      let plan;
      try {
        plan = planReturn(inv, lines);
      } catch (error) {
        throw asToolError(error);
      }
      const method = METHOD[refundMethod];
      return {
        actionType: "return_items",
        payload: { invoiceId: String(inv._id), invoiceNo: inv.invoiceNo, items: lines, refundMethod: method, reason, expectedTotal: plan.total },
        summary: [
          `↩️ Return on bill ${billLabel(bill)}`,
          ...plan.lines.map((l) => `• ${l.name} × ${l.qty}${l.unit && l.unit !== "pc" ? ` ${l.unit}` : ""}: ${fmt(l.gross)}`),
          "",
          `Return value: ${fmt(plan.total)}`,
          plan.dueReduced ? `Udhaar se kam: ${fmt(plan.dueReduced)}` : null,
          plan.refund ? `Customer ko wapas dena: ${fmt(plan.refund)} (${METHOD_LABEL[method]})` : null,
          "Stock wapas aayega.",
        ]
          .filter((l) => l !== null)
          .join("\n"),
      };
    },
  },
];

const MONEY_EXECUTORS = {
  async pay_supplier(ctx, p, idempotencyKey) {
    let result;
    try {
      const req = await purchases.ownerReq(ctx.userId);
      result = await supplierPay.paySupplier(req, p.supplierId, { amountPaise: p.amountPaise, method: p.method, note: p.note, source: "WHATSAPP", expectedPayablePaise: p.expectedPayablePaise }, `wa:${idempotencyKey}`);
    } catch (error) {
      throw asToolError(error);
    }
    return {
      message: `✅ ${p.supplierName} ko ${fmt(p.amountPaise)} diye (${result.payment.paymentNo}).\nAb ${p.supplierName} ka baaki: ${fmt(result.supplier.payablePaise)}`,
      before: { payablePaise: p.expectedPayablePaise },
      after: { payablePaise: result.supplier.payablePaise, paymentNo: result.payment.paymentNo },
      entityType: "supplier",
      entityId: p.supplierId,
    };
  },
  async add_expense(ctx, p, idempotencyKey) {
    let expense;
    try {
      expense = await expenses.addExpense(ctx.userId, { ...p, source: "WHATSAPP" }, `wa:${idempotencyKey}`);
    } catch (error) {
      throw asToolError(error);
    }
    return {
      message: `✅ Kharcha likh liya: ${expenses.CATEGORIES[p.category]} ${fmt(p.amountPaise)}. Reports mein net profit se kat jayega.`,
      before: null,
      after: { expenseId: String(expense._id) },
      entityType: "expense",
      entityId: String(expense._id),
    };
  },
  async cancel_bill(ctx, p) {
    if (p.kind === "invoice") {
      const req = await ownerBillingReq(ctx.userId);
      const { requestInvoiceCancel } = require("../emi/services/approval.service");
      try {
        await requestInvoiceCancel(req, p.id, p.reason);
      } catch (error) {
        throw asToolError(error);
      }
    } else {
      const orderService = require("../services/order.service");
      const order = await Order.findOne({ _id: p.id, userId: ctx.userId });
      if (!order) throw new MoneyToolError("Bill nahi mila.");
      if (order.status === "cancelled") throw new MoneyToolError(`Bill ${p.number} pehle hi cancel hai.`);
      await orderService.updateOrderStatus(ctx.userId, p.id, { status: "cancelled" });
    }
    return {
      message: `✅ Bill ${p.number} cancel ho gaya. Stock wapas aa gaya.`,
      before: { status: "active" },
      after: { status: "cancelled" },
      entityType: p.kind,
      entityId: p.id,
    };
  },
  async return_items(ctx, p, idempotencyKey) {
    const req = await ownerBillingReq(ctx.userId);
    const { returnItems } = require("../emi/services/return.service");
    let result;
    try {
      result = await returnItems(req, p.invoiceId, { items: p.items, refundMethod: p.refundMethod, reason: p.reason, expectedTotal: p.expectedTotal }, `wa:${idempotencyKey}`);
    } catch (error) {
      throw asToolError(error);
    }
    const r = result.return;
    return {
      message: [
        `✅ Return ${r.returnNo} ho gaya: ${fmt(r.total)}. Stock wapas aa gaya.`,
        r.dueReduced ? `Udhaar ${fmt(r.dueReduced)} kam hua.` : null,
        r.refund ? `Customer ko ${fmt(r.refund)} (${METHOD_LABEL[r.refundMethod] || "Cash"}) wapas dijiye.` : null,
      ]
        .filter(Boolean)
        .join("\n"),
      before: null,
      after: { returnNo: r.returnNo, total: r.total, refund: r.refund, dueReduced: r.dueReduced },
      entityType: "invoice",
      entityId: p.invoiceId,
    };
  },
};

module.exports = { MONEY_TOOLS, MONEY_EXECUTORS, MoneyToolError, findBill };
