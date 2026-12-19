const mongoose = require("mongoose");
const { tenantScope, Money } = require("../plugins/tenantScope");

const { ObjectId } = mongoose.Schema.Types;

// Customers and products are Converzi's own collections (with KYC and GST
// fields added); this file holds what the counter sale adds on top.

// One physical unit of a serialized product (a phone, by IMEI)
const inventoryItemSchema = new mongoose.Schema(
  {
    storeId: { type: ObjectId, ref: "Store", required: true },
    productId: { type: ObjectId, ref: "Product", required: true },
    imei: { type: String, required: true, trim: true },
    status: { type: String, enum: ["IN_STOCK", "SOLD"], default: "IN_STOCK" },
    invoiceId: { type: ObjectId, ref: "Invoice", default: null },
    soldAt: Date,
    addedBy: { type: ObjectId, ref: "User" },
  },
  { timestamps: true }
);
inventoryItemSchema.plugin(tenantScope);
inventoryItemSchema.index({ tenantId: 1, imei: 1 }, { unique: true });
inventoryItemSchema.index({ tenantId: 1, storeId: 1, productId: 1, status: 1 });
inventoryItemSchema.index({ tenantId: 1, productId: 1, status: 1 });

const lineSchema = new mongoose.Schema(
  {
    productId: { type: ObjectId, ref: "Product" },
    name: String,
    hsn: String,
    imei: String,
    qty: { type: Number, default: 1 }, // in `unit`; may be decimal (kg, litre)
    // The pack sold and how many base units it holds; baseQty = qty × factor
    // is what left stock. Old lines have none of these: unit = base, factor 1
    unit: String,
    unitFactor: Number,
    baseQty: Number,
    gstRatePct: Number,
    // Where listPrice came from: CUSTOMER (price saved for this customer),
    // WHOLESALE / RETAIL (customer's price type), DEFAULT; unitPrice differing
    // from it is a manual change at the counter
    priceSource: String,
    // Snapshot of the purchase cost at the time of sale (never shown to the
    // customer): per unit sold, and for the line. null = cost not known
    unitCostPaise: { type: Number, default: null },
    costTotal: { type: Number, default: null },
    listPrice: Money(),
    unitPrice: Money(),
    discount: Money(),
    gross: Money(),
    taxable: Money(),
    cgst: Money(),
    sgst: Money(),
    igst: Money(),
    // Taken back so far (sale returns): qty in `unit`, and the share of each
    // amount that went with it
    returnedQty: { type: Number, default: 0 },
    returned: {
      baseQty: { type: Number, default: 0 },
      gross: Money(),
      taxable: Money(),
      cgst: Money(),
      sgst: Money(),
      igst: Money(),
      costTotal: { type: Number, default: 0 },
    },
  },
  { _id: false }
);

// One sale return (credit note): items taken back, and where the money went:
// off what the customer still owed first, the rest refunded
const saleReturnSchema = new mongoose.Schema(
  {
    returnNo: { type: String, required: true },
    date: { type: String, required: true },
    lines: [
      {
        _id: false,
        index: Number,
        name: String,
        imei: String,
        qty: Number,
        unit: String,
        baseQty: Number,
        gross: Money(),
        taxable: Money(),
        cgst: Money(),
        sgst: Money(),
        igst: Money(),
        costTotal: { type: Number, default: null },
      },
    ],
    total: Money(),
    dueReduced: Money(),
    refund: Money(),
    refundMethod: String,
    reason: String,
    idempotencyKey: String,
    createdBy: { type: ObjectId, ref: "User" },
    createdByName: String,
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const invoiceSchema = new mongoose.Schema(
  {
    storeId: { type: ObjectId, ref: "Store", required: true },
    invoiceNo: { type: String, required: true },
    date: { type: String, required: true }, // YYYY-MM-DD
    customerId: { type: ObjectId, ref: "Customer", required: true },
    customer: { name: String, phone: String, pan: String, address: String, stateCode: String, gstin: String },
    seller: { name: String, legalName: String, gstin: String, address: String, stateCode: String, storeName: String, phone: String, terms: String },
    lines: [lineSchema],
    grossTotal: Money(),
    taxable: Money(),
    cgst: Money(),
    sgst: Money(),
    igst: Money(),
    discount: Money(),
    paidAtSale: Money(),
    financed: Money(),
    // Pay-later (CREDIT) sales: what has come in so far and what is still owed
    amountPaid: Money(),
    balanceDue: Money(),
    dueDate: String, // YYYY-MM-DD
    interState: Boolean,
    // GST: a tax invoice. NONE: a bill without GST (no tax split out)
    taxMode: { type: String, enum: ["GST", "NONE"], default: "GST" },
    financeType: { type: String, enum: ["NONE", "SHOP_EMI", "NBFC", "CREDIT"], default: "NONE" },
    status: {
      type: String,
      enum: ["PAID", "UNPAID", "PARTIALLY_PAID", "EMI_ACTIVE", "EMI_CLOSED", "FORECLOSED", "PENDING_APPROVAL", "NBFC_PENDING", "CANCELLED"],
      required: true,
    },
    emiContractId: { type: ObjectId, ref: "EmiContract", default: null },
    nbfcCaseId: { type: ObjectId, ref: "NbfcCase", default: null },
    orderId: { type: ObjectId, ref: "Order", default: null }, // the matching Converzi order
    idempotencyKey: String,
    note: String,
    createdBy: { type: ObjectId, ref: "User" },
    cancelledAt: Date,
    cancelReason: String,
    returns: [saleReturnSchema],
    returnedTotal: Money(),
  },
  { timestamps: true }
);
invoiceSchema.plugin(tenantScope);
invoiceSchema.index({ tenantId: 1, invoiceNo: 1 }, { unique: true });
invoiceSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
invoiceSchema.index({ tenantId: 1, storeId: 1, createdAt: -1 });
invoiceSchema.index({ tenantId: 1, customerId: 1 });
invoiceSchema.index({ tenantId: 1, balanceDue: 1, dueDate: 1 });
invoiceSchema.index(
  { tenantId: 1, status: 1, dueDate: 1 },
  { name: "shop_due_list" },
);
invoiceSchema.index(
  { tenantId: 1, storeId: 1, status: 1, dueDate: 1 },
  { name: "shop_store_due_list" },
);

const paymentSchema = new mongoose.Schema(
  {
    storeId: { type: ObjectId, ref: "Store", required: true },
    receiptNo: { type: String, required: true },
    date: { type: String, required: true },
    purpose: { type: String, enum: ["SALE", "EMI", "FORECLOSURE", "DUE"], required: true }, // DUE: later payment on a pay-later sale
    invoiceId: { type: ObjectId, ref: "Invoice" },
    emiContractId: { type: ObjectId, ref: "EmiContract" },
    customerId: { type: ObjectId, ref: "Customer" },
    method: { type: String, enum: ["CASH", "UPI", "CREDIT_CARD", "DEBIT_CARD", "BANK"], required: true },
    amount: Money({ required: true }),
    mdrRatePct: { type: Number, default: 0 },
    mdr: Money(),
    gstOnMdr: Money(),
    netSettled: Money(),
    txnRef: String, // gateway / UPI reference the cashier types in
    allocations: [
      {
        _id: false,
        installmentId: { type: ObjectId, ref: "EmiInstallment" },
        no: Number,
        lateFee: Money(),
        interestGst: Money(),
        interest: Money(),
        principal: Money(),
      },
    ],
    advance: Money(),
    idempotencyKey: String,
    status: { type: String, enum: ["CAPTURED", "SETTLED", "REVERSED"], default: "SETTLED" },
    settledAt: Date,
    receivedBy: { type: ObjectId, ref: "User" },
  },
  { timestamps: true }
);
paymentSchema.plugin(tenantScope);
paymentSchema.index({ tenantId: 1, receiptNo: 1 }, { unique: true });
paymentSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });
paymentSchema.index({ tenantId: 1, storeId: 1, createdAt: -1 });
paymentSchema.index({ tenantId: 1, txnRef: 1 });

const InventoryItem = mongoose.models.InventoryItem || mongoose.model("InventoryItem", inventoryItemSchema);
const Invoice = mongoose.models.Invoice || mongoose.model("Invoice", invoiceSchema);
const Payment = mongoose.models.Payment || mongoose.model("Payment", paymentSchema);

module.exports = { InventoryItem, Invoice, Payment };
