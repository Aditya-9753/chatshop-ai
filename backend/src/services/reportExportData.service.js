const mongoose = require("mongoose");
const User = require("../models/User.model");
const Product = require("../models/Product.model");
const Order = require("../models/Order.model");
const Customer = require("../models/Customer.model");
const { Expense, CATEGORIES: EXPENSE_CATEGORIES } = require("../expenses/models");
const { Supplier, PurchaseBill } = require("../purchases/models");
const { ORDER_MATCH } = require("../utils/revenue");
const khata = require("../khata/khata.service");

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const rupees = (n) => Math.round((Number(n) || 0) * 100) / 100;
const NUM_TYPES = ["double", "int", "long", "decimal"];

const MAX_ORDERS = 5000;
const MAX_PRODUCTS = 5000;
const MAX_CUSTOMERS = 5000;
const MAX_EXPENSES = 5000;
const MAX_PURCHASES = 2000;

// Convert Date to YYYY-MM-DD in the given IANA timezone (default Asia/Kolkata)
function dateKeyInTz(date, tz = "Asia/Kolkata") {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(date));
  } catch {
    return new Date(date).toISOString().slice(0, 10);
  }
}

/**
 * Loads complete shop data needed for the full professional Excel report:
 * shop profile, all orders/bills in range, all products/inventory, full product
 * sales & profit breakdown, all customers with period spend & udhaar dues,
 * all suppliers + confirmed purchase bills in range, and all expenses in range.
 */
async function loadExportData(userId, { start, end, tz = "Asia/Kolkata" }) {
  const uid = oid(userId);
  const fromDay = dateKeyInTz(start, tz);
  const toDay = dateKeyInTz(new Date(end.getTime() - 1), tz);

  const [
    user,
    orders,
    products,
    customers,
    udhaarData,
    productSalesRows,
    periodCustomerSpend,
    suppliers,
    purchaseBills,
    expenses,
  ] = await Promise.all([
    User.findById(uid).select("name email phone businessInfo").lean(),

    Order.find({ userId: uid, createdAt: { $gte: start, $lt: end } })
      .populate("customerId", "name phone platform")
      .sort({ createdAt: -1 })
      .limit(MAX_ORDERS)
      .lean(),

    Product.find({ userId: uid })
      .sort({ isActive: -1, category: 1, name: 1 })
      .limit(MAX_PRODUCTS)
      .lean(),

    Customer.find({ userId: uid })
      .sort({ totalSpent: -1, createdAt: -1 })
      .limit(MAX_CUSTOMERS)
      .lean(),

    khata.balances(uid, { limit: 200 }).catch(() => ({ totalPaise: 0, customerCount: 0, customers: [] })),

    // Full product-wise sales & profit (all items sold in period, non-cancelled)
    Order.aggregate([
      { $match: { userId: uid, createdAt: { $gte: start, $lt: end }, ...ORDER_MATCH } },
      { $unwind: "$items" },
      { $lookup: { from: "products", localField: "items.productId", foreignField: "_id", as: "product" } },
      {
        $set: {
          snap: { $in: [{ $type: "$items.netPaise" }, NUM_TYPES] },
          legacyCost: { $first: "$product.costPrice" },
          legacyCategory: { $first: "$product.category" },
          lineTotal: { $ifNull: ["$items.total", { $multiply: ["$items.price", "$items.quantity"] }] },
        },
      },
      {
        $set: {
          netRev: { $cond: ["$snap", { $divide: ["$items.netPaise", 100] }, "$lineTotal"] },
          costed: {
            $cond: [
              "$snap",
              { $in: [{ $type: "$items.costPaise" }, NUM_TYPES] },
              { $in: [{ $type: "$legacyCost" }, NUM_TYPES] },
            ],
          },
          costVal: {
            $cond: [
              "$snap",
              { $divide: [{ $ifNull: ["$items.costPaise", 0] }, 100] },
              { $multiply: [{ $ifNull: ["$legacyCost", 0] }, "$items.quantity"] },
            ],
          },
        },
      },
      {
        $group: {
          _id: { $ifNull: ["$items.productId", "$items.name"] },
          name: { $first: "$items.name" },
          category: { $first: "$legacyCategory" },
          quantity: { $sum: "$items.quantity" },
          sales: { $sum: "$lineTotal" },
          netSales: { $sum: "$netRev" },
          costedSales: { $sum: { $cond: ["$costed", "$netRev", 0] } },
          cost: { $sum: { $cond: ["$costed", "$costVal", 0] } },
          hasCost: { $max: { $cond: ["$costed", 1, 0] } },
        },
      },
      { $sort: { sales: -1 } },
      { $limit: 500 },
    ]).catch(() => []),

    // Period spend per customer (active bills)
    Order.aggregate([
      { $match: { userId: uid, createdAt: { $gte: start, $lt: end }, ...ORDER_MATCH } },
      {
        $group: {
          _id: "$customerId",
          orders: { $sum: 1 },
          sales: { $sum: "$total" },
          paidSales: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$total", 0] } },
        },
      },
    ]).catch(() => []),

    Supplier.find({ tenantId: uid })
      .sort({ payablePaise: -1, name: 1 })
      .limit(1000)
      .lean()
      .catch(() => []),

    PurchaseBill.find({
      tenantId: uid,
      status: { $in: ["CONFIRMED", "REVERSED"] },
      createdAt: { $gte: start, $lt: end },
    })
      .sort({ createdAt: -1 })
      .limit(MAX_PURCHASES)
      .lean()
      .catch(() => []),

    Expense.find({
      tenantId: uid,
      date: { $gte: fromDay, $lte: toDay },
    })
      .sort({ date: -1, createdAt: -1 })
      .limit(MAX_EXPENSES)
      .lean()
      .catch(() => []),
  ]);

  // Attach invoice due amounts for store orders backed by EMI invoices
  const invoiceIds = orders.map((o) => o.invoiceId).filter(Boolean);
  const invoiceMap = new Map();
  if (invoiceIds.length) {
    try {
      const { Invoice } = require("../emi/models/sales");
      const invoices = await Invoice.find({ _id: { $in: invoiceIds } })
        .select("invoiceNo balanceDue amountPaid financeType status")
        .lean();
      for (const inv of invoices) {
        invoiceMap.set(String(inv._id), inv);
      }
    } catch {
      // Optional EMI module may not be populated
    }
  }

  // Index product cost by ID for fallback on older order items
  const productById = new Map(products.map((p) => [String(p._id), p]));

  // Normalize orders and order line items
  const normalizedOrders = [];
  const saleItems = [];

  for (const o of orders) {
    const inv = o.invoiceId ? invoiceMap.get(String(o.invoiceId)) : null;
    const total = rupees(o.total);
    let paid = 0;
    let due = 0;
    if (o.status === "cancelled") {
      paid = 0;
      due = 0;
    } else if (inv) {
      paid = rupees((inv.amountPaid || 0) / 100);
      due = inv.financeType === "CREDIT" ? rupees((inv.balanceDue || 0) / 100) : 0;
    } else if (o.paymentStatus === "paid") {
      paid = total;
      due = 0;
    } else {
      paid = rupees(Math.min(total, (o.amountPaidPaise || 0) / 100));
      due = rupees(Math.max(0, total - paid));
    }

    const items = o.items || [];
    const totalQty = items.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
    const itemsSummary = items
      .map((it) => `${it.name || "Item"} × ${it.quantity || 0}`)
      .join(", ");

    normalizedOrders.push({
      id: String(o._id),
      date: o.createdAt,
      orderNumber: o.orderNumber || inv?.invoiceNo || "",
      customerName: o.customerId?.name || "Walk-in Customer",
      customerPhone: o.customerId?.phone || "",
      platform: o.platform || "store",
      itemsSummary,
      itemCount: items.length,
      totalQty: Math.round(totalQty * 1000) / 1000,
      subtotal: rupees(o.subtotal ?? total),
      discount: rupees(o.discount || 0),
      tax: rupees(o.tax || 0),
      taxRate: Number(o.taxRate || 0),
      shipping: rupees(o.shipping || 0),
      total,
      paid,
      due,
      paymentStatus: o.paymentStatus || "pending",
      paymentMethod: o.paymentMethod || "other",
      status: o.status || "pending",
      notes: o.notes || "",
    });

    if (o.status !== "cancelled") {
      for (const it of items) {
        const qty = Number(it.quantity) || 0;
        const unitPrice = rupees(it.price || 0);
        const lineSales = rupees(it.total ?? unitPrice * qty);
        const hasSnap = Number.isFinite(Number(it.netPaise));
        const prod = it.productId ? productById.get(String(it.productId)) : null;
        const netSales = hasSnap ? rupees(Number(it.netPaise) / 100) : lineSales;
        let cost = null;
        if (hasSnap && it.costPaise !== null && it.costPaise !== undefined && Number.isFinite(Number(it.costPaise))) {
          cost = rupees(Number(it.costPaise) / 100);
        } else if (!hasSnap && prod && Number.isFinite(Number(prod.costPrice))) {
          cost = rupees(Number(prod.costPrice) * qty);
        }
        const profit = cost !== null ? rupees(netSales - cost) : null;
        const marginPct = profit !== null && netSales > 0 ? profit / netSales : null;

        saleItems.push({
          date: o.createdAt,
          orderNumber: o.orderNumber || inv?.invoiceNo || "",
          customerName: o.customerId?.name || "Walk-in Customer",
          name: String(it.name || "Item").replace(/\s*\(IMEI [^)]*\)$/, ""),
          unit: it.unit || prod?.baseUnit || "pc",
          quantity: qty,
          unitPrice,
          lineSales,
          netSales,
          cost,
          profit,
          marginPct,
          paymentStatus: o.paymentStatus || "pending",
        });
      }
    }
  }

  // Build customer period lookup and udhaar lookup
  const periodByCust = new Map(periodCustomerSpend.map((r) => [String(r._id), r]));
  const udhaarByCust = new Map((udhaarData.customers || []).map((c) => [String(c.customerId), c]));

  const normalizedCustomers = customers.map((c) => {
    const pStats = periodByCust.get(String(c._id));
    const uStats = udhaarByCust.get(String(c._id));
    return {
      id: String(c._id),
      name: c.name || "Customer",
      phone: c.phone || "",
      email: c.email || "",
      platform: c.platform || "whatsapp",
      priceType: c.priceType || "retail",
      gstin: c.gstin || "",
      leadStatus: c.leadStatus || "",
      totalOrders: Number(c.totalOrders || 0),
      totalSpent: rupees(c.totalSpent || 0),
      periodOrders: Number(pStats?.orders || 0),
      periodSales: rupees(pStats?.sales || 0),
      udhaarDue: rupees((uStats?.duePaise || 0) / 100),
      joinedAt: c.createdAt,
      isBlocked: Boolean(c.isBlocked),
    };
  });

  // Sort products: active first, low/out of stock easy to inspect
  const normalizedProducts = products.map((p) => {
    const costPaise = Number.isFinite(Number(p.avgCostPaise)) ? Number(p.avgCostPaise) : null;
    const costPrice = costPaise !== null ? rupees(costPaise / 100) : (Number.isFinite(Number(p.costPrice)) ? rupees(p.costPrice) : null);
    const wholesalePrice = Number.isFinite(Number(p.wholesalePricePaise)) ? rupees(Number(p.wholesalePricePaise) / 100) : null;
    const stock = Number(p.stock || 0);
    const price = rupees(p.price || 0);
    const mrp = Number.isFinite(Number(p.comparePrice)) ? rupees(p.comparePrice) : null;
    return {
      sku: p.sku || "",
      name: p.name || "Product",
      category: p.category || "Uncategorized",
      hsn: p.hsn || "",
      baseUnit: p.baseUnit || "pc",
      price,
      mrp,
      wholesalePrice,
      costPrice,
      gstRatePct: Number.isFinite(Number(p.gstRatePct)) ? Number(p.gstRatePct) : 0,
      stock,
      stockCostValue: costPrice !== null && stock > 0 ? rupees(costPrice * stock) : 0,
      stockSaleValue: stock > 0 ? rupees(price * stock) : 0,
      unitMargin: costPrice !== null ? rupees(price - costPrice) : null,
      isActive: p.isActive !== false,
    };
  });

  // Normalize full product sales & profit list
  const productSales = productSalesRows.map((r) => {
    const profit = r.hasCost ? rupees(r.costedSales - r.cost) : null;
    const marginPct = r.hasCost && r.costedSales > 0 ? (r.costedSales - r.cost) / r.costedSales : null;
    return {
      name: String(r.name || "Item").replace(/\s*\(IMEI [^)]*\)$/, ""),
      category: r.category || "Uncategorized",
      quantity: Math.round((Number(r.quantity) || 0) * 1000) / 1000,
      sales: rupees(r.sales || 0),
      netSales: rupees(r.netSales || 0),
      cost: r.hasCost ? rupees(r.cost || 0) : null,
      profit,
      marginPct,
    };
  });

  // Normalize suppliers & purchase bills
  const normalizedSuppliers = suppliers.map((s) => ({
    name: s.name || "Supplier",
    phone: s.phone || "",
    gstin: s.gstin || "",
    address: s.address || "",
    billCount: Number(s.billCount || 0),
    totalPurchased: rupees((s.totalPurchasedPaise || 0) / 100),
    payable: rupees((s.payablePaise || 0) / 100),
    lastPurchaseAt: s.lastPurchaseAt || null,
    active: s.active !== false,
  }));

  const normalizedPurchases = purchaseBills.map((pb) => ({
    date: pb.billDate || pb.createdAt,
    purchaseNo: pb.purchaseNo || "",
    billNo: pb.billNo || "",
    supplierName: pb.supplier?.name || "Supplier",
    itemCount: (pb.lines || []).length,
    taxable: rupees(((pb.totalPaise ?? pb.computedTotalPaise ?? 0) - (pb.taxPaise || 0)) / 100),
    tax: rupees((pb.taxPaise || 0) / 100),
    total: rupees((pb.totalPaise ?? pb.computedTotalPaise ?? 0) / 100),
    paid: rupees((pb.paidPaise || 0) / 100),
    status: pb.status || "CONFIRMED",
    source: pb.source || "MANUAL",
  }));

  // Normalize expenses
  const normalizedExpenses = expenses.map((e) => ({
    date: e.date,
    category: e.category || "OTHER",
    categoryLabel: EXPENSE_CATEGORIES[e.category] || e.category || "Other",
    method: e.method || "CASH",
    note: e.note || "",
    source: e.source || "DASHBOARD",
    amount: rupees((e.amountPaise || 0) / 100),
  }));

  const bi = user?.businessInfo || {};
  const shop = {
    name: bi.businessName || user?.name || "Business Report",
    address: bi.address || "",
    phone: bi.businessPhone || user?.phone || "",
    email: bi.businessEmail || user?.email || "",
    gstNumber: bi.gstNumber || "",
    upiId: bi.upiId || "",
  };

  return {
    shop,
    orders: normalizedOrders,
    saleItems,
    products: normalizedProducts,
    productSales,
    customers: normalizedCustomers,
    udhaar: {
      total: rupees((udhaarData.totalPaise || 0) / 100),
      count: udhaarData.customerCount || 0,
      rows: (udhaarData.customers || []).map((c) => ({
        name: c.name || "Customer",
        phone: c.phone || "",
        bills: Number(c.bills || 0),
        oldest: c.oldest || null,
        due: rupees((c.duePaise || 0) / 100),
      })),
    },
    suppliers: normalizedSuppliers,
    purchases: normalizedPurchases,
    expenses: normalizedExpenses,
    tz,
  };
}

module.exports = { loadExportData, dateKeyInTz };
