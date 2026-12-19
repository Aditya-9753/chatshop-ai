const mongoose = require("mongoose");
const { tenantScope, Money } = require("../emi/plugins/tenantScope");

const { ObjectId } = mongoose.Schema.Types;

// A price agreed with one customer for one product (and pack). Saved when the
// owner ticks "remember this price for this customer", or set on the
// customer's page. It wins over the customer's price type and the default.
const customerPriceSchema = new mongoose.Schema(
  {
    customerId: { type: ObjectId, ref: "Customer", required: true },
    productId: { type: ObjectId, ref: "Product", required: true },
    unit: { type: String, required: true }, // the product's base unit or one of its packs
    pricePaise: Money({ required: true }),
    setBy: { type: ObjectId, ref: "User" },
    source: { type: String, enum: ["bill", "manual", "whatsapp"], default: "manual" },
  },
  { timestamps: true }
);
customerPriceSchema.plugin(tenantScope);
customerPriceSchema.index({ tenantId: 1, customerId: 1, productId: 1, unit: 1 }, { unique: true });

module.exports = mongoose.models.CustomerPrice || mongoose.model("CustomerPrice", customerPriceSchema);
