const mongoose = require("mongoose");

const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;

// Money a customer paid against their udhaar (dues), in paise. One receipt
// can settle several bills, oldest first; `allocations` says which, and how
// much of each. Written once (insert-only), by khata.service.recordPayment.
const allocationSchema = new Schema(
  {
    kind: { type: String, enum: ["ORDER", "INVOICE"], required: true },
    refId: { type: ObjectId, required: true },
    number: String,
    amountPaise: { type: Number, required: true },
    // INVOICE: the EMI receipt made for it
    paymentId: ObjectId,
  },
  { _id: false }
);

const customerPaymentSchema = new Schema(
  {
    userId: { type: ObjectId, ref: "User", required: true },
    customerId: { type: ObjectId, ref: "Customer", required: true },
    receiptNo: { type: String, required: true },
    amountPaise: { type: Number, required: true, min: 1 },
    method: { type: String, enum: ["CASH", "UPI"], default: "CASH" },
    allocations: [allocationSchema],
    // DONE: every allocation applied. PARTIAL: something failed half way;
    // `allocations` holds only what was really applied
    status: { type: String, enum: ["DONE", "PARTIAL"], default: "DONE" },
    error: String,
    source: { type: String, enum: ["WHATSAPP", "DASHBOARD"], required: true },
    idempotencyKey: { type: String, required: true },
    note: String,
    createdBy: { type: ObjectId, ref: "User" },
  },
  { timestamps: true }
);

customerPaymentSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
customerPaymentSchema.index({ userId: 1, customerId: 1, createdAt: -1 });

// An udhaar reminder sent to a customer (only ever after the owner approved
// that exact amount). One per customer per day: `day` (YYYY-MM-DD, India) is
// part of a unique index, so a double tap or two staff can't send twice
const paymentReminderSchema = new Schema(
  {
    userId: { type: ObjectId, ref: "User", required: true },
    customerId: { type: ObjectId, ref: "Customer", required: true },
    day: { type: String, required: true },
    amountPaise: { type: Number, required: true },
    status: { type: String, enum: ["SENDING", "SENT"], default: "SENDING" },
    mode: { type: String, enum: ["SESSION", "TEMPLATE"] },
    withUpiLink: Boolean,
    messageId: ObjectId, // the shop inbox message
    source: { type: String, enum: ["WHATSAPP", "DASHBOARD"], required: true },
    approvedBy: { type: ObjectId, ref: "User" },
  },
  { timestamps: true }
);
paymentReminderSchema.index({ userId: 1, customerId: 1, day: 1 }, { unique: true });
paymentReminderSchema.index({ userId: 1, customerId: 1, createdAt: -1 });

const PaymentReminder = mongoose.models.PaymentReminder || mongoose.model("PaymentReminder", paymentReminderSchema);

const CustomerPayment = mongoose.models.CustomerPayment || mongoose.model("CustomerPayment", customerPaymentSchema);

module.exports = { CustomerPayment, PaymentReminder };
