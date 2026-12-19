const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
    },
    description: String,
    price: {
      type: Number,
      required: true,
    },
    // `price` above is the default selling price, in rupees, per base unit
    comparePrice: Number, // MRP (rupees), shown as the original price
    // Legacy rupee mirror of the purchase cost; lastCostPaise/avgCostPaise
    // are the source of truth and pricing.service keeps this in step
    costPrice: { type: Number, min: 0 },
    // Price for customers whose price type is wholesale (paise per base unit)
    wholesalePricePaise: { type: Number, default: null, validate: { validator: (v) => v === null || (Number.isInteger(v) && v >= 0), message: "{PATH} paise me integer ho" } },
    // Purchase cost per base unit, paise: the latest purchase, and the
    // weighted average over the stock bought (what profit is costed at)
    lastCostPaise: { type: Number, default: null, validate: { validator: (v) => v === null || (Number.isInteger(v) && v >= 0), message: "{PATH} paise me integer ho" } },
    avgCostPaise: { type: Number, default: null, validate: { validator: (v) => v === null || (Number.isInteger(v) && v >= 0), message: "{PATH} paise me integer ho" } },
    // Stock is counted in baseUnit; units are packs it is also sold in
    // (e.g. { name: "carton", factor: 24 } = 24 base units)
    baseUnit: { type: String, enum: ["pc", "kg", "g", "l", "ml", "m", "dozen", "pack", "box"], default: "pc" },
    units: [
      {
        _id: false,
        name: { type: String, trim: true, lowercase: true, required: true },
        factor: { type: Number, required: true, min: 0.001 },
      },
    ],
    images: [String],
    category: String,
    sku: String,
    stock: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    tags: [String],
    vectorEmbedding: {
      type: [Number],
      default: undefined,
      select: false,
    },
    embeddingModel: { type: String, select: false },
    embeddingContentHash: { type: String, select: false },
    embeddingStatus: {
      type: String,
      enum: ["pending", "ready", "failed", "disabled"],
      default: "disabled",
      select: false,
    },
    // GST invoice details; serialized products (phones) are sold by IMEI
    hsn: { type: String, trim: true },
    gstRatePct: { type: Number, enum: [0, 5, 12, 18, 28], default: 18 },
    serialized: { type: Boolean, default: false },
  },
  {
    timestamps: true,
  }
);

productSchema.index({ userId: 1, isActive: 1 });
// Product list, newest first
productSchema.index({ userId: 1, createdAt: -1 });
productSchema.index(
  { userId: 1, isActive: 1, name: "text", description: "text", category: "text", tags: "text" },
  { name: "shop_active_product_text" },
);

module.exports = mongoose.models["Product"] || mongoose.model("Product", productSchema);
