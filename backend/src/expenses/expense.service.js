const mongoose = require("mongoose");
const { saveJournals, today } = require("../emi/utils/helpers");
const { ACC, dr, cr, journal, reverse: reverseJournal } = require("../emi/domain/ledger");
const { JournalEntry } = require("../emi/models/finance");
const { Expense, CATEGORIES } = require("./models");

// Shop expenses for the dashboard (Expenses page) and WhatsApp ("aaj 500
// bijli ka bill diya"). Each one also books Dr shop expenses / Cr cash or
// bank; deleting one books the mirror entry.

class ExpenseError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

const PAYMENT_ACCOUNT = { CASH: ACC.CASH, BANK: ACC.BANK, UPI: ACC.BANK };
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const oid = (id) => new mongoose.Types.ObjectId(String(id));

/** { amountPaise, category?, method?, date?, note?, source? } → the saved expense */
async function addExpense(userId, { amountPaise, category = "OTHER", method = "CASH", date, note, source = "DASHBOARD" }, idempotencyKey) {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new ExpenseError("Amount 0 se zyada hona chahiye");
  if (amountPaise > 1e10) throw new ExpenseError("Amount bahut bada hai");
  if (!CATEGORIES[category]) throw new ExpenseError("Category galat hai");
  if (!PAYMENT_ACCOUNT[method]) throw new ExpenseError("Payment method CASH, UPI ya BANK ho");
  const day = date || today();
  if (!isDay(day) || day > today()) throw new ExpenseError("Date aaj ya pehle ki honi chahiye");
  const tenantId = oid(userId);
  if (idempotencyKey) {
    const existing = await Expense.findOne({ tenantId, idempotencyKey }).lean();
    if (existing) return { ...existing, duplicate: true };
  }
  let expense;
  try {
    expense = await Expense.create({ tenantId, date: day, category, amountPaise, method, note: note ? String(note).trim().slice(0, 200) : undefined, source, idempotencyKey: idempotencyKey || undefined, createdBy: tenantId });
  } catch (error) {
    if (error.code === 11000 && idempotencyKey) return { ...(await Expense.findOne({ tenantId, idempotencyKey }).lean()), duplicate: true };
    throw error;
  }
  try {
    await saveJournals([journal("EXPENSE_PAID", [dr(ACC.EXPENSES, amountPaise), cr(PAYMENT_ACCOUNT[method], amountPaise)])], {
      tenantId,
      refType: "Expense",
      refId: expense._id,
      date: day,
      createdBy: tenantId,
    });
  } catch (error) {
    await Expense.deleteOne({ tenantId, _id: expense._id }).catch(() => {});
    throw error;
  }
  return expense.toObject();
}

async function deleteExpense(userId, id) {
  if (!mongoose.isValidObjectId(id)) throw new ExpenseError("Expense ID galat hai", 400);
  const tenantId = oid(userId);
  const expense = await Expense.findOneAndDelete({ tenantId, _id: id });
  if (!expense) throw new ExpenseError("Expense nahi mila", 404);
  const journals = await JournalEntry.find({ tenantId, refType: "Expense", refId: expense._id }).lean();
  for (const j of journals.filter((x) => !x.event.endsWith("_REVERSED"))) {
    await saveJournals([reverseJournal(j)], { tenantId, refType: "Expense", refId: expense._id, date: today(), createdBy: tenantId });
  }
  return expense.toObject();
}

// India dates covering [start, end) (Date objects)
const dayRange = (start, end) => ({ from: today(new Date(start).getTime()), to: today(new Date(end).getTime() - 1) });

/** Expenses between two India dates (inclusive), with totals by category */
async function listExpenses(userId, { from, to, category, limit = 500 } = {}) {
  const tenantId = oid(userId);
  const filter = { tenantId };
  if (from || to) filter.date = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  if (category && CATEGORIES[category]) filter.category = category;
  const [rows, totals] = await Promise.all([
    Expense.find(filter).sort({ date: -1, createdAt: -1 }).limit(Math.min(Number(limit) || 500, 1000)).lean(),
    Expense.aggregate([{ $match: filter }, { $group: { _id: "$category", total: { $sum: "$amountPaise" }, count: { $sum: 1 } } }, { $sort: { total: -1 } }]),
  ]);
  return {
    rows,
    totalPaise: totals.reduce((s, t) => s + t.total, 0),
    byCategory: totals.map((t) => ({ category: t._id, label: CATEGORIES[t._id] || t._id, totalPaise: t.total, count: t.count })),
  };
}

/** Total for Reports: { totalPaise, byCategory } for [start, end) */
async function totalFor(userId, { start, end }) {
  const { totalPaise, byCategory } = await listExpenses(userId, { ...dayRange(start, end), limit: 1 });
  return { totalPaise, byCategory };
}

module.exports = { addExpense, deleteExpense, listExpenses, totalFor, ExpenseError, CATEGORIES };
