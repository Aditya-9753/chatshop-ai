const crypto = require("crypto");
const { PendingAssistantAction, AssistantConversation, AssistantAuditLog } = require("./models");
const { EXECUTORS, byName } = require("./tools");

// Confirmations for write actions.
//
// A prepared write is saved with the exact resolved values (ids, from → to).
// It runs only when the owner confirms THAT action: by tapping its Confirm
// button (which carries its id), or by replying "yes" while it is the last
// thing the assistant asked about. Any new request replaces it. It expires
// after 10 minutes, and runs at most once: the status moves
// pending → executing in one atomic update, so a double tap or a re-delivered
// webhook finds nothing left to run.

const TTL_MS = 10 * 60 * 1000;

const YES = /^(yes|y|yeah|yep|ok|okay|confirm|confirmed|done|haan|ha|han|haa|haanji|haan ji|ji haan|ji|theek hai|thik hai|sahi hai|kar do|kardo|kar dijiye|bilkul|हाँ|हां|हा|ठीक है|जी|कर दो|✅|👍)[.! ]*$/i;
const NO = /^(no|n|nope|cancel|stop|nahi|nahin|na|mat karo|rehne do|rahne do|cancel karo|नहीं|ना|रहने दो|❌)[.! ]*$/i;

const answerOf = (text) => {
  const t = String(text || "").trim().toLowerCase();
  if (YES.test(t)) return "yes";
  if (NO.test(t)) return "no";
  return null;
};

async function create(ctx, prepared) {
  // A new request replaces anything still waiting in this conversation
  await PendingAssistantAction.updateMany(
    { conversationId: ctx.conversation._id, confirmationStatus: "pending" },
    { $set: { confirmationStatus: "superseded", decidedAt: new Date() } }
  );
  const action = await PendingAssistantAction.create({
    userId: ctx.userId,
    conversationId: ctx.conversation._id,
    actionType: prepared.actionType,
    actionPayload: prepared.payload,
    summary: prepared.summary,
    expiresAt: new Date(Date.now() + TTL_MS),
    idempotencyKey: crypto.randomUUID(),
  });
  await AssistantConversation.updateOne({ _id: ctx.conversation._id }, { $set: { awaitingActionId: action._id } });
  ctx.conversation.awaitingActionId = action._id;
  return action;
}

// Which action does this reply decide? Button ids name it exactly; a typed
// yes/no only applies to the action the assistant asked about last.
async function resolveDecision(ctx, { buttonId, text }) {
  if (buttonId) {
    const match = /^act:([a-f0-9]{24}):(yes|no)$/.exec(buttonId);
    if (!match) return null;
    return { actionId: match[1], answer: match[2] };
  }
  const answer = answerOf(text);
  if (!answer || !ctx.conversation.awaitingActionId) return null;
  return { actionId: String(ctx.conversation.awaitingActionId), answer };
}

const permissionProblem = (ctx, toolName) => {
  // Every write's action type is its tool's name
  const group = byName.get(toolName)?.group;
  if (group && ctx.connection.allowedOperations?.[group] === false) return `${group} actions are switched off in your WhatsApp Assistant settings.`;
  if (ctx.connection.allowWrites === false) return "Changes from WhatsApp are switched off in your Assistant settings (read-only mode).";
  return null;
};

/**
 * Apply the owner's yes/no. Returns { message, attachment? }.
 */
async function decide(ctx, { actionId, answer }) {
  const filter = { _id: actionId, userId: ctx.userId, conversationId: ctx.conversation._id };
  await AssistantConversation.updateOne({ _id: ctx.conversation._id, awaitingActionId: actionId }, { $set: { awaitingActionId: null } });
  ctx.conversation.awaitingActionId = null;

  if (answer === "no") {
    const cancelled = await PendingAssistantAction.findOneAndUpdate({ ...filter, confirmationStatus: "pending" }, { $set: { confirmationStatus: "cancelled", decidedAt: new Date() } });
    return { message: cancelled ? "❌ Cancelled. Kuch nahi badla." : "Is request par ab koi kaam baaki nahi hai.", actionId, status: "cancelled" };
  }

  // Claim it: only one confirmation can ever move it to "executing"
  const action = await PendingAssistantAction.findOneAndUpdate(
    { ...filter, confirmationStatus: "pending", expiresAt: { $gt: new Date() } },
    { $set: { confirmationStatus: "executing", decidedAt: new Date() } },
    { new: true }
  );
  if (!action) {
    const existing = await PendingAssistantAction.findOne(filter);
    const why = !existing
      ? "Ye request nahi mili."
      : existing.confirmationStatus === "executed"
        ? "Ye kaam pehle hi ho chuka hai."
        : existing.confirmationStatus === "pending" || existing.confirmationStatus === "expired"
          ? "Ye request expire ho gayi (10 minute). Please dobara bhejiye."
          : existing.confirmationStatus === "superseded"
            ? "Is request ki jagah nayi request aa gayi thi. Please dobara bhejiye."
            : "Is request par ab koi kaam baaki nahi hai.";
    if (existing?.confirmationStatus === "pending") await PendingAssistantAction.updateOne({ _id: existing._id, confirmationStatus: "pending" }, { $set: { confirmationStatus: "expired" } });
    return { message: why, actionId, status: existing?.confirmationStatus || "missing" };
  }

  // Settings may have changed since the summary
  const problem = permissionProblem(ctx, action.actionType);
  if (problem) {
    await PendingAssistantAction.updateOne({ _id: action._id }, { $set: { confirmationStatus: "cancelled", error: problem } });
    return { message: problem, actionId, status: "cancelled" };
  }

  try {
    const outcome = await EXECUTORS[action.actionType](ctx, action.actionPayload, action.idempotencyKey);
    await PendingAssistantAction.updateOne({ _id: action._id }, { $set: { confirmationStatus: "executed", result: { message: outcome.message, entityId: outcome.entityId } } });
    await AssistantAuditLog.create({
      userId: ctx.userId,
      action: action.actionType,
      entityType: outcome.entityType,
      entityId: outcome.entityId,
      beforeData: outcome.before,
      afterData: outcome.after,
      status: "success",
      detail: action.summary,
    });
    return { message: outcome.message, attachment: outcome.attachment, actionId, status: "executed", ranNow: true };
  } catch (error) {
    const message = error.message || "Something went wrong.";
    await PendingAssistantAction.updateOne({ _id: action._id }, { $set: { confirmationStatus: "failed", error: message } });
    await AssistantAuditLog.create({ userId: ctx.userId, action: action.actionType, status: "failed", detail: `${action.summary}\n\nError: ${message}` });
    return { message: `⚠️ Nahi ho paya: ${message}`, actionId, status: "failed" };
  }
}

module.exports = { create, resolveDecision, decide, answerOf, permissionProblem, TTL_MS };
