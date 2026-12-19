const mongoose = require("mongoose");
const Order = require("../models/Order.model");
const Product = require("../models/Product.model");
const { ORDER_MATCH } = require("../utils/revenue");

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const rupees = (n) => Math.round(n * 100) / 100;
const NUM = ["double", "int", "long", "decimal"];
const LOW_STOCK = 5;

/**
 * Gross profit of the bills in [start, end) matching `match` (default: every
 * bill that isn't cancelled, paid or on udhaar). Lines billed since
 * customer-wise pricing carry their own snapshot (sale value without GST and
 * the purchase cost at that moment), so later price or cost changes don't
 * rewrite old profit. Older lines fall back to the product's cost price today.
 * Lines without any known cost are left out of profit (coverage tells how much
 * of the sales value was costed).
 */
async function profitFor(userId, { start, end, match = ORDER_MATCH, topItems = 0 }) {
  const stages = [
    { $match: { userId: oid(userId), createdAt: { $gte: start, $lt: end }, ...match } },
    { $unwind: "$items" },
    { $lookup: { from: "products", localField: "items.productId", foreignField: "_id", as: "product" } },
    {
      $set: {
        snap: { $in: [{ $type: "$items.netPaise" }, NUM] },
        legacyCost: { $first: "$product.costPrice" },
        line: { $ifNull: ["$items.total", { $multiply: ["$items.price", "$items.quantity"] }] },
      },
    },
    {
      $set: {
        revenue: { $cond: ["$snap", { $divide: ["$items.netPaise", 100] }, "$line"] },
        costed: { $cond: ["$snap", { $in: [{ $type: "$items.costPaise" }, NUM] }, { $in: [{ $type: "$legacyCost" }, NUM] }] },
        costValue: {
          $cond: ["$snap", { $divide: [{ $ifNull: ["$items.costPaise", 0] }, 100] }, { $multiply: [{ $ifNull: ["$legacyCost", 0] }, "$items.quantity"] }],
        },
      },
    },
  ];
  const [totals] = await Order.aggregate([
    ...stages,
    {
      $group: {
        _id: null,
        itemRevenue: { $sum: "$revenue" },
        costedRevenue: { $sum: { $cond: ["$costed", "$revenue", 0] } },
        cost: { $sum: { $cond: ["$costed", "$costValue", 0] } },
        legacyRevenue: { $sum: { $cond: ["$snap", 0, "$revenue"] } },
      },
    },
  ]);
  const t = totals || { itemRevenue: 0, costedRevenue: 0, cost: 0, legacyRevenue: 0 };
  const coverage = t.itemRevenue ? t.costedRevenue / t.itemRevenue : 0;
  const result = {
    salesWithoutGst: rupees(t.itemRevenue),
    costedSales: rupees(t.costedRevenue),
    cost: rupees(t.cost),
    grossProfit: coverage > 0 ? rupees(t.costedRevenue - t.cost) : null,
    marginPct: coverage > 0 && t.costedRevenue > 0 ? Math.round(((t.costedRevenue - t.cost) / t.costedRevenue) * 1000) / 10 : null,
    coveragePct: Math.round(coverage * 100),
    legacySales: rupees(t.legacyRevenue),
  };

  if (topItems) {
    const rows = await Order.aggregate([
      ...stages,
      { $match: { costed: true } },
      { $group: { _id: { $ifNull: ["$items.productId", "$items.name"] }, name: { $first: "$items.name" }, quantity: { $sum: "$items.quantity" }, sales: { $sum: "$revenue" }, cost: { $sum: "$costValue" } } },
      { $set: { profit: { $subtract: ["$sales", "$cost"] } } },
      { $sort: { profit: -1 } },
      { $limit: topItems },
    ]);
    result.topItems = rows.map((r) => ({
      // IMEI lines carry "(IMEI …)" in their name; the item is the same
      name: String(r.name || "Item").replace(/\s*\(IMEI [^)]*\)$/, ""),
      quantity: Math.round(r.quantity * 1000) / 1000,
      sales: rupees(r.sales),
      profit: rupees(r.profit),
      marginPct: r.sales > 0 ? Math.round(((r.sales - r.cost) / r.sales) * 1000) / 10 : null,
    }));
  }
  return result;
}

// Bills in the period: all of them (cash + udhaar), and what is still unpaid
async function salesFor(userId, { start, end }) {
  const [row] = await Order.aggregate([
    { $match: { userId: oid(userId), createdAt: { $gte: start, $lt: end }, ...ORDER_MATCH } },
    // A bill made in Billing keeps its balance on the invoice (EMI/pay later)
    { $lookup: { from: "invoices", localField: "invoiceId", foreignField: "_id", as: "invoice", pipeline: [{ $project: { balanceDue: 1, financeType: 1 } }] } },
    {
      $set: {
        due: {
          $cond: [
            { $gt: [{ $size: "$invoice" }, 0] },
            // EMI and NBFC are financed, not shop udhaar
            { $cond: [{ $eq: [{ $first: "$invoice.financeType" }, "CREDIT"] }, { $divide: [{ $ifNull: [{ $first: "$invoice.balanceDue" }, 0] }, 100] }, 0] },
            {
              $cond: [
                { $eq: ["$paymentStatus", "paid"] },
                0,
                { $max: [0, { $subtract: ["$total", { $divide: [{ $ifNull: ["$amountPaidPaise", 0] }, 100] }] }] },
              ],
            },
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        total: { $sum: "$total" },
        bills: { $sum: 1 },
        udhaarBills: { $sum: { $cond: [{ $gt: ["$due", 0] }, 1, 0] } },
        onUdhaar: { $sum: "$due" },
      },
    },
  ]);
  const r = row || { total: 0, bills: 0, udhaarBills: 0, onUdhaar: 0 };
  return {
    total: rupees(r.total),
    bills: r.bills,
    averageBill: r.bills ? rupees(r.total / r.bills) : 0,
    onUdhaar: rupees(r.onUdhaar),
    received: rupees(r.total - r.onUdhaar),
    udhaarBills: r.udhaarBills,
  };
}

// What the stock on the shelf cost (avg purchase cost, else the cost price)
async function stockValue(userId) {
  const [row] = await Product.aggregate([
    { $match: { userId: oid(userId), isActive: { $ne: false } } },
    {
      $set: {
        qty: { $max: [0, { $ifNull: ["$stock", 0] }] },
        // A missing cost must end up null (not "missing") for the checks below
        unitCost: { $ifNull: [{ $divide: ["$avgCostPaise", 100] }, "$costPrice", null] },
      },
    },
    {
      $group: {
        _id: null,
        value: { $sum: { $cond: [{ $ne: ["$unitCost", null] }, { $multiply: ["$qty", "$unitCost"] }, 0] } },
        items: { $sum: 1 },
        withoutCost: { $sum: { $cond: [{ $eq: ["$unitCost", null] }, 1, 0] } },
        lowStock: { $sum: { $cond: [{ $lte: ["$qty", LOW_STOCK] }, 1, 0] } },
      },
    },
  ]);
  const r = row || { value: 0, items: 0, withoutCost: 0, lowStock: 0 };
  return { value: rupees(r.value), items: r.items, withoutCost: r.withoutCost, lowStock: r.lowStock, lowStockThreshold: LOW_STOCK };
}

// What the shop owes its suppliers (confirmed purchase bills not paid yet)
async function supplierPayable(userId) {
  const { Supplier } = require("../purchases/models");
  const rows = await Supplier.find({ tenantId: oid(userId), payablePaise: { $gt: 0 } }).sort({ payablePaise: -1 }).select("name payablePaise").lean();
  return {
    total: rupees(rows.reduce((s, r) => s + r.payablePaise, 0) / 100),
    count: rows.length,
    top: rows.slice(0, 5).map((r) => ({ supplierId: String(r._id), name: r.name, due: rupees(r.payablePaise / 100) })),
  };
}

/**
 * The shopkeeper's business view for a period: sales (cash + udhaar), gross
 * profit, money customers owe, money owed to suppliers and stock value.
 * Udhaar, payables and stock are as of now, not for the period.
 */
async function summary(userId, { start, end }) {
  const khata = require("../khata/khata.service");
  const [sales, profit, udhaar, payable, stock, spent] = await Promise.all([
    salesFor(userId, { start, end }),
    profitFor(userId, { start, end, topItems: 5 }),
    khata.balances(userId, { limit: 5 }),
    supplierPayable(userId),
    stockValue(userId),
    require("../expenses/expense.service").totalFor(userId, { start, end }),
  ]);
  const expensesTotal = rupees(spent.totalPaise / 100);
  return {
    period: { start, end },
    sales,
    profit,
    // Net profit = gross profit − shop expenses (null while profit is unknown)
    expenses: { total: expensesTotal, byCategory: spent.byCategory.map((c) => ({ category: c.category, label: c.label, total: rupees(c.totalPaise / 100), count: c.count })) },
    netProfit: profit.grossProfit === null ? null : rupees(profit.grossProfit - expensesTotal),
    udhaar: {
      total: rupees(udhaar.totalPaise / 100),
      customers: udhaar.customerCount,
      top: udhaar.customers.map((c) => ({ customerId: c.customerId, name: c.name, due: rupees(c.duePaise / 100), oldest: c.oldest })),
    },
    payable,
    stock,
  };
}

module.exports = { profitFor, salesFor, stockValue, supplierPayable, summary, LOW_STOCK };
