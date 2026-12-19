const mongoose = require("mongoose");

// WhatsApp AI Business Assistant: a shop owner messages Converzi's own
// WhatsApp number to run their shop. Everything here is kept apart from the
// customer inbox (Conversation / Message / Customer): different collections,
// webhook, services and dashboard screens.

const { Schema } = mongoose;
const ObjectId = Schema.Types.ObjectId;

const OPERATION_GROUPS = ["inventory", "sales", "billing", "orders", "customers", "reports"];

// The owner's verified WhatsApp number, linked to their Converzi account
const connectionSchema = new Schema(
  {
    userId: { type: ObjectId, ref: "User", required: true, unique: true },
    // Digits only, with country code (e.g. 919876543210)
    whatsappNumber: { type: String, required: true },
    verified: { type: Boolean, default: false },
    verifiedAt: Date,
    assistantEnabled: { type: Boolean, default: true },
    preferredLanguage: { type: String, enum: ["auto", "english", "hindi", "hinglish"], default: "auto" },
    // Which kinds of work the assistant may do; writes can be switched off
    allowedOperations: {
      inventory: { type: Boolean, default: true },
      sales: { type: Boolean, default: true },
      billing: { type: Boolean, default: true },
      orders: { type: Boolean, default: true },
      customers: { type: Boolean, default: true },
      reports: { type: Boolean, default: true },
    },
    allowWrites: { type: Boolean, default: true },
    notifications: {
      dailySummary: { type: Boolean, default: false },
      lowStockAlerts: { type: Boolean, default: false },
    },
    // OTP for linking: only a hash is stored
    otp: {
      hash: { type: String, select: false },
      expiresAt: Date,
      attempts: { type: Number, default: 0 },
      sentAt: Date,
      // Sends in the current hour, to stop OTP flooding a number
      windowStart: Date,
      windowCount: { type: Number, default: 0 },
    },
    lastMessageAt: Date,
  },
  { timestamps: true }
);
// One verified link per WhatsApp number across every shop
connectionSchema.index({ whatsappNumber: 1 }, { unique: true, partialFilterExpression: { verified: true } });

// One running conversation per linked number (the assistant's memory)
const conversationSchema = new Schema(
  {
    userId: { type: ObjectId, ref: "User", required: true },
    connectionId: { type: ObjectId, ref: "AssistantConnection", required: true },
    whatsappNumber: { type: String, required: true },
    lastMessageAt: Date,
    conversationStatus: { type: String, enum: ["active", "closed"], default: "active" },
    // The write action whose confirmation the assistant asked for last: a bare
    // "yes" only ever confirms this one
    awaitingActionId: { type: ObjectId, ref: "PendingAssistantAction", default: null },
    // The "which one?" question asked last: a typed number ("2") answers it
    awaitingChoiceId: { type: ObjectId, ref: "AssistantChoice", default: null },
  },
  { timestamps: true }
);
conversationSchema.index({ connectionId: 1 }, { unique: true });

const messageSchema = new Schema(
  {
    userId: { type: ObjectId, ref: "User", required: true },
    conversationId: { type: ObjectId, ref: "AssistantConversation", required: true },
    // WhatsApp's message id: a re-delivered webhook can't be processed twice
    externalMessageId: { type: String },
    direction: { type: String, enum: ["incoming", "outgoing"], required: true },
    messageType: { type: String, enum: ["text", "image", "audio", "document", "interactive", "unsupported"], default: "text" },
    content: { type: String, default: "" }, // text, caption or reply
    transcription: String, // voice notes
    mediaMimeType: String,
    attachmentName: String, // PDF sent with a reply
    // What the assistant made of it (incoming only)
    intent: String,
    toolsUsed: [String],
    actionId: { type: ObjectId, ref: "PendingAssistantAction" },
    processingStatus: { type: String, enum: ["received", "processing", "done", "failed", "ignored"], default: "received" },
    error: String,
    ms: Number,
  },
  { timestamps: true }
);
messageSchema.index({ externalMessageId: 1 }, { unique: true, partialFilterExpression: { externalMessageId: { $type: "string" } } });
messageSchema.index({ conversationId: 1, createdAt: -1 });
messageSchema.index({ userId: 1, createdAt: -1 });

// A write the assistant prepared and is waiting for the owner to confirm
const actionSchema = new Schema(
  {
    userId: { type: ObjectId, ref: "User", required: true },
    conversationId: { type: ObjectId, ref: "AssistantConversation", required: true },
    actionType: { type: String, required: true },
    // Exactly what will run: resolved ids and values, never the model's text
    actionPayload: { type: Schema.Types.Mixed, required: true },
    summary: { type: String, required: true },
    confirmationStatus: {
      type: String,
      enum: ["pending", "executing", "executed", "cancelled", "expired", "superseded", "failed"],
      default: "pending",
    },
    expiresAt: { type: Date, required: true },
    idempotencyKey: { type: String, required: true },
    result: Schema.Types.Mixed,
    error: String,
    decidedAt: Date,
  },
  { timestamps: true }
);
actionSchema.index({ idempotencyKey: 1 }, { unique: true });
actionSchema.index({ conversationId: 1, confirmationStatus: 1 });
// Old actions are removed a week after they lapse (the audit log keeps the record)
actionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });

// "Which one?" — when a name matched several customers, products or
// suppliers, the owner picks from buttons or a list. The options (ids and
// labels) are built by the backend from this shop's records; a tap sends back
// pick:<choiceId>:<n>, and only this conversation can use it
const choiceSchema = new Schema(
  {
    userId: { type: ObjectId, ref: "User", required: true },
    conversationId: { type: ObjectId, ref: "AssistantConversation", required: true },
    kind: { type: String, enum: ["customer", "product", "supplier"], required: true },
    question: String,
    options: [{ _id: false, id: String, label: String }],
    pickedIndex: Number,
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);
choiceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 3600 });

// Every change the assistant made, and every link / unlink of a number
const auditSchema = new Schema(
  {
    userId: { type: ObjectId, ref: "User", required: true },
    action: { type: String, required: true },
    entityType: String,
    entityId: String,
    beforeData: Schema.Types.Mixed,
    afterData: Schema.Types.Mixed,
    status: { type: String, enum: ["success", "failed", "info"], default: "success" },
    detail: String,
  },
  { timestamps: { createdAt: "timestamp", updatedAt: false } }
);
auditSchema.index({ userId: 1, timestamp: -1 });
auditSchema.index({ userId: 1, entityType: 1, entityId: 1, timestamp: -1 });

const model = (name, schema) => mongoose.models[name] || mongoose.model(name, schema);

module.exports = {
  OPERATION_GROUPS,
  AssistantConnection: model("AssistantConnection", connectionSchema),
  AssistantConversation: model("AssistantConversation", conversationSchema),
  AssistantMessage: model("AssistantMessage", messageSchema),
  PendingAssistantAction: model("PendingAssistantAction", actionSchema),
  AssistantAuditLog: model("AssistantAuditLog", auditSchema),
  AssistantChoice: model("AssistantChoice", choiceSchema),
};
