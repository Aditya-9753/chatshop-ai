const mongoose = require("mongoose");
const { tenantScope, Money } = require("../emi/plugins/tenantScope");

const { ObjectId, Mixed } = mongoose.Schema.Types;
const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);
const nullablePaise = { type: Number, default: null, validate: { validator: (v) => v === null || Number.isInteger(v), message: "{PATH} paise me integer ho" } };

// Who the shop buys from. payablePaise is what the shop still owes them
// (supplier payable, account 2400); it moves only with confirmed purchases,
// their reversals and payments to the supplier.
const supplierSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    nameKey: { type: String, required: true },
    phone: { type: String, trim: true },
    gstin: { type: String, uppercase: true, trim: true },
    address: String,
    payablePaise: Money(),
    totalPurchasedPaise: Money(),
    billCount: { type: Number, default: 0 },
    lastPurchaseAt: Date,
    notes: String,
    active: { type: Boolean, default: true },
    createdBy: { type: ObjectId, ref: "User" },
  },
  { timestamps: true }
);
supplierSchema.plugin(tenantScope);
supplierSchema.index({ tenantId: 1, nameKey: 1 });
supplierSchema.index({ tenantId: 1, gstin: 1 }, { partialFilterExpression: { gstin: { $type: "string" } } });

// "This supplier's 'TATA SALT 1KG' is our product X, bought by the carton":
// saved when the owner confirms a match, used to match the next bill
const supplierItemMapSchema = new mongoose.Schema(
  {
    supplierId: { type: ObjectId, ref: "Supplier", required: true },
    nameKey: { type: String, required: true },
    name: String, // as printed on the bill
    productId: { type: ObjectId, ref: "Product", required: true },
    unit: String, // the product unit the supplier bills in
    timesUsed: { type: Number, default: 1 },
  },
  { timestamps: true }
);
supplierItemMapSchema.plugin(tenantScope);
supplierItemMapSchema.index({ tenantId: 1, supplierId: 1, nameKey: 1 }, { unique: true });

const MATCH_STATUS = ["MATCHED", "SUGGESTED", "UNMATCHED", "NEW", "SKIP"];

const purchaseLineSchema = new mongoose.Schema(
  {
    no: { type: Number, required: true },
    // As read from the bill (rupees, the model's own words), for the record
    raw: Mixed,
    name: { type: String, default: "" },
    nameLatin: { type: String, default: null }, // a Devanagari name in Roman letters, for matching
    qty: { type: Number, default: null }, // in `unit`
    unit: { type: String, default: null }, // unit on the bill (normalised), null if not printed
    ratePaise: nullablePaise,
    discountPaise: { ...nullablePaise },
    taxPct: { type: Number, default: null },
    taxPaise: nullablePaise,
    // Line value before tax, the base for cost (taxable value)
    taxablePaise: nullablePaise,
    amountPaise: nullablePaise, // line total as printed
    hsn: String,
    barcode: String,
    unclear: [String], // fields the model could not read on this line

    status: { type: String, enum: MATCH_STATUS, default: "UNMATCHED" },
    via: { type: String, enum: ["MAP", "BARCODE", "NAME", "OWNER", null], default: null },
    productId: { type: ObjectId, ref: "Product", default: null },
    candidates: [{ _id: false, productId: ObjectId, name: String }],
    // When the owner chose "new product"
    newProduct: {
      name: String,
      pricePaise: nullablePaise, // selling price per base unit
      baseUnit: String,
      gstRatePct: Number,
    },

    // Filled in on confirm
    productUnit: String, // the product unit `qty` is counted in
    factor: Number, // base units per productUnit
    baseQty: Number,
    costPaise: nullablePaise, // landed cost of the line (freight share in, claimable GST out)
    unitCostPaise: nullablePaise, // per base unit
    prevAvgCostPaise: nullablePaise,
    prevLastCostPaise: nullablePaise,
    newAvgCostPaise: nullablePaise,
    sellingPricePaise: nullablePaise, // product's price at confirm, for the "cost went up" hint
  },
  { _id: false }
);

// A supplier's bill. DRAFT until the owner confirms it; CONFIRMED adds the
// stock, cost and payable; REVERSED undoes all three; DISCARDED drafts are
// kept only for the record.
const purchaseBillSchema = new mongoose.Schema(
  {
    purchaseNo: String, // PB-000001, given on confirm
    status: { type: String, enum: ["DRAFT", "CONFIRMED", "REVERSED", "DISCARDED"], default: "DRAFT" },
    source: { type: String, enum: ["WHATSAPP", "DASHBOARD", "MANUAL"], required: true },

    // The original photo / PDF, stored privately (purchases/files.js)
    file: {
      key: String,
      mimeType: String,
      size: Number,
      sha256: String,
      originalName: String,
    },
    // What the AI read, untouched, and how
    extraction: {
      provider: String,
      model: String,
      ms: Number,
      raw: Mixed,
      error: String,
      readable: Boolean,
      isPurchaseBill: Boolean,
      notes: String,
      unclear: [String],
    },

    supplierId: { type: ObjectId, ref: "Supplier", default: null },
    supplier: { name: String, phone: String, gstin: String, address: String },
    billNo: { type: String, default: null },
    billNoKey: { type: String, default: null },
    billDate: { type: String, default: null }, // YYYY-MM-DD as printed; uploadedAt is createdAt

    lines: [purchaseLineSchema],
    chargesPaise: Money(), // freight, packing, loading: part of item cost
    charges: [{ _id: false, label: String, amountPaise: Number }],
    billDiscountPaise: Money(),
    roundOffPaise: Money(), // signed
    extraTaxPaise: Money(), // tax printed only as a bill total, spread over lines
    amountsIncludeTax: { type: Boolean, default: false },
    totalPaise: nullablePaise, // grand total as printed
    computedTotalPaise: nullablePaise,
    paidPaise: Money(),
    paymentMethod: { type: String, enum: ["CASH", "BANK", "UPI", null], default: null },
    // null: decided from the GSTINs; true/false: the owner's choice
    gstClaimable: { type: Boolean, default: null },

    taxPaise: Money(), // total GST on the bill
    inventoryPaise: Money(), // what went into stock at cost
    expensePaise: Money(), // skipped (non-stock) lines
    inputGstPaise: Money(),

    duplicateOf: [{ _id: false, billId: ObjectId, purchaseNo: String, reason: String }],
    allowDuplicate: { type: Boolean, default: false },

    priceHints: [{ _id: false, productId: ObjectId, name: String, oldCostPaise: Number, newCostPaise: Number, sellingPricePaise: Number }],

    confirmedAt: Date,
    confirmedBy: { type: ObjectId, ref: "User" },
    reversedAt: Date,
    reversedBy: { type: ObjectId, ref: "User" },
    reverseReason: String,
    createdBy: { type: ObjectId, ref: "User" },
  },
  { timestamps: true, optimisticConcurrency: true }
);
purchaseBillSchema.plugin(tenantScope);
purchaseBillSchema.index({ tenantId: 1, createdAt: -1 });
purchaseBillSchema.index({ tenantId: 1, supplierId: 1, billDate: -1 });
purchaseBillSchema.index({ tenantId: 1, "file.sha256": 1 });
purchaseBillSchema.index({ tenantId: 1, purchaseNo: 1 }, { unique: true, partialFilterExpression: { purchaseNo: { $type: "string" } } });
// One confirmed bill per supplier bill number, even with two confirms racing
purchaseBillSchema.index(
  { tenantId: 1, supplierId: 1, billNoKey: 1 },
  { unique: true, partialFilterExpression: { status: "CONFIRMED", billNoKey: { $type: "string" } }, name: "one_confirmed_bill_per_supplier_billno" }
);

// Money paid to a supplier against what the shop owes them (lowers
// payablePaise). A mistaken entry is reversed, never deleted.
const supplierPaymentSchema = new mongoose.Schema(
  {
    supplierId: { type: ObjectId, ref: "Supplier", required: true },
    paymentNo: { type: String, required: true },
    amountPaise: Money({ min: 1 }),
    method: { type: String, enum: ["CASH", "UPI", "BANK"], default: "CASH" },
    date: { type: String, required: true }, // YYYY-MM-DD
    note: String,
    source: { type: String, enum: ["DASHBOARD", "WHATSAPP"], default: "DASHBOARD" },
    status: { type: String, enum: ["DONE", "REVERSED"], default: "DONE" },
    reversedAt: Date,
    reverseReason: String,
    idempotencyKey: String,
    createdBy: { type: ObjectId, ref: "User" },
  },
  { timestamps: true }
);
supplierPaymentSchema.plugin(tenantScope);
supplierPaymentSchema.index({ tenantId: 1, supplierId: 1, createdAt: -1 });
supplierPaymentSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } } });

module.exports = {
  SupplierPayment: model("SupplierPayment", supplierPaymentSchema),
  Supplier: model("Supplier", supplierSchema),
  SupplierItemMap: model("SupplierItemMap", supplierItemMapSchema),
  PurchaseBill: model("PurchaseBill", purchaseBillSchema),
  MATCH_STATUS,
};
