const mongoose = require("mongoose");
const { AppError, withTxn, nextSeq, pad, saveJournals, audit, today } = require("../emi/utils/helpers");
const { ACC, dr, cr, journal, reverse: reverseJournal } = require("../emi/domain/ledger");
const { JournalEntry } = require("../emi/models/finance");
const { Supplier, SupplierPayment } = require("./models");

// Paying a supplier: what the shop owes them (payablePaise) goes down, and the
// books get Dr supplier payable / Cr cash or bank. Dashboard and WhatsApp
// call these same functions. A wrong entry is reversed (payable back up,
// mirror journal), never deleted.

const PAYMENT_ACCOUNT = { CASH: ACC.CASH, BANK: ACC.BANK, UPI: ACC.BANK };
const fmt = (paise) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format((paise || 0) / 100)}`;
const isOid = (v) => mongoose.isValidObjectId(String(v || "")) && String(v).length === 24;

async function ownSupplier(tenantId, supplierId, session = null) {
  if (!isOid(supplierId)) throw new AppError(400, "Supplier ID galat hai");
  const supplier = await Supplier.findOne({ tenantId, _id: supplierId }).session(session);
  if (!supplier) throw new AppError(404, "Supplier nahi mila");
  return supplier;
}

/**
 * Record a payment to a supplier. { amountPaise, method CASH|UPI|BANK, date?,
 * note?, source? }. Refused above what is owed (expectedPayablePaise: the
 * amount the owner saw; refused if it changed since). Returns { payment, supplier }.
 */
async function paySupplier(req, supplierId, { amountPaise, method = "CASH", date, note, source = "DASHBOARD", expectedPayablePaise }, idempotencyKey) {
  const tenantId = req.emi.tenantId;
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new AppError(422, "Amount 0 se zyada hona chahiye");
  if (!PAYMENT_ACCOUNT[method]) throw new AppError(422, "Payment method CASH, UPI ya BANK ho");
  const day = date || today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today()) throw new AppError(422, "Date aaj ya pehle ki honi chahiye");
  if (idempotencyKey) {
    const existing = await SupplierPayment.findOne({ tenantId, idempotencyKey }).lean();
    if (existing) return { payment: existing, supplier: await Supplier.findOne({ tenantId, _id: existing.supplierId }).lean(), duplicate: true };
  }
  const found = await ownSupplier(tenantId, supplierId);
  if (expectedPayablePaise !== undefined && found.payablePaise !== expectedPayablePaise) {
    throw new AppError(409, `${found.name} ka baaki abhi badla hai (ab ${fmt(found.payablePaise)}). Dobara dekh kar try kijiye.`);
  }
  if (amountPaise > found.payablePaise) {
    throw new AppError(422, found.payablePaise ? `${found.name} ko sirf ${fmt(found.payablePaise)} dena baaki hai` : `${found.name} ka kuch baaki nahi hai`);
  }

  try {
    return await withTxn(async (session) => {
      const undo = [];
      try {
        const supplier = await Supplier.findOneAndUpdate(
          { tenantId, _id: found._id, payablePaise: { $gte: amountPaise } },
          { $inc: { payablePaise: -amountPaise } },
          { new: true, session }
        );
        if (!supplier) throw new AppError(409, "Supplier ka baaki abhi badla hai; dobara try kijiye");
        undo.push(() => Supplier.updateOne({ tenantId, _id: found._id }, { $inc: { payablePaise: amountPaise } }));

        const paymentNo = `SP-${pad(await nextSeq(tenantId, "supplier-payment", session), 5)}`;
        const [payment] = await SupplierPayment.create(
          [{ tenantId, supplierId: supplier._id, paymentNo, amountPaise, method, date: day, note: note || undefined, source, idempotencyKey: idempotencyKey || undefined, createdBy: req.user._id }],
          { session }
        );
        undo.push(() => SupplierPayment.deleteOne({ tenantId, _id: payment._id }));

        await saveJournals(
          [journal("SUPPLIER_PAID", [dr(ACC.SUPPLIER_PAYABLE, amountPaise), cr(PAYMENT_ACCOUNT[method], amountPaise)])],
          { tenantId, refType: "SupplierPayment", refId: payment._id, date: day, createdBy: req.user._id },
          session
        );
        await audit(req, "supplier.pay", { entity: "Supplier", entityId: supplier._id, after: { paymentNo, amountPaise, method, payablePaise: supplier.payablePaise } }, session);
        return { payment: payment.toObject(), supplier: supplier.toObject() };
      } catch (error) {
        if (!session) for (const step of undo.reverse()) await Promise.resolve(step()).catch(() => {});
        throw error;
      }
    });
  } catch (error) {
    if (error.code === 11000 && idempotencyKey) {
      const existing = await SupplierPayment.findOne({ tenantId, idempotencyKey }).lean();
      if (existing) return { payment: existing, supplier: await Supplier.findOne({ tenantId, _id: existing.supplierId }).lean(), duplicate: true };
    }
    throw error;
  }
}

/** Undo a payment entered by mistake: the amount is owed again. */
async function reversePayment(req, supplierId, paymentId, { reason }) {
  const tenantId = req.emi.tenantId;
  if (!isOid(paymentId)) throw new AppError(400, "Payment ID galat hai");
  return withTxn(async (session) => {
    const payment = await SupplierPayment.findOneAndUpdate(
      { tenantId, _id: paymentId, supplierId, status: "DONE" },
      { $set: { status: "REVERSED", reversedAt: new Date(), reverseReason: reason } },
      { new: true, session }
    );
    if (!payment) throw new AppError(404, "Payment nahi mila ya pehle hi reverse ho chuka hai");
    const supplier = await Supplier.findOneAndUpdate({ tenantId, _id: payment.supplierId }, { $inc: { payablePaise: payment.amountPaise } }, { new: true, session });
    const journals = await JournalEntry.find({ tenantId, refType: "SupplierPayment", refId: payment._id }).session(session).lean();
    for (const j of journals.filter((x) => !x.event.endsWith("_REVERSED"))) {
      await saveJournals([reverseJournal(j)], { tenantId, refType: "SupplierPayment", refId: payment._id, date: today(), createdBy: req.user._id }, session);
    }
    await audit(req, "supplier.pay.reverse", { entity: "Supplier", entityId: payment.supplierId, after: { paymentNo: payment.paymentNo, amountPaise: payment.amountPaise }, reason }, session);
    return { payment: payment.toObject(), supplier: supplier?.toObject() };
  });
}

const listPayments = (tenantId, supplierId, limit = 100) =>
  SupplierPayment.find({ tenantId, supplierId }).sort({ createdAt: -1 }).limit(Math.min(limit, 500)).lean();

module.exports = { paySupplier, reversePayment, listPayments, ownSupplier };
