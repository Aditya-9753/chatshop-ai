const mongoose = require("mongoose");
const { encrypt, decrypt } = require("../utils/tokenCrypto");

// An encrypted string: written encrypted, read back decrypted
const tokenField = (options = {}) => ({ type: String, set: encrypt, get: decrypt, ...options });

// Health of a channel connection, shown on its Settings card
const connectionMeta = () => ({
  // How it was connected: manual (old token form), embedded_signup,
  // facebook_login or instagram_login
  authType: String,
  status: {
    type: String,
    enum: ["disconnected", "connected", "action_required", "error"],
    default: "disconnected",
  },
  connectedAt: Date,
  lastSyncAt: Date, // last successful call to Meta (send, receive or check)
  tokenExpiresAt: Date, // null when the token does not expire
  webhookSubscribed: { type: Boolean, default: false },
  permissions: [String],
  lastError: { code: String, message: String, at: Date },
});

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: [true, "Password is required"],
      minlength: 6,
      select: false,
    },
    phone: {
      type: String,
      required: [true, "Phone number is required"],
    },
    profilePhoto: {
      type: String,
      default: null,
    },
    role: {
      type: String,
      enum: ["user", "admin", "staff"],
      default: "user",
    },
    // Staff of a shop (cashier, accountant, agent…): they sign in like
    // everyone else but only reach that shop's EMI & billing panel
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    emiRoles: [
      {
        _id: false,
        role: { type: String, enum: ["STORE_ADMIN", "CASHIER", "ACCOUNTANT", "AGENT", "CUSTOM"], required: true },
        customRoleId: { type: mongoose.Schema.Types.ObjectId, ref: "CustomRole" }, // for a role the owner made
        storeId: { type: mongoose.Schema.Types.ObjectId, ref: "Store", default: null }, // null = every store
      },
    ],
    staffActive: { type: Boolean, default: true },
    staffAuthVersion: { type: Number, default: 0 },
    // New staff wait for the Super Admin before they can sign in
    approvalStatus: { type: String, enum: ["PENDING", "APPROVED", "REJECTED"], default: "APPROVED" },
    approvalNote: String,
    // Admin accounts: "super" (Super Admin, the default) or "admin" (an
    // Admin with their own login, name and the limited Admin panel)
    adminLevel: { type: String, enum: ["super", "admin"] },
    // An Admin account looks after one shop and sees only that shop's data
    adminShopId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    isVerified: {
      type: Boolean,
      default: false,
    },
    emailVerifiedAt: Date,
    phoneVerified: { type: Boolean, default: false },
    // The shop's Converzi plan. Plan codes live in the plans collection
    // (src/billing), so the Super Admin can add plans.
    subscription: {
      plan: { type: String, default: null, lowercase: true, trim: true },
      status: {
        type: String,
        enum: ["active", "inactive", "cancelled", "expired"],
        default: "inactive",
      },
      trial: { type: Boolean, default: false }, // free trial: no payment, no revenue
      interval: { type: String, enum: ["MONTHLY", "YEARLY", "ONE_TIME", null], default: null },
      planVersion: Number,
      pricePaise: { type: Number, default: 0 }, // recurring price before GST, from the last paid invoice
      startDate: Date,
      endDate: Date,
      cancelAtPeriodEnd: { type: Boolean, default: false },
      cancelledAt: Date,
      lastInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "PlatformInvoice" },
      razorpaySubscriptionId: String,
      razorpayCustomerId: String,
    },
    // Channel connections. Each one is a single Meta account per shop.
    // Access tokens are encrypted at rest (see utils/tokenCrypto) and never
    // leave the server: toJSON below strips them.
    whatsappConfig: {
      isConnected: { type: Boolean, default: false },
      phoneNumber: String,
      // Meta's phone number ID: used to match webhooks and in the send URL
      phoneNumberId: { type: String, index: true },
      // WhatsApp Business Account (WABA) ID
      businessAccountId: String,
      // Meta business portfolio that owns the WABA (from Embedded Signup)
      businessId: String,
      verifiedName: String,
      // Connected through the WhatsApp Business App (coexistence)
      coexistence: { type: Boolean, default: false },
      accessToken: tokenField(),
      // Two-step verification PIN set when the number was registered
      registrationPin: tokenField({ select: false }),
      webhookVerifyToken: String,
      ...connectionMeta(),
    },
    instagramConfig: {
      isConnected: { type: Boolean, default: false },
      username: String,
      name: String,
      profilePictureUrl: String,
      accountType: String, // BUSINESS or MEDIA_CREATOR
      // Instagram professional account ID: the entry.id on webhooks
      businessAccountId: { type: String, index: true },
      accessToken: tokenField(),
      ...connectionMeta(),
    },
    facebookConfig: {
      isConnected: { type: Boolean, default: false },
      pageName: String,
      pageId: { type: String, index: true },
      pagePictureUrl: String,
      // The Facebook user who authorised the Page
      connectedByName: String,
      accessToken: tokenField(),
      // Between Facebook Login and picking a Page: the user's token, kept
      // only for a few minutes so the Page list can be read
      pendingUserToken: tokenField({ select: false }),
      pendingExpiresAt: { type: Date, select: false },
      ...connectionMeta(),
    },
    // One-time value tying a Meta login popup to the user who opened it
    metaOAuth: {
      nonce: { type: String, select: false },
      platform: { type: String, select: false },
      expiresAt: { type: Date, select: false },
    },
    aiConfig: {
      isEnabled: { type: Boolean, default: true },
      language: {
        type: String,
        enum: ["english", "hindi", "hinglish"],
        default: "hinglish",
      },
      responseSpeed: {
        type: String,
        enum: ["instant", "natural"],
        default: "natural",
      },
    },
    businessInfo: {
      businessName: String,
      businessType: String,
      website: String,
      address: String,
      gstNumber: String,
      // UPI ID (VPA, e.g. sharmakirana@okaxis): udhaar reminders carry a pay link to it
      upiId: String,
      businessEmail: String,
      businessPhone: String,
      description: String,
      invoiceSettings: {
        customDesign: {
          logoPath: String,
          qrCodePath: String,
          signaturePath: String,
          layout: { type: String, enum: ["classic", "modern", "compact", "centered", "split", "custom"], default: "classic" },
          headerAlignment: { type: String, enum: ["left", "center", "right"], default: "left" },
          tableStyle: { type: String, enum: ["plain", "striped", "grid"], default: "plain" },
          sectionSpacing: { type: String, enum: ["compact", "normal", "relaxed"], default: "normal" },
          totalsAlignment: { type: String, enum: ["left", "right"], default: "right" },
          sectionsOrder: {
            type: [{ type: String, enum: ["customer", "items", "totals", "notes", "terms", "qrCode", "signature"] }],
            default: ["customer", "items", "totals", "notes", "terms", "qrCode", "signature"],
          },
          accentColor: { type: String, default: "#2563eb", match: /^#[0-9a-fA-F]{6}$/ },
          fontFamily: { type: String, enum: ["sans", "serif", "mono"], default: "sans" },
          headerText: { type: String, trim: true, maxlength: 120, default: "" },
          footerText: { type: String, trim: true, maxlength: 300, default: "" },
          terms: { type: [{ type: String, trim: true, maxlength: 300 }], default: [] },
          columns: {
            type: [{ type: String, enum: ["item", "quantity", "price", "amount"] }],
            default: ["item", "quantity", "price", "amount"],
          },
          showLogo: { type: Boolean, default: true },
          showAddress: { type: Boolean, default: true },
          showPhone: { type: Boolean, default: true },
          showGst: { type: Boolean, default: true },
          showCustomer: { type: Boolean, default: true },
          showShipping: { type: Boolean, default: true },
          showNotes: { type: Boolean, default: true },
          showTax: { type: Boolean, default: true },
          showPaymentMethod: { type: Boolean, default: true },
          showQrCode: { type: Boolean, default: false },
          showSignature: { type: Boolean, default: false },
        },
      },
    },
    stats: {
      totalMessages: { type: Number, default: 0 },
      totalCustomers: { type: Number, default: 0 },
      totalOrders: { type: Number, default: 0 },
      totalRevenue: { type: Number, default: 0 },
      messagesSent: { type: Number, default: 0 },
      messagesReceived: { type: Number, default: 0 },
      platforms: {
        whatsapp: { type: Number, default: 0 },
        instagram: { type: Number, default: 0 },
        facebook: { type: Number, default: 0 },
      },
    },
    // Password reset: only the sha256 hash of the emailed token is stored
    passwordResetToken: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    // JWTs issued before this moment are rejected (logs out old sessions)
    passwordChangedAt: Date,
    // Two-factor login with an authenticator app (TOTP)
    twoFactor: {
      enabled: { type: Boolean, default: false },
      secret: { type: String, select: false },
      pendingSecret: { type: String, select: false },
    },
    // Admins only: a second password for the same account that opens the
    // limited "Admin" panel (no platform settings, security, backup or deletes)
    adminPanel: {
      password: { type: String, select: false },
      // Admin-panel sessions issued before this moment are rejected
      changedAt: Date,
    },
    emailVerificationToken: { type: String, select: false },
    emailVerificationExpires: { type: Date, select: false },
    emailVerificationSentAt: Date,
    emailVerificationSendCount: { type: Number, default: 0, select: false },
    emailVerificationCodeHash: { type: String, select: false },
    emailVerificationCodeExpires: { type: Date, select: false },
    emailVerificationCodeAttempts: { type: Number, default: 0, select: false },
    phoneVerificationOtpHash: { type: String, select: false },
    phoneVerificationExpires: { type: Date, select: false },
    phoneVerificationSentAt: Date,
    phoneVerificationAttempts: { type: Number, default: 0, select: false },
  },
  {
    timestamps: true,
    toJSON: {
      // Never send platform access tokens or secrets to the browser
      transform(doc, ret) {
        delete ret.password;
        delete ret.staffAuthVersion;
        delete ret.passwordResetToken;
        delete ret.passwordResetExpires;
        delete ret.emailVerificationToken;
        delete ret.emailVerificationExpires;
        delete ret.emailVerificationSentAt;
        delete ret.emailVerificationCodeHash;
        delete ret.emailVerificationCodeExpires;
        delete ret.emailVerificationCodeAttempts;
        ret.isVerified = Boolean(ret.isVerified && ret.emailVerifiedAt);
        delete ret.emailVerifiedAt;
        delete ret.phoneVerificationOtpHash;
        delete ret.phoneVerificationExpires;
        delete ret.phoneVerificationSentAt;
        delete ret.phoneVerificationAttempts;
        if (ret.twoFactor) {
          delete ret.twoFactor.secret;
          delete ret.twoFactor.pendingSecret;
        }
        if (ret.adminPanel) delete ret.adminPanel.password;
        delete ret.metaOAuth;
        for (const key of ["whatsappConfig", "instagramConfig", "facebookConfig"]) {
          if (ret[key]) {
            ret[key].hasAccessToken = Boolean(ret[key].accessToken);
            delete ret[key].accessToken;
            delete ret[key].webhookVerifyToken;
            delete ret[key].registrationPin;
            delete ret[key].pendingUserToken;
            delete ret[key].pendingExpiresAt;
          }
        }
        return ret;
      },
    },
  }
);

// True when the JWT (issued at `iat`, in seconds) predates a password change
userSchema.methods.changedPasswordAfter = function (iat) {
  if (!this.passwordChangedAt) return false;
  return iat * 1000 < this.passwordChangedAt.getTime();
};

// Same check for sessions opened with the admin-panel password
userSchema.methods.changedAdminPanelPasswordAfter = function (iat) {
  if (!this.adminPanel?.changedAt) return false;
  return iat * 1000 < this.adminPanel.changedAt.getTime();
};

// Indexes for faster queries
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ "subscription.status": 1 });

module.exports = mongoose.models["User"] || mongoose.model("User", userSchema);
