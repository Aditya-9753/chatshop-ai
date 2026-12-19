const mongoose = require("mongoose");
const Customer = require("../models/Customer.model");
const Order = require("../models/Order.model");
const { CustomerPayment } = require("./models");

// Udhaar (money customers still owe) and the payments that settle it.
//
// A customer's dues come from two places, never counted twice:
//  - counter bills (Orders) left unpaid, that have no EMI invoice behind them
//  - EMI & Billing pay-later invoices (UNPAID / PARTIALLY_PAID), when EMI &
//    Billing is switched on and approved for the shop
//
// A payment settles the oldest dues first. Each order is updated with a
// guarded write (only if nobody paid it meanwhile); an invoice is settled
// through EMI's own collectDue (receipt, books, 269ST cash limit). WhatsApp
// and the dashboard both come through recordPayment().

const OPEN_INVOICE = ["UNPAID", "PARTIALLY_PAID"];
const MAX_DUES = 200;

class KhataError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const orderDue = (o) => Math.max(0, Math.round((Number(o.total) || 0) * 100) - (o.amountPaidPaise || 0));

// The owner's EMI request context, only when EMI & Billing is approved
const emiContext = (userId) => require("../businessAssistant/billing").gstContext(userId);

/**
 * Everything a customer still owes, oldest first:
 * [{ kind, refId, number, date, totalPaise, paidPaise, duePaise }]
 */
async function openDues(userId, customerId, { emi } = {}) {
  const orders = await Order.find({ userId, customerId, paymentStatus: "pending", status: { $ne: "cancelled" }, invoiceId: null })
    .sort({ createdAt: 1 })
    .limit(MAX_DUES)
    .select("orderNumber total amountPaidPaise createdAt")
    .lean();
  const dues = orders
    .map((o) => ({ kind: "ORDER", refId: String(o._id), number: o.orderNumber, date: o.createdAt, totalPaise: Math.round(o.total * 100), paidPaise: o.amountPaidPaise || 0, duePaise: orderDue(o) }))
    .filter((d) => d.duePaise > 0);

  const ctx = emi === undefined ? await emiContext(userId) : emi;
  if (ctx) {
    const { Invoice } = require("../emi/models/sales");
    const invoices = await Invoice.find({ tenantId: userId, customerId, status: { $in: OPEN_INVOICE }, balanceDue: { $gt: 0 } })
      .sort({ date: 1, createdAt: 1 })
      .limit(MAX_DUES)
      .select("invoiceNo grossTotal amountPaid balanceDue createdAt dueDate")
      .lean();
    for (const i of invoices) {
      dues.push({ kind: "INVOICE", refId: String(i._id), number: i.invoiceNo, date: i.createdAt, dueDate: i.dueDate || null, totalPaise: i.grossTotal, paidPaise: i.amountPaid || 0, duePaise: i.balanceDue });
    }
  }
  return dues.sort((a, b) => new Date(a.date) - new Date(b.date) || String(a.refId).localeCompare(String(b.refId)));
}

/**
 * Pure: split a payment over dues (already oldest first). Throws when there
 * is nothing owed or the amount is more than what is owed (advances aren't
 * kept yet).
 */
function allocate(dues, amountPaise) {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new KhataError("Amount must be more than ₹0.");
  const owed = dues.reduce((s, d) => s + d.duePaise, 0);
  if (!owed) throw new KhataError("Is customer ka koi udhaar baaki nahi hai.");
  if (amountPaise > owed) throw new KhataError(`Sirf ₹${(owed / 100).toLocaleString("en-IN")} baaki hai; isse zyada payment (advance) abhi record nahi hota.`);
  const allocations = [];
  let left = amountPaise;
  for (const d of dues) {
    if (!left) break;
    const take = Math.min(left, d.duePaise);
    allocations.push({ kind: d.kind, refId: d.refId, number: d.number, amountPaise: take, duePaise: d.duePaise, clears: take === d.duePaise });
    left -= take;
  }
  return { allocations, owedPaise: owed, remainingPaise: owed - amountPaise };
}

async function ownCustomer(userId, customerId) {
  if (!mongoose.isValidObjectId(customerId)) throw new KhataError("Invalid customer id", 400);
  const customer = await Customer.findOne({ _id: customerId, userId }).lean();
  if (!customer) throw new KhataError("Customer not found in this shop.", 404);
  return customer;
}

/** What paying this amount would settle (nothing is saved) */
async function planPayment(userId, customerId, amountPaise) {
  const customer = await ownCustomer(userId, customerId);
  const dues = await openDues(userId, customer._id);
  return { customer, ...allocate(dues, amountPaise) };
}

// Same bills, same amounts, and each bill still owed what the owner was
// shown (otherwise the confirmed "udhaar after" would be wrong)
const sameAllocations = (a, b) =>
  a.length === b.length &&
  a.every((x, i) => x.kind === b[i].kind && String(x.refId) === String(b[i].refId) && x.amountPaise === b[i].amountPaise && (b[i].duePaise === undefined || x.duePaise === b[i].duePaise));

/**
 * Record a payment. expected (optional): the allocations the owner saw and
 * confirmed; if the dues changed since, nothing is saved. Runs at most once
 * per idempotencyKey.
 */
async function recordPayment(userId, { customerId, amountPaise, method = "CASH", expected, idempotencyKey, source, note, createdBy }) {
  if (!idempotencyKey) throw new KhataError("Idempotency key required", 400);
  if (!["CASH", "UPI"].includes(method)) throw new KhataError("Payment method must be cash or UPI.");
  const existing = await CustomerPayment.findOne({ userId, idempotencyKey }).lean();
  if (existing) return { duplicate: true, payment: existing };

  const customer = await ownCustomer(userId, customerId);
  const emi = await emiContext(userId);
  const dues = await openDues(userId, customer._id, { emi });
  const plan = allocate(dues, amountPaise);
  if (expected && !sameAllocations(plan.allocations, expected)) {
    throw new KhataError("Is customer ka hisaab abhi badla hai (koi bill ya payment aaya). Please dobara poochiye.", 409);
  }

  const applied = [];
  const undoOrders = async () => {
    for (const a of applied.filter((x) => x.kind === "ORDER").reverse()) {
      await Order.updateOne({ _id: a.refId, userId }, { $set: { amountPaidPaise: a.prevPaid, paymentStatus: "pending" } }).catch(() => {});
    }
  };

  let failure = null;
  // Orders first: they can be undone if anything later fails
  for (const a of plan.allocations.filter((x) => x.kind === "ORDER")) {
    const due = dues.find((d) => d.kind === "ORDER" && d.refId === a.refId);
    const prevPaid = due.paidPaise;
    const paid = prevPaid + a.amountPaise;
    const res = await Order.updateOne(
      { _id: a.refId, userId, paymentStatus: "pending", status: { $ne: "cancelled" }, amountPaidPaise: prevPaid ? prevPaid : { $in: [null, 0] } },
      { $set: { amountPaidPaise: paid, ...(a.clears && { paymentStatus: "paid" }) } }
    );
    if (!res.modifiedCount) {
      failure = new KhataError(`Bill ${a.number} abhi badla hai. Please dobara poochiye.`, 409);
      break;
    }
    applied.push({ ...a, prevPaid });
  }
  if (failure) {
    await undoOrders();
    throw failure;
  }

  const invoiceAllocations = plan.allocations.filter((x) => x.kind === "INVOICE");
  if (invoiceAllocations.length) {
    const dueService = require("../emi/services/dues.service");
    for (const a of invoiceAllocations) {
      try {
        const result = await dueService.collectDue(emi.req, a.refId, { method, amount: a.amountPaise }, `${idempotencyKey}:${a.refId}`);
        applied.push({ ...a, paymentId: result.payment?._id });
      } catch (error) {
        failure = error;
        break;
      }
    }
  }
  // Nothing on an invoice went through: undo the orders and report the error
  if (failure && !applied.some((a) => a.kind === "INVOICE")) {
    await undoOrders();
    throw failure;
  }

  const { nextSeq, pad } = require("../emi/utils/helpers");
  const total = applied.reduce((s, a) => s + a.amountPaise, 0);
  const payment = await CustomerPayment.create({
    userId,
    customerId: customer._id,
    receiptNo: `RCV-${pad(await nextSeq(userId, "KHATA_RECEIPT"))}`,
    amountPaise: total,
    method,
    allocations: applied.map(({ kind, refId, number, amountPaise: amt, paymentId }) => ({ kind, refId, number, amountPaise: amt, paymentId })),
    status: failure ? "PARTIAL" : "DONE",
    error: failure ? String(failure.message || failure).slice(0, 300) : undefined,
    source,
    idempotencyKey,
    note,
    createdBy,
  });
  return {
    payment: payment.toObject(),
    customer: { id: String(customer._id), name: customer.name },
    remainingPaise: plan.owedPaise - total,
    partial: Boolean(failure),
  };
}

/**
 * Who owes how much. customerIds: only these customers. Returns
 * { totalPaise, customers: [{ customerId, name, phone, duePaise, bills, oldest }] }
 * sorted by amount owed (most first).
 */
async function balances(userId, { customerIds, limit = 30 } = {}) {
  const uid = oid(userId);
  const match = { userId: uid, paymentStatus: "pending", status: { $ne: "cancelled" }, invoiceId: null };
  if (customerIds) match.customerId = { $in: customerIds.map(oid) };
  const rows = await Order.aggregate([
    { $match: match },
    { $set: { due: { $subtract: [{ $round: [{ $multiply: ["$total", 100] }, 0] }, { $ifNull: ["$amountPaidPaise", 0] }] } } },
    { $match: { due: { $gt: 0 } } },
    { $group: { _id: "$customerId", due: { $sum: "$due" }, bills: { $sum: 1 }, oldest: { $min: "$createdAt" } } },
  ]);
  const byCustomer = new Map(rows.map((r) => [String(r._id), { duePaise: r.due, bills: r.bills, oldest: r.oldest }]));

  if (await emiContext(userId)) {
    const { Invoice } = require("../emi/models/sales");
    const imatch = { tenantId: uid, status: { $in: OPEN_INVOICE }, balanceDue: { $gt: 0 } };
    if (customerIds) imatch.customerId = { $in: customerIds.map(oid) };
    const inv = await Invoice.aggregate([{ $match: imatch }, { $group: { _id: "$customerId", due: { $sum: "$balanceDue" }, bills: { $sum: 1 }, oldest: { $min: "$createdAt" } } }]);
    for (const r of inv) {
      const cur = byCustomer.get(String(r._id)) || { duePaise: 0, bills: 0, oldest: r.oldest };
      byCustomer.set(String(r._id), { duePaise: cur.duePaise + r.due, bills: cur.bills + r.bills, oldest: cur.oldest < r.oldest ? cur.oldest : r.oldest });
    }
  }

  const customers = await Customer.find({ userId, _id: { $in: [...byCustomer.keys()].map(oid) } }).select("name phone").lean();
  const list = customers
    .map((c) => ({ customerId: String(c._id), name: c.name, phone: c.phone || null, ...byCustomer.get(String(c._id)) }))
    .sort((a, b) => b.duePaise - a.duePaise || a.name.localeCompare(b.name));
  return {
    totalPaise: list.reduce((s, c) => s + c.duePaise, 0),
    customerCount: list.length,
    customers: list.slice(0, Math.min(Math.max(1, limit), 200)),
  };
}

/**
 * The customer's khata statement, oldest first, with a running balance:
 * udhaar bills (debit), payments (credit), and bills marked paid outside the
 * khata. Built from the same records as openDues(), so the closing balance
 * is always what the customer owes. Returns { entries, balancePaise }.
 */
async function ledger(userId, customerId) {
  const customer = await ownCustomer(userId, customerId);
  const entries = [];

  // Counter bills that were given on udhaar (still unpaid, or paid through the khata)
  const orders = await Order.find({
    userId,
    customerId: customer._id,
    invoiceId: null,
    status: { $ne: "cancelled" },
    $or: [{ paymentStatus: "pending" }, { amountPaidPaise: { $gt: 0 } }],
  })
    .select("orderNumber total amountPaidPaise paymentStatus createdAt updatedAt items")
    .lean();
  for (const o of orders) {
    const total = Math.round(o.total * 100);
    entries.push({ date: o.createdAt, kind: "BILL", ref: o.orderNumber, description: `Bill ${o.orderNumber} (${(o.items || []).length} items)`, debitPaise: total, creditPaise: 0 });
    // Marked paid in Orders without a khata payment for the rest
    if (o.paymentStatus === "paid" && (o.amountPaidPaise || 0) < total) {
      entries.push({ date: o.updatedAt, kind: "ADJUSTMENT", ref: o.orderNumber, description: `Bill ${o.orderNumber} marked paid in Orders`, debitPaise: 0, creditPaise: total - (o.amountPaidPaise || 0) });
    }
  }

  // Payments recorded in the khata (one line per receipt, whatever it settled)
  const receipts = await CustomerPayment.find({ userId, customerId: customer._id }).lean();
  const khataEmiPayments = new Set();
  for (const p of receipts) {
    for (const a of p.allocations || []) if (a.paymentId) khataEmiPayments.add(String(a.paymentId));
    entries.push({
      date: p.createdAt,
      kind: "PAYMENT",
      ref: p.receiptNo,
      description: `Payment received (${p.method === "UPI" ? "UPI" : "cash"}) · ${(p.allocations || []).map((a) => a.number).join(", ")}`,
      debitPaise: 0,
      creditPaise: p.amountPaise,
    });
  }

  // EMI & Billing pay-later invoices and the money taken against them there
  if (await emiContext(userId)) {
    const { Invoice, Payment } = require("../emi/models/sales");
    const invoices = await Invoice.find({ tenantId: userId, customerId: customer._id, status: { $ne: "CANCELLED" }, $or: [{ financeType: "CREDIT" }, { status: { $in: OPEN_INVOICE } }] })
      .select("invoiceNo grossTotal createdAt returns")
      .lean();
    if (invoices.length) {
      for (const i of invoices) {
        entries.push({ date: i.createdAt, kind: "BILL", ref: i.invoiceNo, description: `Invoice ${i.invoiceNo}`, debitPaise: i.grossTotal, creditPaise: 0 });
        // Items taken back: off the bill; any money given back is a debit
        for (const r of i.returns || []) {
          entries.push({ date: r.createdAt, kind: "RETURN", ref: r.returnNo, description: `Return ${r.returnNo} (${r.lines.map((l) => `${l.name} × ${l.qty}`).join(", ")})`, debitPaise: 0, creditPaise: r.total });
          if (r.refund) entries.push({ date: r.createdAt, kind: "REFUND", ref: r.returnNo, description: `Refund (${String(r.refundMethod || "cash").toLowerCase()}) · ${r.returnNo}`, debitPaise: r.refund, creditPaise: 0 });
        }
      }
      const paid = await Payment.find({ tenantId: userId, invoiceId: { $in: invoices.map((i) => i._id) }, purpose: { $in: ["SALE", "DUE"] }, status: { $ne: "REVERSED" } })
        .select("receiptNo invoiceId purpose method amount createdAt")
        .lean();
      const numbers = new Map(invoices.map((i) => [String(i._id), i.invoiceNo]));
      for (const p of paid) {
        if (khataEmiPayments.has(String(p._id))) continue;
        entries.push({
          date: p.createdAt,
          kind: "PAYMENT",
          ref: p.receiptNo,
          description: `${p.purpose === "SALE" ? "Paid at sale" : "Payment in EMI & Billing"} (${p.method.toLowerCase()}) · ${numbers.get(String(p.invoiceId))}`,
          debitPaise: 0,
          creditPaise: p.amount,
        });
      }
    }
  }

  // Oldest first; on the same moment a bill comes before its payment
  const order = { BILL: 0, PAYMENT: 1, ADJUSTMENT: 2 };
  entries.sort((a, b) => new Date(a.date) - new Date(b.date) || order[a.kind] - order[b.kind]);
  let balance = 0;
  for (const e of entries) {
    balance += e.debitPaise - e.creditPaise;
    e.balancePaise = balance;
  }
  return { customer: { id: String(customer._id), name: customer.name, phone: customer.phone || null }, entries, balancePaise: balance };
}

async function payments(userId, customerId, { limit = 20 } = {}) {
  await ownCustomer(userId, customerId);
  return CustomerPayment.find({ userId, customerId }).sort({ createdAt: -1 }).limit(Math.min(limit, 100)).lean();
}

module.exports = { openDues, allocate, planPayment, recordPayment, balances, payments, ledger, ownCustomer, KhataError, orderDue };
