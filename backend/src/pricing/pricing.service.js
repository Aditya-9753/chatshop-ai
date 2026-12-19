const mongoose = require("mongoose");
const Product = require("../models/Product.model");
const Customer = require("../models/Customer.model");
const Order = require("../models/Order.model");
const CustomerPrice = require("./customerPrice.model");
const { unitOf } = require("../inventory/units");
const { AppError } = require("../emi/utils/helpers");

// Which price a bill line starts at, for one customer. One place, used by the
// dashboard checkout, the WhatsApp bill and the price quote, in this order:
//
//   1. manual price typed on the line            (the caller applies it)
//   2. CUSTOMER  – price saved for this customer, product and pack
//   3. WHOLESALE – customer's price type is wholesale and the product has one
//   4. DEFAULT   – the product's selling price
//
// Prices are per base unit on the product, so a pack (carton = 24 pc) costs
// factor × the base price unless a price was saved for that pack itself.

class PricingError extends AppError {
  constructor(message, status = 422) {
    super(status, message);
  }
}

const paiseOf = (rupees) => Math.round(Number(rupees || 0) * 100);
const oid = (id) => new mongoose.Types.ObjectId(String(id));

// Default selling price per base unit, paise
const defaultPricePaise = (product) => paiseOf(product.price);

// Purchase cost per base unit, paise, or null when not known
const costPerBasePaise = (product) => {
  if (Number.isInteger(product.avgCostPaise)) return product.avgCostPaise;
  if (Number.isInteger(product.lastCostPaise)) return product.lastCostPaise;
  if (typeof product.costPrice === "number" && product.costPrice > 0) return paiseOf(product.costPrice);
  return null;
};

const priceKey = (productId, unit) => `${productId}:${unit}`;

/**
 * Pure: the starting price for one line.
 * customerPrices: Map priceKey(productId, unit) → pricePaise
 * Returns { unit, factor, listPrice, source, unitCostPaise }.
 */
function resolvePrice({ product, customer, unit, customerPrices = new Map() }) {
  const { unit: name, factor } = unitOf(product, unit);
  const saved = customerPrices.get(priceKey(product._id, name));
  const cost = costPerBasePaise(product);
  const unitCostPaise = cost === null ? null : Math.round(cost * factor);

  if (Number.isInteger(saved)) return { unit: name, factor, listPrice: saved, source: "CUSTOMER", unitCostPaise };
  if (customer?.priceType === "wholesale" && Number.isInteger(product.wholesalePricePaise)) {
    return { unit: name, factor, listPrice: Math.round(product.wholesalePricePaise * factor), source: "WHOLESALE", unitCostPaise };
  }
  return { unit: name, factor, listPrice: Math.round(defaultPricePaise(product) * factor), source: "DEFAULT", unitCostPaise };
}

async function customerPricesFor(tenantId, customerId, productIds, session = null) {
  if (!customerId || !productIds.length) return new Map();
  const rows = await CustomerPrice.find({ tenantId, customerId, productId: { $in: productIds } })
    .select("productId unit pricePaise")
    .session(session)
    .lean();
  return new Map(rows.map((r) => [priceKey(r.productId, r.unit), r.pricePaise]));
}

/**
 * The last price this customer actually paid for each product (newest bill
 * first, cancelled bills skipped). Map productId → { pricePaise, unit, date, ref }.
 */
async function lastPrices(tenantId, customerId, productIds) {
  const ids = productIds.map(oid);
  const { Invoice } = require("../emi/models/sales");
  const [invoiceRows, orderRows] = await Promise.all([
    Invoice.aggregate([
      { $match: { tenantId: oid(tenantId), customerId: oid(customerId), status: { $ne: "CANCELLED" }, "lines.productId": { $in: ids } } },
      { $sort: { createdAt: -1 } },
      { $limit: 200 },
      { $unwind: "$lines" },
      { $match: { "lines.productId": { $in: ids } } },
      { $group: { _id: "$lines.productId", pricePaise: { $first: "$lines.unitPrice" }, unit: { $first: "$lines.unit" }, at: { $first: "$createdAt" }, ref: { $first: "$invoiceNo" } } },
    ]),
    // Counter bills from shops without EMI & billing (no invoice behind them)
    Order.aggregate([
      { $match: { userId: oid(tenantId), customerId: oid(customerId), invoiceId: null, status: { $ne: "cancelled" }, "items.productId": { $in: ids } } },
      { $sort: { createdAt: -1 } },
      { $limit: 200 },
      { $unwind: "$items" },
      { $match: { "items.productId": { $in: ids } } },
      { $group: { _id: "$items.productId", price: { $first: "$items.price" }, unit: { $first: "$items.unit" }, at: { $first: "$createdAt" }, ref: { $first: "$orderNumber" } } },
    ]),
  ]);
  const out = new Map();
  for (const r of invoiceRows) out.set(String(r._id), { pricePaise: r.pricePaise, unit: r.unit || null, date: r.at, ref: r.ref });
  for (const r of orderRows) {
    const known = out.get(String(r._id));
    if (!known || new Date(r.at) > new Date(known.date)) out.set(String(r._id), { pricePaise: paiseOf(r.price), unit: r.unit || null, date: r.at, ref: r.ref });
  }
  return out;
}

/**
 * What the billing screen shows while a line is added: the starting price and
 * where it came from, the last price given to this customer and, only when
 * showCost, the purchase cost and a below-cost flag.
 * items: [{ productId, unit?, price? (paise, typed on the line) }]
 */
async function quote(tenantId, { customerId, items }, { showCost = false } = {}) {
  const customer = customerId ? await Customer.findOne({ _id: customerId, userId: tenantId }).select("name priceType").lean() : null;
  if (customerId && !customer) throw new PricingError("Customer nahi mila", 404);
  const ids = [...new Set(items.map((i) => String(i.productId)))];
  const products = await Product.find({ _id: { $in: ids }, userId: tenantId }).lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const [saved, last] = await Promise.all([customerPricesFor(tenantId, customerId, ids), customer ? lastPrices(tenantId, customerId, ids) : new Map()]);

  return {
    priceType: customer?.priceType || "retail",
    lines: items.map((item) => {
      const product = byId.get(String(item.productId));
      if (!product) throw new PricingError("Product nahi mila", 404);
      const resolved = resolvePrice({ product, customer, unit: item.unit, customerPrices: saved });
      const price = Number.isInteger(item.price) ? item.price : resolved.listPrice;
      const lastPrice = last.get(String(product._id)) || null;
      return {
        productId: String(product._id),
        unit: resolved.unit,
        factor: resolved.factor,
        listPrice: resolved.listPrice,
        source: resolved.source,
        defaultPrice: Math.round(defaultPricePaise(product) * resolved.factor),
        lastPrice,
        ...(showCost && {
          unitCostPaise: resolved.unitCostPaise,
          belowCost: resolved.unitCostPaise !== null && price < resolved.unitCostPaise,
        }),
      };
    }),
  };
}

// Save (or update) the price agreed with a customer for a product and pack
async function remember(tenantId, { customerId, productId, unit, pricePaise, setBy, source = "manual" }, session = null) {
  if (!Number.isInteger(pricePaise) || pricePaise <= 0) throw new PricingError("Price paise me 0 se zyada integer ho");
  const [customer, product] = await Promise.all([
    Customer.exists({ _id: customerId, userId: tenantId }).session(session),
    Product.findOne({ _id: productId, userId: tenantId }).select("name baseUnit units").session(session),
  ]);
  if (!customer) throw new PricingError("Customer nahi mila", 404);
  if (!product) throw new PricingError("Product nahi mila", 404);
  let name;
  try {
    name = unitOf(product, unit).unit;
  } catch (error) {
    throw new PricingError(error.message);
  }
  return CustomerPrice.findOneAndUpdate(
    { tenantId, customerId, productId, unit: name },
    { $set: { pricePaise, setBy, source } },
    { upsert: true, new: true, session, setDefaultsOnInsert: true }
  );
}

// A customer's saved prices, with product names
async function listForCustomer(tenantId, customerId) {
  const rows = await CustomerPrice.find({ tenantId, customerId }).sort({ updatedAt: -1 }).lean();
  const products = await Product.find({ _id: { $in: rows.map((r) => r.productId) }, userId: tenantId }).select("name price baseUnit").lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  return rows
    .filter((r) => byId.has(String(r.productId)))
    .map((r) => ({ _id: r._id, productId: r.productId, productName: byId.get(String(r.productId)).name, unit: r.unit, pricePaise: r.pricePaise, source: r.source, updatedAt: r.updatedAt }));
}

async function forget(tenantId, customerId, id) {
  const res = await CustomerPrice.deleteOne({ tenantId, customerId, _id: id });
  if (!res.deletedCount) throw new PricingError("Saved price nahi mila", 404);
}

/**
 * Purchase cost typed in by hand (product form, WhatsApp add product):
 * becomes the latest and the average cost until real purchases are recorded.
 * Returns the fields to $set on the product.
 */
const manualCostFields = (costPaise) =>
  costPaise === null
    ? { lastCostPaise: null, avgCostPaise: null, costPrice: undefined }
    : { lastCostPaise: costPaise, avgCostPaise: costPaise, costPrice: costPaise / 100 };

module.exports = {
  resolvePrice,
  customerPricesFor,
  lastPrices,
  quote,
  remember,
  listForCustomer,
  forget,
  manualCostFields,
  costPerBasePaise,
  defaultPricePaise,
  priceKey,
  PricingError,
};
