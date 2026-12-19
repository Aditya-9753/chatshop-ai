const mongoose = require("mongoose");
const { tenantScope } = require("../emi/plugins/tenantScope");

const { ObjectId } = mongoose.Schema.Types;

// Every change to a product's stock, with the document that caused it.
// Product.stock is the running balance; the sum of a product's movements
// equals it. Insert-only: a mistake is fixed by a new, opposite movement.
const MOVEMENT_TYPES = [
  "OPENING", // stock that existed before movements were recorded, or typed in for a new product
  "PURCHASE",
  "PURCHASE_CANCEL", // a reversed purchase bill takes its stock back out
  "PURCHASE_RETURN",
  "SALE",
  "SALE_RETURN",
  "SALE_CANCEL", // a cancelled invoice puts its stock back
  "ADJUSTMENT", // counted / corrected by hand (dashboard or WhatsApp)
];

const stockMovementSchema = new mongoose.Schema(
  {
    productId: { type: ObjectId, ref: "Product", required: true },
    type: { type: String, enum: MOVEMENT_TYPES, required: true },
    // Signed, in the product's base unit (+ in, − out)
    baseQty: { type: Number, required: true },
    // What the bill / document said, when it used a pack ("2 carton")
    qty: Number,
    unit: String,
    balanceAfter: { type: Number, required: true },
    // Cost per base unit at the time (paise), when known
    unitCostPaise: { type: Number, default: null },
    sourceType: { type: String, required: true }, // Invoice, Order, Product, Assistant, Migration…
    sourceId: { type: ObjectId, default: null },
    note: String,
    createdBy: { type: ObjectId, ref: "User" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
stockMovementSchema.plugin(tenantScope);
stockMovementSchema.index({ tenantId: 1, productId: 1, createdAt: -1 });
stockMovementSchema.index({ tenantId: 1, sourceType: 1, sourceId: 1 });

const blockChange = function () {
  throw new Error("Stock movement badli ya mitayi nahi ja sakti; ulta movement banao");
};
// deleteOne/deleteMany stay open only for undoing a failed write without a
// transaction (stock.service.undo) and for migration rollback
stockMovementSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne"], blockChange);
stockMovementSchema.pre("save", function () {
  if (!this.isNew) blockChange();
});

const StockMovement = mongoose.models.StockMovement || mongoose.model("StockMovement", stockMovementSchema);

module.exports = { StockMovement, MOVEMENT_TYPES };
