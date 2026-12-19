const mongoose = require("mongoose");
const Product = require("../models/Product.model");
const Customer = require("../models/Customer.model");
const Order = require("../models/Order.model");
const User = require("../models/User.model");
const orderService = require("../services/order.service");
const pricing = require("../pricing/pricing.service");
const stock = require("../inventory/stock.service");
const { qtyProblem, allowsDecimal, toBase, roundQty } = require("../inventory/units");

// Bills made from WhatsApp, using the shop's own billing rules:
//
//  - EMI & Billing approved for the shop → a GST tax invoice through the
//    same checkout as Billing → New sale (catalog prices, GST split, stock
//    taken inside a transaction, Idempotency-Key = the confirmed action's key)
//  - otherwise → a paid counter order (Orders), with stock taken per line
//
// prepareBill() only reads and returns what would be billed; createBill()
// runs once the owner confirms.

const rupees = (paise) => Math.round(paise) / 100;
const fmt = (amount) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(amount)}`;

class BillError extends Error {}

// The owner's shop as EMI & Billing sees it, once it has been set up (first
// visit to Billing). A shop left waiting for approval from before approval
// was dropped is opened here (bootstrapTenant); a suspended one is not used.
async function gstContext(userId) {
  const { Tenant, Store } = require("../emi/models/platform");
  const { permissionsOf, bootstrapTenant } = require("../emi/middleware/rbac");
  if (!(await Tenant.exists({ _id: userId }))) return null;
  const owner = await User.findById(userId).select("name role phone subscription businessInfo");
  if (!owner) return null;
  const tenant = await bootstrapTenant(owner);
  if (!tenant || tenant.status !== "ACTIVE") return null;
  const store = await Store.findOne({ tenantId: userId, active: true }).sort({ createdAt: 1 });
  if (!store) return null;
  const roles = [{ role: "OWNER", storeId: null }];
  // The same request context the dashboard's checkout gets for the owner
  const req = {
    user: owner,
    emi: { tenantId: owner._id, tenant, roles, isOwner: true, storeIds: null, permissions: permissionsOf(roles) },
  };
  return { req, store };
}

const SOURCE_LABEL = { CUSTOMER: "saved price for this customer", WHOLESALE: "wholesale price", DEFAULT: "default price", MANUAL: "price you gave" };
const shortDate = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const qtyText = (qty, unit) => `${qty}${unit && unit !== "pc" ? ` ${unit}` : ""}`;

/**
 * Check and price a bill. items: [{ productId, quantity, unit?, price?
 * (rupees, when the owner said it), rememberPrice? }] (ids already resolved
 * to this shop's products). Each line starts at this customer's price
 * (pricing.service: saved price > price type > default); a price the owner
 * gave wins. Returns { payload, summary }.
 */
async function prepareBill(userId, { customerId, newCustomer, items, paymentMethod = "cash", withoutGst = false }) {
  const customer = customerId ? await Customer.findOne({ _id: customerId, userId }) : await findOrDraftCustomer(userId, newCustomer);
  if (!customer) throw new BillError("Customer not found.");
  // A customer not saved yet: shown in the summary, saved only on confirm
  const isNew = customer.isNew === true;
  if (!Array.isArray(items) || !items.length) throw new BillError("Add at least one product.");
  if (items.length > 30) throw new BillError("A WhatsApp bill can have up to 30 lines; use the dashboard for bigger bills.");

  const ids = [...new Set(items.map((i) => String(i.productId)))];
  const products = await Product.find({ _id: { $in: ids }, userId, isActive: true });
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const [saved, last] = await Promise.all([pricing.customerPricesFor(userId, customer._id, ids), pricing.lastPrices(userId, customer._id, ids)]);

  const needed = {};
  const lines = items.map((item) => {
    const product = byId.get(String(item.productId));
    if (!product) throw new BillError("One of the products wasn't found or is switched off.");
    if (product.serialized) throw new BillError(`${product.name} is sold by IMEI/serial number. Bill it from the dashboard (EMI & Billing → New sale).`);
    let resolved;
    try {
      resolved = pricing.resolvePrice({ product, customer, unit: item.unit, customerPrices: saved });
    } catch (error) {
      throw new BillError(error.message);
    }
    const quantity = Number(item.quantity);
    const problem = qtyProblem(quantity, { decimal: allowsDecimal(product) });
    if (problem) throw new BillError(`${product.name}: ${problem}.`);
    const manual = item.price !== undefined && item.price !== null;
    const pricePaise = manual ? Math.round(Number(item.price) * 100) : resolved.listPrice;
    if (!(pricePaise > 0)) throw new BillError(`${product.name}: price must be above ₹0.`);
    const baseQty = toBase(quantity, resolved.factor);
    needed[product._id] = roundQty((needed[product._id] || 0) + baseQty);
    return {
      productId: String(product._id),
      name: product.name,
      baseUnit: product.baseUnit || "pc",
      quantity,
      unit: resolved.unit,
      factor: resolved.factor,
      baseQty,
      pricePaise,
      listPrice: resolved.listPrice,
      source: manual && pricePaise !== resolved.listPrice ? "MANUAL" : resolved.source,
      manual: manual && pricePaise !== resolved.listPrice,
      rememberPrice: Boolean(item.rememberPrice),
      unitCostPaise: resolved.unitCostPaise,
      last: last.get(String(product._id)) || null,
    };
  });
  for (const [id, qty] of Object.entries(needed)) {
    const product = byId.get(id);
    const unit = product.baseUnit && product.baseUnit !== "pc" ? `${product.baseUnit} of ` : "";
    if ((product.stock || 0) < qty) throw new BillError(`Only ${product.stock || 0} ${unit}${product.name} in stock (bill needs ${qty}).`);
  }

  const method = paymentMethod === "upi" ? "upi" : paymentMethod === "unpaid" ? "unpaid" : "cash";
  // withoutGst ("bina GST"): with EMI & Billing on it is still an invoice in
  // Billing → Invoices, just of type "without GST"
  const gst = await gstContext(userId);
  let engine = "order";
  let totals;
  if (gst) {
    if (method === "unpaid") throw new BillError("GST bills from WhatsApp must be paid (cash or UPI). Make credit sales from the dashboard.");
    const { previewSale } = require("../emi/services/checkout.service");
    const body = { customerId: String(customer._id), items: lines.map(checkoutItem), finance: { type: "NONE" }, ...(withoutGst && { withoutGst: true }) };
    const draft = isNew ? { draftCustomer: customer } : undefined;
    const priced = await previewSale(gst.req, gst.store._id, { ...body, payments: [] }, draft);
    const gross = priced.invoice.grossTotal;
    const check = await previewSale(gst.req, gst.store._id, { ...body, payments: [{ method: method === "upi" ? "UPI" : "CASH", amount: gross }] }, draft);
    if (!check.ok) throw new BillError(check.errors[0] || "This bill can't be made.");
    engine = "gst_invoice";
    totals = {
      totalPaise: gross,
      taxable: rupees(check.invoice.taxable),
      tax: rupees(check.invoice.cgst + check.invoice.sgst + check.invoice.igst),
      lineTotals: check.invoice.lines.map((l) => l.gross),
    };
  } else {
    const lineTotals = lines.map((l) => Math.round(l.pricePaise * l.quantity));
    totals = { totalPaise: lineTotals.reduce((s, t) => s + t, 0), tax: 0, lineTotals };
  }

  // The owner sees where each price came from, what this customer paid last
  // time and a warning below purchase cost (this chat is the owner's own)
  const lineText = lines.flatMap((l, i) => {
    const per = l.unit && l.unit !== "pc" ? `/${l.unit}` : " each";
    const out = [`${l.name} × ${qtyText(l.quantity, l.unit)} = ${fmt(rupees(totals.lineTotals[i]))}`];
    // The rate line only when it tells the owner something: a customer or
    // wholesale price, a rate they gave, a loose/pack unit
    if (l.source !== "DEFAULT" || (l.unit && l.unit !== "pc")) {
      out.push(`   @ ${fmt(rupees(l.pricePaise))}${per} · ${SOURCE_LABEL[l.source]}${l.manual ? ` (usual ${fmt(rupees(l.listPrice))})` : ""}`);
    }
    if (l.last) out.push(`   Last time: ${fmt(rupees(l.last.pricePaise))}${l.last.unit && l.last.unit !== "pc" ? `/${l.last.unit}` : ""} on ${shortDate(l.last.date)}`);
    if (l.unitCostPaise !== null && l.pricePaise < l.unitCostPaise) out.push(`   ⚠️ Below purchase cost (${fmt(rupees(l.unitCostPaise))})`);
    if (l.rememberPrice) out.push("   💾 Will be saved as this customer's price");
    return out;
  });

  const summary = [
    "🧾 Bill summary",
    `Customer: ${customer.name}${customer.phone ? ` (${customer.phone})` : ""}${customer.priceType === "wholesale" ? " · wholesale" : ""}`,
    isNew ? "🆕 New customer: will be saved with this bill" : null,
    "",
    ...lineText,
    "",
    engine === "gst_invoice" && !withoutGst ? `Taxable ${fmt(totals.taxable)} + GST ${fmt(totals.tax)} (included)` : null,
    `Total: ${fmt(rupees(totals.totalPaise))}`,
    `Payment: ${method === "upi" ? "UPI" : method === "unpaid" ? "Not paid yet" : "Cash"}`,
    engine === "gst_invoice" ? (withoutGst ? "Type: Invoice without GST" : "Type: GST tax invoice") : withoutGst ? "Type: Counter bill (without GST)" : "Type: Counter bill",
  ]
    .filter((line) => line !== null)
    .join("\n");

  return {
    payload: {
      ...(isNew ? { newCustomer: { name: customer.name, ...(customer.phone && { phone: customer.phone }) } } : { customerId: String(customer._id) }),
      items: lines.map((l) => ({
        productId: l.productId,
        quantity: l.quantity,
        unit: l.unit,
        // Only a price the owner gave is fixed; otherwise it is resolved again
        ...(l.manual && { price: rupees(l.pricePaise) }),
        ...(l.rememberPrice && { rememberPrice: true }),
      })),
      paymentMethod: method,
      engine,
      expectedTotal: rupees(totals.totalPaise),
      ...(withoutGst && { withoutGst: true }),
    },
    summary,
    lines,
  };
}

// A WhatsApp bill line as the checkout's request body item
const checkoutItem = (l) => ({
  productId: l.productId,
  qty: l.quantity,
  unit: l.unit,
  ...(l.manual && { price: l.pricePaise }),
  ...(l.rememberPrice && { rememberPrice: true }),
});

// Runs once, after the owner confirmed (the caller guarantees single execution)
async function createBill(userId, confirmed, idempotencyKey) {
  // Prices or stock may have changed since the summary: re-check first
  const fresh = await prepareBill(userId, confirmed);
  if (fresh.payload.engine !== confirmed.engine || Math.abs(fresh.payload.expectedTotal - confirmed.expectedTotal) > 0.009) {
    throw new BillError(`Prices changed since the summary (now ${fmt(fresh.payload.expectedTotal)}). Please ask for the bill again.`);
  }
  // A new customer is saved now, just before their first bill
  let payload = { ...confirmed, customerId: fresh.payload.customerId };
  let newCustomerId = null;
  if (!payload.customerId) {
    const created = await Customer.create({
      userId,
      name: fresh.payload.newCustomer.name,
      phone: fresh.payload.newCustomer.phone,
      platform: "whatsapp",
      platformId: fresh.payload.newCustomer.phone ? fresh.payload.newCustomer.phone.replace(/\D/g, "") : undefined,
    });
    newCustomerId = String(created._id);
    payload = { ...payload, customerId: newCustomerId };
  }

  if (payload.engine === "gst_invoice") {
    const gst = await gstContext(userId);
    const { createSale } = require("../emi/services/checkout.service");
    const amount = Math.round(payload.expectedTotal * 100);
    const result = await createSale(
      gst.req,
      gst.store._id,
      {
        customerId: payload.customerId,
        items: fresh.lines.map(checkoutItem),
        payments: [{ method: payload.paymentMethod === "upi" ? "UPI" : "CASH", amount }],
        finance: { type: "NONE" },
        ...(payload.withoutGst && { withoutGst: true }),
        note: "Created from the WhatsApp Assistant",
      },
      idempotencyKey
    );
    return { newCustomerId, kind: "gst_invoice", orderId: result.orderId ? String(result.orderId) : null, invoiceId: String(result.invoiceId), number: result.invoiceNo, total: rupees(result.grossTotal), needsApproval: result.needsApproval };
  }

  // Counter bill: take stock line by line (each a movement against this
  // order), only while enough is left; undo what was taken if any line (or
  // the order) fails
  const orderId = new mongoose.Types.ObjectId();
  const taken = [];
  try {
    for (const l of fresh.lines) {
      const moved = await stock.move(userId, {
        productId: l.productId,
        baseQty: -l.baseQty,
        type: "SALE",
        sourceType: "Order",
        sourceId: orderId,
        qty: l.quantity,
        unit: l.unit,
        unitCostPaise: l.unitCostPaise === null ? null : Math.round(l.unitCostPaise / l.factor),
        note: "WhatsApp counter bill",
        createdBy: userId,
      });
      taken.push(moved);
    }
    const order = await orderService.createOrder(userId, {
      _id: orderId,
      customerId: payload.customerId,
      items: fresh.lines.map((l) => {
        const totalPaise = Math.round(l.pricePaise * l.quantity);
        return {
          productId: l.productId,
          name: l.name,
          quantity: l.quantity,
          unit: l.unit,
          price: rupees(l.pricePaise),
          netPaise: totalPaise,
          costPaise: l.unitCostPaise === null ? null : Math.round(l.unitCostPaise * l.quantity),
        };
      }),
      taxType: "none",
      paymentMethod: payload.paymentMethod === "upi" ? "upi" : "other",
      notes: "Counter bill created from the WhatsApp Assistant",
    });
    await Order.updateOne(
      { _id: order._id, userId },
      { $set: { status: "delivered", paymentStatus: payload.paymentMethod === "unpaid" ? "pending" : "paid", platform: "store" } }
    );
    for (const l of fresh.lines.filter((x) => x.rememberPrice)) {
      await pricing.remember(userId, { customerId: payload.customerId, productId: l.productId, unit: l.unit, pricePaise: l.pricePaise, setBy: userId, source: "whatsapp" });
    }
    return { newCustomerId, kind: "order", orderId: String(order._id), number: order.orderNumber, total: order.total };
  } catch (error) {
    for (const moved of taken.reverse()) await stock.undo(userId, moved).catch(() => {});
    throw error;
  }
}

const isObjectId = (value) => mongoose.isValidObjectId(value);

// The customer a WhatsApp bill names but didn't pick by id: the one already
// saved with that phone, or with exactly that name; else a new, unsaved one
async function findOrDraftCustomer(userId, newCustomer) {
  const name = String(newCustomer?.name || "").trim();
  if (!name) throw new BillError("Customer ka naam batayiye.");
  const { normalizePhone, findCustomerByPhone } = require("../emi/services/bridge.service");
  const phone = newCustomer.phone ? normalizePhone(newCustomer.phone) : "";
  if (phone && phone.replace(/\D/g, "").length < 10) throw new BillError(`${newCustomer.phone} sahi phone number nahi lagta.`);
  if (phone) {
    const byPhone = await findCustomerByPhone(userId, phone);
    if (byPhone) return byPhone;
  }
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const byName = await Customer.find({ userId, name: new RegExp(`^${escaped}$`, "i") }).limit(2);
  if (byName.length === 1 && (!phone || !byName[0].phone)) return byName[0];
  return new Customer({ userId, name, phone: phone || undefined, platform: "whatsapp" });
}

module.exports = { prepareBill, createBill, BillError, fmt, isObjectId, gstContext };
