const { InventoryItem, Invoice } = require("../models/sales");
const Order = require("../../models/Order.model");
const Customer = require("../../models/Customer.model");
const User = require("../../models/User.model");
const { ACC, dr, cr, journal } = require("../domain/ledger");
const { AppError, withTxn, saveJournals, audit, today, scoped } = require("../utils/helpers");
const { roundQty } = require("../../inventory/units");
const stock = require("../../inventory/stock.service");
const bridge = require("./bridge.service");

// Sale return: some items of a bill come back. Everything the sale booked
// moves back by that share:
//   - stock in (SALE_RETURN movement; an IMEI goes back IN_STOCK)
//   - books: Dr sales + output GST / Cr customer receivable; the cost back
//     into stock (Dr inventory / Cr COGS); any refund Dr receivable / Cr cash
//   - money: first off what the customer still owes on this bill (udhaar),
//     the rest refunded (cash / UPI / bank)
//   - the bill's order (Reports, profit) and the customer's totals
// Bills on Shop EMI or NBFC finance can't be returned here (cancel them).

const RETURNABLE = ["PAID", "UNPAID", "PARTIALLY_PAID"];
const REFUND_ACCOUNT = { CASH: ACC.CASH, UPI: ACC.BANK, BANK: ACC.BANK };
const AMOUNTS = ["gross", "taxable", "cgst", "sgst", "igst"];
const fmt = (paise) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format((paise || 0) / 100)}`;
const toRupees = (paise) => Math.round(paise) / 100;
const EPS = 1e-9;

function assertReturnable(invoice) {
  if (invoice.status === "CANCELLED") throw new AppError(409, "Ye bill cancel ho chuka hai");
  if (!RETURNABLE.includes(invoice.status) || !["NONE", "CREDIT"].includes(invoice.financeType)) {
    throw new AppError(409, "EMI / finance wale bill par return nahi ho sakta; bill cancel kijiye");
  }
}

/**
 * What a return would be, without saving. items: [{ index, qty }] (index of
 * the bill line; qty in the line's unit). Returns { lines, total, dueReduced,
 * refund, cost }.
 */
function planReturn(invoice, items) {
  assertReturnable(invoice);
  if (!Array.isArray(items) || !items.length) throw new AppError(422, "Kaunsa item wapas aaya, batayiye");
  const seen = new Set();
  const lines = items.map(({ index, qty }) => {
    const line = invoice.lines[index];
    if (!line || !Number.isInteger(index)) throw new AppError(422, "Bill me ye item nahi hai");
    if (seen.has(index)) throw new AppError(422, `${line.name} do baar diya hai`);
    seen.add(index);
    const left = roundQty(line.qty - (line.returnedQty || 0));
    const q = roundQty(Number(qty));
    if (!(q > 0)) throw new AppError(422, `${line.name}: wapas quantity 0 se zyada ho`);
    if (q > left + EPS) throw new AppError(422, left > 0 ? `${line.name}: sirf ${left} wapas ho sakte hain` : `${line.name} poora wapas ho chuka hai`);
    if (line.imei && q !== 1) throw new AppError(422, `${line.name} (IMEI) poora hi wapas hota hai`);
    const all = Math.abs(q - left) < EPS;
    const done = line.returned || {};
    const share = (k) => (all ? (line[k] || 0) - (done[k] || 0) : Math.round(((line[k] || 0) * q) / line.qty));
    const part = { index, name: line.name, imei: line.imei, qty: q, unit: line.unit };
    for (const k of ["gross", "cgst", "sgst", "igst"]) part[k] = share(k);
    // Whatever isn't tax is sale value, so each line adds up exactly
    part.taxable = all ? share("taxable") : part.gross - part.cgst - part.sgst - part.igst;
    const baseQty = line.baseQty ?? line.qty;
    part.baseQty = all ? roundQty(baseQty - (done.baseQty || 0)) : roundQty((baseQty * q) / line.qty);
    part.costTotal = Number.isInteger(line.costTotal) ? share("costTotal") : null;
    return part;
  });
  const total = lines.reduce((s, l) => s + l.gross, 0);
  const dueReduced = Math.min(invoice.balanceDue || 0, total);
  return { lines, total, dueReduced, refund: total - dueReduced, cost: lines.reduce((s, l) => s + (l.costTotal || 0), 0) };
}

async function findInvoice(req, invoiceId) {
  const invoice = await Invoice.findOne({ ...scoped(req), _id: invoiceId });
  if (!invoice) throw new AppError(404, "Bill nahi mila");
  return invoice;
}

async function previewReturn(req, invoiceId, { items }) {
  const invoice = await findInvoice(req, invoiceId);
  return { invoiceNo: invoice.invoiceNo, customer: invoice.customer?.name, balanceDue: invoice.balanceDue, ...planReturn(invoice, items) };
}

/**
 * Save a return. { items: [{ index, qty }], refundMethod?: CASH|UPI|BANK,
 * reason?, expectedTotal? (paise the owner saw; refused if it changed) }.
 */
async function returnItems(req, invoiceId, { items, refundMethod = "CASH", reason, expectedTotal }, idempotencyKey) {
  if (!REFUND_ACCOUNT[refundMethod]) throw new AppError(422, "Refund CASH, UPI ya BANK se ho");
  const found = await findInvoice(req, invoiceId);
  if (idempotencyKey) {
    const done = (found.returns || []).find((r) => r.idempotencyKey === idempotencyKey);
    if (done) return { duplicate: true, invoice: found.toObject(), return: done.toObject() };
  }
  const plan = planReturn(found, items);
  if (expectedTotal !== undefined && expectedTotal !== plan.total) {
    throw new AppError(409, `Return amount badal gaya (ab ${fmt(plan.total)}). Dobara dekh kar try kijiye.`);
  }
  const tenantId = found.tenantId;
  const userId = req.user._id;
  const date = today();
  const entry = {
    returnNo: `${found.invoiceNo}-R${(found.returns || []).length + 1}`,
    date,
    lines: plan.lines,
    total: plan.total,
    dueReduced: plan.dueReduced,
    refund: plan.refund,
    refundMethod: plan.refund ? refundMethod : undefined,
    reason: reason ? String(reason).trim().slice(0, 300) : undefined,
    idempotencyKey: idempotencyKey || undefined,
    createdBy: userId,
    createdByName: req.user.name,
  };

  return withTxn(async (session) => {
    const undo = [];
    try {
      // The bill first, only if nobody changed it since it was read
      const set = { balanceDue: found.balanceDue - plan.dueReduced, returnedTotal: (found.returnedTotal || 0) + plan.total };
      if (set.balanceDue === 0 && found.status !== "PAID") set.status = "PAID";
      else if (plan.dueReduced && found.status === "UNPAID" && (found.amountPaid || 0) > 0) set.status = "PARTIALLY_PAID";
      for (const l of plan.lines) {
        const line = found.lines[l.index];
        const done = line.returned || {};
        set[`lines.${l.index}.returnedQty`] = roundQty((line.returnedQty || 0) + l.qty);
        set[`lines.${l.index}.returned.baseQty`] = roundQty((done.baseQty || 0) + l.baseQty);
        for (const k of AMOUNTS) set[`lines.${l.index}.returned.${k}`] = (done[k] || 0) + l[k];
        set[`lines.${l.index}.returned.costTotal`] = (done.costTotal || 0) + (l.costTotal || 0);
      }
      const updated = await Invoice.findOneAndUpdate(
        { tenantId, _id: found._id, __v: found.__v, status: found.status, balanceDue: found.balanceDue },
        { $set: set, $push: { returns: entry }, $inc: { __v: 1 } },
        { new: true, session }
      );
      if (!updated) throw new AppError(409, "Bill abhi badla hai; dobara khol kar try kijiye");
      const before = found.toObject();
      undo.push(() => Invoice.replaceOne({ tenantId, _id: found._id }, before));
      const saved = updated.returns[updated.returns.length - 1];

      // Stock back in
      for (const l of plan.lines) {
        const line = found.lines[l.index];
        if (line.imei) {
          await InventoryItem.updateOne({ tenantId, imei: line.imei }, { status: "IN_STOCK", invoiceId: null, soldAt: null }, { session });
          undo.push(() => InventoryItem.updateOne({ tenantId, imei: line.imei }, { status: "SOLD", invoiceId: found._id }));
        }
        if (!line.productId || !(l.baseQty > 0)) continue;
        const moved = await stock.move(
          tenantId,
          {
            productId: line.productId,
            baseQty: l.baseQty,
            type: "SALE_RETURN",
            sourceType: "Invoice",
            sourceId: found._id,
            qty: l.qty,
            unit: l.unit,
            unitCostPaise: Number.isInteger(line.unitCostPaise) ? Math.round(line.unitCostPaise / (line.unitFactor || 1)) : null,
            note: `${entry.returnNo} return`,
            createdBy: userId,
          },
          session
        );
        undo.push(() => stock.undo(tenantId, moved));
      }

      // Books
      const tax = { cgst: 0, sgst: 0, igst: 0, taxable: 0 };
      for (const l of plan.lines) for (const k of Object.keys(tax)) tax[k] += l[k];
      const journals = [
        journal("SALE_RETURNED", [dr(ACC.SALES, tax.taxable), dr(ACC.OUTPUT_CGST, tax.cgst), dr(ACC.OUTPUT_SGST, tax.sgst), dr(ACC.OUTPUT_IGST, tax.igst), cr(ACC.CUSTOMER_RECEIVABLE, plan.total)]),
      ];
      if (plan.refund) journals.push(journal("REFUND_PAID", [dr(ACC.CUSTOMER_RECEIVABLE, plan.refund), cr(REFUND_ACCOUNT[refundMethod], plan.refund)], { method: refundMethod }));
      if (plan.cost) journals.push(journal("COGS_RETURNED", [dr(ACC.INVENTORY, plan.cost), cr(ACC.COGS, plan.cost)]));
      await saveJournals(journals, { tenantId, storeId: found.storeId, refType: "Invoice", refId: found._id, date, createdBy: userId }, session);

      // The bill's order (sales and profit in Reports) and the customer's totals
      if (found.orderId) {
        const order = await Order.findById(found.orderId).session(session);
        if (order) {
          const orderBefore = order.toObject();
          for (const l of plan.lines) {
            const item = order.items[l.index];
            if (!item) continue;
            item.quantity = roundQty((item.quantity || 0) - l.qty);
            item.total = toRupees(Math.round((item.total || 0) * 100) - l.gross);
            if (Number.isInteger(item.netPaise)) item.netPaise -= l.taxable;
            if (Number.isInteger(item.costPaise) && Number.isInteger(l.costTotal)) item.costPaise -= l.costTotal;
          }
          order.total = toRupees(Math.round((order.total || 0) * 100) - plan.total);
          order.subtotal = toRupees(Math.round((order.subtotal || 0) * 100) - tax.taxable);
          order.tax = toRupees(Math.round((order.tax || 0) * 100) - tax.cgst - tax.sgst - tax.igst);
          order.notes = [order.notes, `Return ${entry.returnNo}: ${fmt(plan.total)}`].filter(Boolean).join(" · ");
          await order.save({ session });
          undo.push(() => Order.replaceOne({ _id: orderBefore._id }, orderBefore));
          await bridge.syncOrder(updated, session);
        }
      }
      const rupees = toRupees(plan.total);
      await Customer.updateOne({ _id: found.customerId }, { $inc: { totalSpent: -rupees } }, { session });
      await User.updateOne({ _id: tenantId }, { $inc: { "stats.totalRevenue": -rupees } }, { session });
      undo.push(
        () => Customer.updateOne({ _id: found.customerId }, { $inc: { totalSpent: rupees } }),
        () => User.updateOne({ _id: tenantId }, { $inc: { "stats.totalRevenue": rupees } })
      );

      await audit(req, "invoice.return", { entity: "Invoice", entityId: found._id, after: { returnNo: entry.returnNo, total: plan.total, refund: plan.refund, dueReduced: plan.dueReduced }, reason: entry.reason }, session);
      return { invoice: updated.toObject(), return: saved.toObject() };
    } catch (error) {
      if (!session) for (const step of undo.reverse()) await Promise.resolve(step()).catch(() => {});
      throw error;
    }
  });
}

module.exports = { planReturn, previewReturn, returnItems, RETURNABLE };
