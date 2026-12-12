const express = require("express");
const rateLimit = require("express-rate-limit");
const { protect, ownerOnly } = require("../middleware/auth.middleware");
const { verifyMetaSignature } = require("../middleware/webhookSignature.middleware");
const link = require("./link.service");
const processor = require("./processor");
const ai = require("./ai");
const { AssistantMessage, AssistantAuditLog, PendingAssistantAction, AssistantConversation } = require("./models");

// ---------- Webhook: /api/assistant-whatsapp ----------
// Meta → Converzi's own Assistant number. Answers at once; the work happens
// in the background queue (processor.js).

const webhook = express.Router();

webhook.get("/webhook", (req, res) => {
  const token = process.env.BUSINESS_ASSISTANT_VERIFY_TOKEN;
  if (token && req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === token) {
    return res.status(200).send(req.query["hub.challenge"]);
  }
  return res.sendStatus(403);
});

webhook.post("/webhook", verifyMetaSignature, (req, res) => {
  res.sendStatus(200);
  try {
    processor.receive(req.body);
  } catch (error) {
    console.error("Business assistant webhook error:", error.message);
  }
});

// ---------- Dashboard: /api/business-assistant ----------

const api = express.Router();

const handle = (fn) => async (req, res) => {
  try {
    res.json({ success: true, data: await fn(req) });
  } catch (error) {
    if (error instanceof link.LinkError) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    console.error("Business assistant API error:", error.message);
    res.status(500).json({ success: false, code: "SERVER_ERROR", message: "Something went wrong. Please try again." });
  }
};

// Only the shop owner links their number (not staff, not a Super Admin
// viewing the shop)
const shopOwner = (req, res, next) => {
  if (req.user.role !== "user") return res.status(403).json({ success: false, message: "Only the shop owner can set up the WhatsApp Assistant." });
  next();
};

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  keyGenerator: (req) => String(req.user?._id || req.ip),
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: "TOO_MANY_REQUESTS", message: "Too many attempts. Please wait 15 minutes." },
});

api.use(protect, shopOwner);

api.get("/", handle(async (req) => ({ ...(await link.status(req.user._id)), ai: ai.status() })));
api.post("/link/request-otp", ownerOnly, otpLimiter, handle((req) => link.requestOtp(req.user._id, req.body?.phone)));
api.post("/link/verify", ownerOnly, otpLimiter, handle((req) => link.verifyOtp(req.user._id, req.body?.code)));
api.post("/unlink", ownerOnly, handle((req) => link.unlink(req.user._id)));
api.put("/settings", ownerOnly, handle((req) => link.updateSettings(req.user._id, req.body)));

// Assistant Activity: each WhatsApp request with what the assistant did
api.get(
  "/activity",
  handle(async (req) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
    const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : null;
    const filter = { userId: req.user._id, direction: "incoming", ...(before && { createdAt: { $lt: before } }) };
    const incoming = await AssistantMessage.find(filter).sort({ createdAt: -1 }).limit(limit).populate("actionId", "actionType summary confirmationStatus error").lean();
    if (!incoming.length) return { items: [], nextBefore: null };

    // Pair each request with the assistant's first reply after it
    const outgoing = await AssistantMessage.find({
      userId: req.user._id,
      direction: "outgoing",
      createdAt: { $gte: incoming[incoming.length - 1].createdAt },
    })
      .sort({ createdAt: 1 })
      .select("content attachmentName createdAt conversationId")
      .lean();
    const items = incoming.map((m) => {
      const replyMsg = outgoing.find((o) => String(o.conversationId) === String(m.conversationId) && o.createdAt >= m.createdAt);
      return {
        id: m._id,
        at: m.createdAt,
        type: m.messageType,
        content: m.content,
        transcription: m.transcription || null,
        intent: m.intent || null,
        toolsUsed: m.toolsUsed || [],
        status: m.processingStatus,
        error: m.error || null,
        ms: m.ms || null,
        action: m.actionId
          ? { type: m.actionId.actionType, summary: m.actionId.summary, status: m.actionId.confirmationStatus, error: m.actionId.error || null }
          : null,
        reply: replyMsg ? { text: replyMsg.content, attachment: replyMsg.attachmentName || null } : null,
      };
    });
    return { items, nextBefore: items.length === limit ? items[items.length - 1].at : null };
  })
);

// Changes made through the assistant, and number link history
api.get(
  "/audit",
  handle(async (req) => {
    const rows = await AssistantAuditLog.find({ userId: req.user._id }).sort({ timestamp: -1 }).limit(100).lean();
    return rows.map((r) => ({ id: r._id, at: r.timestamp, action: r.action, entityType: r.entityType, status: r.status, detail: r.detail, before: r.beforeData, after: r.afterData }));
  })
);

// Actions still waiting for the owner's confirmation
api.get(
  "/pending",
  handle(async (req) => {
    const conversation = await AssistantConversation.findOne({ userId: req.user._id }).select("_id").lean();
    if (!conversation) return [];
    return PendingAssistantAction.find({ conversationId: conversation._id, userId: req.user._id, confirmationStatus: "pending", expiresAt: { $gt: new Date() } })
      .select("actionType summary expiresAt")
      .lean();
  })
);

module.exports = { webhook, api };
