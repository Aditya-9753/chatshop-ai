const mongoose = require("mongoose");
const Product = require("../models/Product.model");
const Customer = require("../models/Customer.model");
const Order = require("../models/Order.model");
const User = require("../models/User.model");
const orderService = require("../services/order.service");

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

// The owner's shop as EMI & Billing sees it, when it's switched on and approved
async function gstContext(userId) {
  const { Tenant, Store } = require("../emi/models/platform");
  const tenant = await Tenant.findById(userId);
  if (!tenant || tenant.status !== "ACTIVE") return null;
  const store = await Store.findOne({ tenantId: userId, active: true }).sort({ createdAt: 1 });
  if (!store) return null;
  const owner = await User.findById(userId).select("name role subscription businessInfo");
  const { permissionsOf } = require("../emi/middleware/rbac");
  const roles = [{ role: "OWNER", storeId: null }];
  // The same request context the dashboard's checkout gets for the owner
  const req = {
    user: owner,
    emi: { tenantId: owner._id, tenant, roles, isOwner: true, storeIds: null, permissions: permissionsOf(roles) },
  };
  return { req, store };
}

/**
 * Check and price a bill. items: [{ productId, quantity }] (ids already
 * resolved to this shop's products). Returns { payload, summary }.
 */
async function prepareBill(userId, { customerId, items, paymentMethod = "cash", withoutGst = false }) {
  const customer = await Customer.findOne({ _id: customerId, userId });
  if (!customer) throw new BillError("Customer not found.");
  if (!Array.isArray(items) || !items.length) throw new BillError("Add at least one product.");
  if (items.length > 30) throw new BillError("A WhatsApp bill can have up to 30 lines; use the dashboard for bigger bills.");

  const ids = items.map((i) => i.productId);
  const products = await Product.find({ _id: { $in: ids }, userId, isActive: true });
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const needed = {};
  const lines = items.map((item) => {
    const product = byId.get(String(item.productId));
    if (!product) throw new BillError("One of the products wasn't found or is switched off.");
    if (product.serialized) throw new BillError(`${product.name} is sold by IMEI/serial number. Bill it from the dashboard (EMI & Billing → New sale).`);
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) throw new BillError(`Quantity for ${product.name} must be a whole number from 1 to 1000.`);
    needed[product._id] = (needed[product._id] || 0) + quantity;
    return { productId: String(product._id), name: product.name, quantity, price: product.price };
  });
  for (const [id, qty] of Object.entries(needed)) {
    const product = byId.get(id);
    if ((product.stock || 0) < qty) throw new BillError(`Only ${product.stock || 0} ${product.name} in stock (bill needs ${qty}).`);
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
    const body = { customerId: String(customer._id), items: lines.map((l) => ({ productId: l.productId, qty: l.quantity })), finance: { type: "NONE" }, ...(withoutGst && { withoutGst: true }) };
    const priced = await previewSale(gst.req, gst.store._id, { ...body, payments: [] });
    const gross = priced.invoice.grossTotal;
    const check = await previewSale(gst.req, gst.store._id, { ...body, payments: [{ method: method === "upi" ? "UPI" : "CASH", amount: gross }] });
    if (!check.ok) throw new BillError(check.errors[0] || "This bill can't be made.");
    engine = "gst_invoice";
    totals = {
      total: rupees(gross),
      taxable: rupees(check.invoice.taxable),
      tax: rupees(check.invoice.cgst + check.invoice.sgst + check.invoice.igst),
      lines: check.invoice.lines.map((l) => ({ name: l.name, quantity: l.qty, unitPrice: rupees(l.unitPrice), total: rupees(l.gross), gstRatePct: l.gstRatePct })),
    };
  } else {
    const round = (n) => Math.round(n * 100) / 100;
    totals = {
      total: round(lines.reduce((s, l) => s + l.price * l.quantity, 0)),
      tax: 0,
      lines: lines.map((l) => ({ name: l.name, quantity: l.quantity, unitPrice: l.price, total: round(l.price * l.quantity) })),
    };
  }

  const summary = [
    "🧾 Bill summary",
    `Customer: ${customer.name}${customer.phone ? ` (${customer.phone})` : ""}`,
    "",
    ...totals.lines.map((l) => `${l.name} × ${l.quantity} = ${fmt(l.total)}`),
    "",
    engine === "gst_invoice" && !withoutGst ? `Taxable ${fmt(totals.taxable)} + GST ${fmt(totals.tax)} (included)` : null,
    `Total: ${fmt(totals.total)}`,
    `Payment: ${method === "upi" ? "UPI" : method === "unpaid" ? "Not paid yet" : "Cash"}`,
    engine === "gst_invoice" ? (withoutGst ? "Type: Invoice without GST" : "Type: GST tax invoice") : withoutGst ? "Type: Counter bill (without GST)" : "Type: Counter bill",
  ]
    .filter((line) => line !== null)
    .join("\n");

  return {
    payload: { customerId: String(customer._id), items: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })), paymentMethod: method, engine, expectedTotal: totals.total, ...(withoutGst && { withoutGst: true }) },
    summary,
  };
}

// Runs once, after the owner confirmed (the caller guarantees single execution)
async function createBill(userId, payload, idempotencyKey) {
  // Prices or stock may have changed since the summary: re-check first
  const fresh = await prepareBill(userId, payload);
  if (fresh.payload.engine !== payload.engine || Math.abs(fresh.payload.expectedTotal - payload.expectedTotal) > 0.009) {
    throw new BillError(`Prices changed since the summary (now ${fmt(fresh.payload.expectedTotal)}). Please ask for the bill again.`);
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
        items: payload.items.map((i) => ({ productId: i.productId, qty: i.quantity })),
        payments: [{ method: payload.paymentMethod === "upi" ? "UPI" : "CASH", amount }],
        finance: { type: "NONE" },
        ...(payload.withoutGst && { withoutGst: true }),
        note: "Created from the WhatsApp Assistant",
      },
      idempotencyKey
    );
    return { kind: "gst_invoice", orderId: result.orderId ? String(result.orderId) : null, invoiceId: String(result.invoiceId), number: result.invoiceNo, total: rupees(result.grossTotal), needsApproval: result.needsApproval };
  }

  // Counter bill: take stock line by line, only while enough is left; undo
  // what was taken if any line (or the order) fails
  const taken = [];
  try {
    for (const item of payload.items) {
      const res = await Product.updateOne(
        { _id: item.productId, userId, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity } }
      );
      if (!res.modifiedCount) throw new BillError("Stock ran out for one of the products. Nothing was billed.");
      taken.push(item);
    }
    const products = await Product.find({ _id: { $in: payload.items.map((i) => i.productId) }, userId });
    const byId = new Map(products.map((p) => [String(p._id), p]));
    const order = await orderService.createOrder(userId, {
      customerId: payload.customerId,
      items: payload.items.map((i) => ({ productId: i.productId, name: byId.get(String(i.productId)).name, quantity: i.quantity, price: byId.get(String(i.productId)).price })),
      taxType: "none",
      paymentMethod: payload.paymentMethod === "upi" ? "upi" : "other",
      notes: "Counter bill created from the WhatsApp Assistant",
    });
    await Order.updateOne(
      { _id: order._id, userId },
      { $set: { status: "delivered", paymentStatus: payload.paymentMethod === "unpaid" ? "pending" : "paid", platform: "store" } }
    );
    return { kind: "order", orderId: String(order._id), number: order.orderNumber, total: order.total };
  } catch (error) {
    await Promise.all(taken.map((item) => Product.updateOne({ _id: item.productId, userId }, { $inc: { stock: item.quantity } })));
    throw error;
  }
}

const isObjectId = (value) => mongoose.isValidObjectId(value);

module.exports = { prepareBill, createBill, BillError, fmt, isObjectId };
