const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema(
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
    phone: {
      type: String,
      required: false, // Optional for Facebook/Instagram users
    },
    email: String,
    platform: {
      type: String,
      enum: ["whatsapp", "instagram", "facebook"],
      required: true,
    },
    platformId: String, // WhatsApp/Instagram/Facebook User ID
    // Profile photo where the platform shares one (Messenger, Instagram)
    profilePicture: String,
    // Where this person is in the sales funnel, set from the inbox
    leadStatus: {
      type: String,
      enum: ["new", "contacted", "qualified", "won", "lost"],
      default: "new",
    },
    tags: [String],
    notes: String,
    lastMessageDate: Date,
    totalOrders: { type: Number, default: 0 },
    totalSpent: { type: Number, default: 0 },
    isBlocked: { type: Boolean, default: false },
    // Which price list a new bill starts from (a product-specific price saved
    // for this customer wins over both)
    priceType: { type: String, enum: ["retail", "wholesale"], default: "retail" },
    // KYC and billing details used by EMI & billing
    pan: { type: String, uppercase: true, trim: true },
    address: String,
    stateCode: String, // GST state code, decides CGST+SGST or IGST
    gstin: { type: String, uppercase: true, trim: true },
    kycStatus: { type: String, enum: ["NONE", "PENDING", "VERIFIED", "REJECTED"], default: "NONE" },
    kycDocs: [
      {
        _id: false,
        type: { type: String, enum: ["PAN", "AADHAAR", "VOTER_ID", "PASSPORT", "DRIVING_LICENCE", "OTHER"] },
        number: String,
        url: String,
        addedAt: { type: Date, default: Date.now },
      },
    ],
    kycVerifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    kycVerifiedAt: Date,
    riskGrade: { type: String, enum: ["A", "B", "C", "D"], default: "B" },
  },
  {
    timestamps: true,
  }
);

customerSchema.index({ userId: 1, phone: 1 });
// Every incoming webhook message looks its sender up by platform ID; this
// also serves the plain { userId, platform } filter as a prefix
customerSchema.index({ userId: 1, platform: 1, platformId: 1 });
// Customers list (latest conversation first) and new-customer counts by date
customerSchema.index({ userId: 1, lastMessageDate: -1 });
customerSchema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.models["Customer"] || mongoose.model("Customer", customerSchema);
