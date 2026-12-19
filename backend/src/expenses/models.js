const mongoose = require("mongoose");
const { tenantScope, Money } = require("../emi/plugins/tenantScope");

const { ObjectId } = mongoose.Schema.Types;

// Shop running costs (rent, salary, bijli…). They don't touch stock; Reports
// takes them off gross profit to show net profit, and the books get
// Dr shop expenses / Cr cash or bank. tenantId = the owner's user id.
const CATEGORIES = {
  RENT: "Rent",
  SALARY: "Salary / staff",
  ELECTRICITY: "Electricity",
  TRANSPORT: "Transport / delivery",
  TEA_SNACKS: "Chai-pani",
  REPAIRS: "Repairs",
  PHONE_INTERNET: "Phone / internet",
  PACKING: "Packing material",
  OTHER: "Other",
};

const expenseSchema = new mongoose.Schema(
  {
    date: { type: String, required: true }, // YYYY-MM-DD (India)
    category: { type: String, enum: Object.keys(CATEGORIES), default: "OTHER" },
    amountPaise: Money({ min: 1 }),
    method: { type: String, enum: ["CASH", "UPI", "BANK"], default: "CASH" },
    note: { type: String, trim: true, maxlength: 200 },
    source: { type: String, enum: ["DASHBOARD", "WHATSAPP"], default: "DASHBOARD" },
    idempotencyKey: String,
    createdBy: { type: ObjectId, ref: "User" },
  },
  { timestamps: true }
);
expenseSchema.plugin(tenantScope);
expenseSchema.index({ tenantId: 1, date: -1 });
expenseSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });

const Expense = mongoose.models.Expense || mongoose.model("Expense", expenseSchema);

module.exports = { Expense, CATEGORIES };
