const Product = require("../../models/Product.model");
const Customer = require("../../models/Customer.model");
const { Invoice, Payment, InventoryItem } = require("../models/sales");
const { EmiContract, EmiInstallment, NbfcCase, JournalEntry, Approval } = require("../models/finance");
const { trialBalance, ACC, ACCOUNT_NAMES } = require("../domain/ledger");
const { unpaidOf, totalOf, addMonths } = require("../domain/emi");
const { BUCKETS } = require("../domain/overdue");
const { scoped, today, AppError } = require("../utils/helpers");
const { agentOnly, can } = require("../middleware/rbac");

const LIVE_INVOICE = { status: { $ne: "CANCELLED" } };

const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

async function dashboard(req) {
  const base = scoped(req);
  const day = today();
  const from = addDays(day, -13);

  const [salesToday, collectionsToday, overdue, book, approvals, nbfcPending, series, buckets, dues] = await Promise.all([
    Invoice.aggregate([{ $match: { ...base, ...LIVE_INVOICE, date: day } }, { $group: { _id: null, count: { $sum: 1 }, gross: { $sum: "$grossTotal" } } }]),
    Payment.aggregate([
      { $match: { ...base, date: day, purpose: { $in: ["EMI", "FORECLOSURE", "DUE"] }, status: { $ne: "REVERSED" } } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$amount" } } },
    ]),
    EmiInstallment.find({ ...base, status: "OVERDUE" }).lean(),
    EmiContract.aggregate([
      { $match: { ...base, status: "ACTIVE" } },
      { $group: { _id: null, count: { $sum: 1 }, outstanding: { $sum: { $subtract: ["$principal", "$paidPrincipal"] } } } },
    ]),
    Approval.countDocuments({ ...base, status: "PENDING" }),
    NbfcCase.aggregate([
      { $match: { ...base, status: { $in: ["LOGIN", "APPROVED", "DO_RECEIVED"] } } },
      { $group: { _id: null, count: { $sum: 1 }, payout: { $sum: "$expectedPayout" } } },
    ]),
    Invoice.aggregate([
      { $match: { ...base, ...LIVE_INVOICE, date: { $gte: from, $lte: day } } },
      { $group: { _id: "$date", gross: { $sum: "$grossTotal" }, count: { $sum: 1 } } },
    ]),
    EmiContract.aggregate([{ $match: { ...base, status: "ACTIVE" } }, { $group: { _id: "$bucket", count: { $sum: 1 } } }]),
    // Pay-later balances still owed, and how much of that is past due
    Invoice.aggregate([
      { $match: { ...base, status: { $in: ["UNPAID", "PARTIALLY_PAID"] }, balanceDue: { $gt: 0 } } },
      { $group: { _id: { $lt: ["$dueDate", day] }, count: { $sum: 1 }, amount: { $sum: "$balanceDue" } } },
    ]),
  ]);

  const byDay = new Map(series.map((s) => [s._id, s]));
  return {
    date: day,
    salesToday: { count: salesToday[0]?.count || 0, gross: salesToday[0]?.gross || 0 },
    collectionsToday: { count: collectionsToday[0]?.count || 0, amount: collectionsToday[0]?.amount || 0 },
    overdue: { count: overdue.length, amount: overdue.reduce((s, i) => s + totalOf(unpaidOf(i)), 0) },
    emiBook: { contracts: book[0]?.count || 0, outstanding: book[0]?.outstanding || 0 },
    pendingApprovals: approvals,
    dues: {
      count: dues.reduce((n, d) => n + d.count, 0),
      amount: dues.reduce((n, d) => n + d.amount, 0),
      overdueCount: dues.find((d) => d._id === true)?.count || 0,
      overdueAmount: dues.find((d) => d._id === true)?.amount || 0,
    },
    nbfcPending: { count: nbfcPending[0]?.count || 0, payout: nbfcPending[0]?.payout || 0 },
    sales14d: Array.from({ length: 14 }, (_, i) => {
      const date = addDays(from, i);
      return { date, gross: byDay.get(date)?.gross || 0, count: byDay.get(date)?.count || 0 };
    }),
    buckets: BUCKETS.map((b) => ({ bucket: b, count: buckets.find((x) => x._id === b)?.count || 0 })),
  };
}

// Active EMI book by DPD bucket: contracts, principal outstanding, overdue dues
async function emiAging(req) {
  const base = scoped(req);
  if (agentOnly(req)) base.assignedAgentId = req.user._id;
  const contracts = await EmiContract.find({ ...base, status: "ACTIVE" }).lean();
  const overdue = await EmiInstallment.find({ tenantId: base.tenantId, contractId: { $in: contracts.map((c) => c._id) }, status: "OVERDUE" }).lean();
  const overdueByContract = new Map();
  for (const i of overdue) overdueByContract.set(String(i.contractId), (overdueByContract.get(String(i.contractId)) || 0) + totalOf(unpaidOf(i)));

  return BUCKETS.map((b) => {
    const rows = contracts.filter((c) => c.bucket === b);
    return {
      bucket: b,
      contracts: rows.length,
      outstandingPrincipal: rows.reduce((s, c) => s + c.principal - c.paidPrincipal, 0),
      overdueAmount: rows.reduce((s, c) => s + (overdueByContract.get(String(c._id)) || 0), 0),
    };
  });
}

/**
 * GST for one month (YYYY-MM): output tax from the journals (sales, EMI
 * interest, foreclosure charges, minus reversals), input tax credit on card
 * fees and subvention, and a rate-wise table of the month's invoices.
 */
async function gstSummary(req, month) {
  if (!/^\d{4}-\d{2}$/.test(month || "")) throw new AppError(400, "month=YYYY-MM do");
  const base = scoped(req);
  const from = `${month}-01`;
  const to = addMonths(from, 1);

  const [journals, invoices] = await Promise.all([
    JournalEntry.find({ ...base, date: { $gte: from, $lt: to } }).lean(),
    Invoice.find({ ...base, ...LIVE_INVOICE, date: { $gte: from, $lt: to } }).lean(),
  ]);

  const output = { cgst: 0, sgst: 0, igst: 0 };
  const byEvent = {};
  let inputGst = 0;
  for (const j of journals) {
    for (const l of j.lines) {
      const net = l.cr - l.dr;
      const key = l.account === ACC.OUTPUT_CGST ? "cgst" : l.account === ACC.OUTPUT_SGST ? "sgst" : l.account === ACC.OUTPUT_IGST ? "igst" : null;
      if (key) {
        output[key] += net;
        byEvent[j.event] = (byEvent[j.event] || 0) + net;
      }
      if (l.account === ACC.INPUT_GST) inputGst += l.dr - l.cr;
    }
  }

  const rates = {};
  // Bills without GST: their sale value, kept out of the GST rate table
  const withoutGst = { value: 0, invoices: 0 };
  for (const inv of invoices) {
    if (inv.taxMode === "NONE") {
      withoutGst.value += inv.grossTotal - (inv.returnedTotal || 0);
      withoutGst.invoices += 1;
      continue;
    }
    for (const l of inv.lines) {
      const r = (rates[l.gstRatePct] ||= { ratePct: l.gstRatePct, taxable: 0, cgst: 0, sgst: 0, igst: 0, invoices: new Set() });
      // Net of items returned (credit notes)
      const back = l.returned || {};
      r.taxable += l.taxable - (back.taxable || 0);
      r.cgst += l.cgst - (back.cgst || 0);
      r.sgst += l.sgst - (back.sgst || 0);
      r.igst += l.igst - (back.igst || 0);
      r.invoices.add(String(inv._id));
    }
  }

  const totalOutput = output.cgst + output.sgst + output.igst;
  return {
    month,
    output,
    totalOutput,
    inputGst,
    netPayable: totalOutput - inputGst,
    byEvent: Object.entries(byEvent).map(([event, amount]) => ({ event, amount })),
    rateWise: Object.values(rates)
      .map(({ invoices: set, ...r }) => ({ ...r, invoices: set.size }))
      .sort((a, b) => a.ratePct - b.ratePct),
    withoutGst,
    invoiceCount: invoices.length,
  };
}

async function trialBalanceReport(req, { asOf } = {}) {
  const filter = scoped(req);
  if (asOf) filter.date = { $lte: asOf };
  const journals = await JournalEntry.find(filter).select("lines").lean();
  return trialBalance(journals);
}

async function ledger(req, { account, from, to, refId, limit = 200 } = {}) {
  const filter = scoped(req);
  if (from || to) filter.date = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  if (account) filter["lines.account"] = account;
  if (refId) filter.refId = refId;
  const entries = await JournalEntry.find(filter).sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 200, 1000)).lean();
  return { entries, accounts: ACCOUNT_NAMES };
}

/**
 * "My work" for shop staff: only what their own role works on.
 * Cashier / Store Admin: my sales and collections today, low stock.
 * Agent: my assigned EMIs, due today and overdue.
 * Accountant: money waiting to settle, today's collections, this month's GST.
 */
async function myWork(req) {
  const roles = new Set(req.emi.roles.map((r) => r.role));
  const base = scoped(req);
  const me = req.user._id;
  const day = today();
  const out = { date: day, roles: [...roles] };
  // What a role the owner made up may do decides which of its work shows
  const custom = { emi: { roles: req.emi.roles.filter((r) => r.role === "CUSTOM") } };
  const customCan = (perm) => can(custom, perm);
  const seesGst = roles.has("ACCOUNTANT") || customCan("ledger.read");

  if (roles.has("CASHIER") || roles.has("STORE_ADMIN") || roles.has("OWNER") || customCan("invoice.create")) {
    const [mySales, myInvoices, myCollections] = await Promise.all([
      Invoice.aggregate([{ $match: { ...base, createdBy: me, date: day, ...LIVE_INVOICE } }, { $group: { _id: null, count: { $sum: 1 }, gross: { $sum: "$grossTotal" } } }]),
      Invoice.find({ ...base, createdBy: me }).sort({ createdAt: -1 }).limit(8).select("invoiceNo date grossTotal status financeType customer.name").lean(),
      Payment.aggregate([
        { $match: { ...base, receivedBy: me, date: day, purpose: { $in: ["EMI", "FORECLOSURE", "DUE"] }, status: { $ne: "REVERSED" } } },
        { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$amount" } } },
      ]),
    ]);
    out.sales = { count: mySales[0]?.count || 0, gross: mySales[0]?.gross || 0, recent: myInvoices };
    out.collections = { count: myCollections[0]?.count || 0, amount: myCollections[0]?.amount || 0 };

    // Low stock in the stores I work at: phones by IMEI, the rest by count
    const products = await Product.find({ userId: req.emi.tenantId, isActive: true }).select("name serialized stock").lean();
    const units = await InventoryItem.aggregate([
      { $match: { ...base, status: "IN_STOCK" } },
      { $group: { _id: "$productId", n: { $sum: 1 } } },
    ]);
    const inStock = new Map(units.map((u) => [String(u._id), u.n]));
    out.lowStock = products
      .map((p) => ({ _id: p._id, name: p.name, available: p.serialized ? inStock.get(String(p._id)) || 0 : p.stock || 0 }))
      .filter((p) => p.available <= 2)
      .sort((a, b) => a.available - b.available);
  }

  // Agents get the contracts assigned to them; a custom role with EMI work
  // gets every active contract of its stores
  const agentWork = roles.has("AGENT");
  if (agentWork || customCan("emi.followup")) {
    const contracts = await EmiContract.find({ ...base, ...(agentWork && { assignedAgentId: me }), status: "ACTIVE" }).select("contractNo customerId emiAmount nextDueDate currentDpd bucket principal paidPrincipal").lean();
    const customers = await Customer.find({ _id: { $in: contracts.map((c) => c.customerId) } }).select("name phone").lean();
    const who = new Map(customers.map((c) => [String(c._id), c]));
    const due = await EmiInstallment.find({ tenantId: base.tenantId, contractId: { $in: contracts.map((c) => c._id) }, status: { $in: ["DUE", "OVERDUE", "UPCOMING"] }, dueDate: { $lte: day } }).lean();
    const dueBy = new Map();
    for (const i of due) dueBy.set(String(i.contractId), (dueBy.get(String(i.contractId)) || 0) + totalOf(unpaidOf(i)));
    const rows = contracts.map((c) => ({ ...c, customer: who.get(String(c.customerId)) || null, dueNow: dueBy.get(String(c._id)) || 0 }));
    const [myCollections] = await Payment.aggregate([
      { $match: { ...base, receivedBy: me, date: day, status: { $ne: "REVERSED" } } },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$amount" } } },
    ]);
    out.agent = {
      scope: agentWork ? "mine" : "store",
      assigned: rows.length,
      dueToday: rows.filter((c) => c.nextDueDate === day),
      overdue: rows.filter((c) => c.currentDpd > 0).sort((a, b) => b.currentDpd - a.currentDpd),
      overdueAmount: rows.reduce((s, c) => s + (c.currentDpd > 0 ? c.dueNow : 0), 0),
      collectedToday: { count: myCollections?.count || 0, amount: myCollections?.amount || 0 },
    };
  }

  if (roles.has("ACCOUNTANT") || customCan("payment.reconcile") || seesGst) {
    const month = day.slice(0, 7);
    const [awaiting, collectedToday, gst] = await Promise.all([
      Payment.aggregate([{ $match: { ...base, status: "CAPTURED" } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$amount" } } }]),
      Payment.aggregate([{ $match: { ...base, date: day, status: { $ne: "REVERSED" } } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$amount" } } }]),
      seesGst ? gstSummary(req, month) : null,
    ]);
    out.accounts = {
      awaitingSettlement: { count: awaiting[0]?.count || 0, amount: awaiting[0]?.amount || 0 },
      collectedToday: { count: collectedToday[0]?.count || 0, amount: collectedToday[0]?.amount || 0 },
      gst: gst && { month, output: gst.totalOutput, input: gst.inputGst, netPayable: gst.netPayable },
    };
  }
  return out;
}

module.exports = { dashboard, emiAging, gstSummary, trialBalanceReport, ledger, myWork };
