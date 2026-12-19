const User = require("../models/User.model");
const { AssistantConversation, AssistantMessage, AssistantConnection, PendingAssistantAction, AssistantChoice } = require("./models");
const link = require("./link.service");
const whatsapp = require("./whatsappClient");
const ai = require("./ai");
const agent = require("./agent");
const actions = require("./actions");

// Incoming WhatsApp messages to the Business Assistant number:
//
//   sender → verified link? → de-duplicate → message type (text / button /
//   photo / voice) → owner deciding a pending action? → otherwise the AI
//   agent → reply (text, confirm buttons, PDFs) → activity log
//
// The webhook answers Meta immediately; messages are processed here in the
// background, one at a time per sender so replies stay in order.

const RATE_LIMIT = 20; // messages per minute per linked number
const UNKNOWN_REPLY_EVERY_MS = 24 * 3600 * 1000;

// ---------- background queue ----------

const chains = new Map(); // sender → promise of their last message
const inFlight = new Set();

function enqueue(key, job) {
  const previous = chains.get(key) || Promise.resolve();
  const next = previous
    .then(job)
    .catch((error) => console.error("Business assistant: processing failed:", error.message))
    .finally(() => {
      inFlight.delete(next);
      if (chains.get(key) === next) chains.delete(key);
    });
  chains.set(key, next);
  inFlight.add(next);
  return next;
}

// Resolves when everything queued so far has been processed (tests, shutdown)
async function drain() {
  while (inFlight.size) await Promise.allSettled([...inFlight]);
}

// ---------- small in-memory guards (per server; see README) ----------

const recent = new Map(); // connectionId → timestamps
function overLimit(connectionId) {
  const now = Date.now();
  const list = (recent.get(connectionId) || []).filter((t) => now - t < 60000);
  list.push(now);
  recent.set(connectionId, list);
  return list.length > RATE_LIMIT;
}

const unknownReplied = new Map(); // number → last reply time
function shouldAnswerUnknown(number) {
  const last = unknownReplied.get(number) || 0;
  if (Date.now() - last < UNKNOWN_REPLY_EVERY_MS) return false;
  unknownReplied.set(number, Date.now());
  return true;
}

// ---------- webhook entry ----------

const isAssistantNumber = (phoneNumberId) => Boolean(phoneNumberId) && phoneNumberId === whatsapp.config().phoneNumberId;

/**
 * Take a WhatsApp webhook body (or one change "value" from it) and queue
 * every message addressed to the Assistant number. Returns how many were queued.
 */
function receive(body) {
  const values = body?.object === "whatsapp_business_account" ? (body.entry || []).flatMap((e) => (e.changes || []).map((c) => c.value || {})) : [body];
  let queued = 0;
  for (const value of values) {
    if (!isAssistantNumber(value?.metadata?.phone_number_id)) continue;
    for (const message of value.messages || []) {
      if (!message?.id || !message.from) continue;
      queued += 1;
      enqueue(message.from, () => handle(message));
    }
    // Delivery statuses for the assistant's own replies aren't tracked
  }
  return queued;
}

// ---------- one message ----------

// WhatsApp formatting: *bold*, not markdown's **bold** or # headings
const whatsappFormat = (text) =>
  String(text || "")
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/^#{1,6}\s+/gm, "")
    .trim();

async function reply(ctx, to, { text: raw, buttons, list, attachments = [] }) {
  const text = whatsappFormat(raw);
  if (list?.rows?.length) await whatsapp.sendList(to, text, list.button, list.rows);
  else if (buttons?.length) await whatsapp.sendButtons(to, text, buttons);
  else if (text) await whatsapp.sendText(to, text);
  for (const file of attachments) await whatsapp.sendDocument(to, file.buffer, file.fileName, file.caption);
  if (ctx) {
    await AssistantMessage.create({
      userId: ctx.userId,
      conversationId: ctx.conversation._id,
      direction: "outgoing",
      messageType: attachments.length && !text ? "document" : buttons?.length || list?.rows?.length ? "interactive" : "text",
      content: text || "",
      attachmentName: attachments.map((a) => a.fileName).join(", ") || undefined,
      processingStatus: "done",
    });
  }
}

// What the assistant is now waiting for. Anything other than a fresh
// confirmation question means a bare "yes" must no longer confirm an earlier
// action; anything other than a fresh "which one?" means a typed number no
// longer picks from an earlier list.
async function afterAnswer(conversation, answer) {
  const set = {};
  if (!answer.actionId && conversation.awaitingActionId) set.awaitingActionId = null;
  const choiceId = answer.choiceId || null;
  if (String(conversation.awaitingChoiceId || "") !== String(choiceId || "")) set.awaitingChoiceId = choiceId;
  if (Object.keys(set).length) {
    await AssistantConversation.updateOne({ _id: conversation._id }, { $set: set });
    Object.assign(conversation, set);
  }
}

// The owner's last real request (for the reply language after a tap)
async function lastRequest(conversationId, excludeId) {
  const row = await AssistantMessage.findOne({ conversationId, direction: "incoming", messageType: { $in: ["text", "audio"] }, _id: { $ne: excludeId } })
    .sort({ createdAt: -1 })
    .select("content transcription")
    .lean();
  return row?.transcription || row?.content || "";
}

/**
 * Is this message a pick from a "which one?" question? A tapped option
 * (pick:<choiceId>:<n>|none) or, right after the question, a typed number.
 * Each question can be answered once. Returns null, { problem } or
 * { choice, index (null = none of these) }.
 */
async function resolvePick(ctx, { buttonId, text }) {
  let choiceId;
  let index;
  const tapped = /^pick:([a-f0-9]{24}):(\d|none)$/.exec(buttonId || "");
  if (tapped) {
    choiceId = tapped[1];
    index = tapped[2] === "none" ? null : Number(tapped[2]);
  } else {
    const typed = /^\s*(\d)\s*[.)]?\s*$/.exec(text || "");
    if (buttonId || !typed || !ctx.conversation.awaitingChoiceId) return null;
    choiceId = String(ctx.conversation.awaitingChoiceId);
    index = Number(typed[1]) - 1;
  }
  const choice = await AssistantChoice.findOneAndUpdate(
    { _id: choiceId, userId: ctx.userId, conversationId: ctx.conversation._id, pickedIndex: null, expiresAt: { $gt: new Date() } },
    { $set: { pickedIndex: index === null ? -1 : index } },
    { new: true }
  );
  if (!choice) return { problem: "Ye sawaal ab purana ho gaya. Please apni request dobara bhejiye." };
  if (index !== null && !choice.options[index]) {
    await AssistantChoice.updateOne({ _id: choice._id }, { $set: { pickedIndex: null } });
    return { problem: `Please 1 se ${choice.options.length} ke beech ka number chuniye.`, retry: true };
  }
  return { choice, index };
}

const KIND = { text: "text", interactive: "interactive", button: "interactive", image: "image", audio: "audio", document: "document" };

async function handle(message) {
  const started = Date.now();
  const from = String(message.from).replace(/\D/g, "");

  const connection = await link.connectionForSender(from);
  if (!connection) {
    // Not proof of anything: just tell the person how to link, once a day
    if (shouldAnswerUnknown(from)) {
      await whatsapp
        .sendText(from, "Namaste! Ye number abhi kisi Converzi account se linked nahi hai. Converzi dashboard → Settings → WhatsApp assistant mein apna number link kijiye.")
        .catch(() => {});
    }
    return;
  }
  if (!connection.assistantEnabled) {
    if (shouldAnswerUnknown(`off:${from}`)) {
      await whatsapp.sendText(from, "Aapka WhatsApp Assistant abhi band hai. Dashboard → Settings → WhatsApp assistant mein ise on kijiye.").catch(() => {});
    }
    return;
  }

  const conversation = await AssistantConversation.findOneAndUpdate(
    { connectionId: connection._id },
    { $set: { userId: connection.userId, whatsappNumber: connection.whatsappNumber, conversationStatus: "active", lastMessageAt: new Date() } },
    { upsert: true, new: true }
  );

  // Save first: the unique message id makes a re-delivered webhook a no-op
  let incoming;
  try {
    incoming = await AssistantMessage.create({
      userId: connection.userId,
      conversationId: conversation._id,
      externalMessageId: message.id,
      direction: "incoming",
      messageType: KIND[message.type] || "unsupported",
      content: message.text?.body || message.image?.caption || message.document?.caption || message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || message.button?.text || "",
      mediaMimeType: message.image?.mime_type || message.audio?.mime_type || message.document?.mime_type,
      processingStatus: "processing",
    });
  } catch (error) {
    if (error.code === 11000) return; // already handled
    throw error;
  }

  const finish = (fields) => AssistantMessage.updateOne({ _id: incoming._id }, { $set: { ms: Date.now() - started, ...fields } });
  const user = await User.findById(connection.userId).select("name businessInfo subscription role").lean();
  const ctx = {
    userId: connection.userId,
    connection,
    conversation,
    shopName: user?.businessInfo?.businessName || user?.name || "your shop",
    attachments: [],
  };
  await AssistantConnection.updateOne({ _id: connection._id }, { $set: { lastMessageAt: new Date() } });

  try {
    if (!user || user.role === "admin") throw Object.assign(new Error("Account not found."), { userFacing: "Ye account ab available nahi hai." });
    if (user.subscription?.status !== "active") {
      await reply(ctx, from, { text: "Aapka Converzi plan active nahi hai, isliye WhatsApp Assistant ruka hua hai. Dashboard → Settings → Plan & billing se plan renew kijiye." });
      return finish({ processingStatus: "done", intent: "plan_inactive" });
    }
    if (overLimit(String(connection._id))) {
      return finish({ processingStatus: "ignored", error: "Rate limited" });
    }
    whatsapp.markRead(message.id);

    // ----- what did the owner send? -----
    let text = "";
    let buttonId = null;
    let image = null;
    let transcription = null;

    if (message.type === "text") text = message.text?.body || "";
    else if (message.type === "interactive") {
      buttonId = message.interactive?.button_reply?.id || message.interactive?.list_reply?.id || null;
      text = message.interactive?.button_reply?.title || message.interactive?.list_reply?.title || "";
    } else if (message.type === "button") text = message.button?.text || "";
    else if (message.type === "image") {
      const media = await whatsapp.downloadMedia(message.image.id, "image");
      image = { mimeType: media.mimeType, data: media.buffer.toString("base64") };
      // Kept for scan_purchase_bill (a supplier bill photo)
      ctx.media = { buffer: media.buffer, mimeType: media.mimeType };
      text = message.image.caption || "";
    } else if (message.type === "document") {
      // A supplier bill sent as a PDF (or a photo sent as a file)
      const media = await whatsapp.downloadMedia(message.document.id, "document");
      const name = String(message.document.filename || "file").slice(0, 120);
      ctx.media = { buffer: media.buffer, mimeType: media.mimeType, name };
      if (media.mimeType.startsWith("image/")) image = { mimeType: media.mimeType, data: media.buffer.toString("base64") };
      text = message.document.caption || `[The owner sent a file "${name}" (${media.mimeType === "application/pdf" ? "PDF" : "photo"}) without a message. If it is a supplier or purchase bill, read it with scan_purchase_bill; otherwise ask what to do with it.]`;
    } else if (message.type === "audio") {
      const media = await whatsapp.downloadMedia(message.audio.id, "audio");
      transcription = await ai.transcribe(media.buffer, media.mimeType);
      if (!transcription) {
        await reply(ctx, from, { text: "Voice note mein kuch sunai nahi diya. Please dobara bhejiye ya likh kar bata dijiye." });
        return finish({ processingStatus: "done", intent: "empty_voice" });
      }
      text = transcription;
      await AssistantMessage.updateOne({ _id: incoming._id }, { $set: { transcription } });
    } else {
      await reply(ctx, from, { text: "Abhi main text, photo, PDF aur voice note samajh sakta hoon. Please inme se kisi tarah bhejiye." });
      return finish({ processingStatus: "done", intent: "unsupported_type" });
    }
    text = String(text).slice(0, 2000);

    // ----- deciding a pending action? -----
    const decision = await actions.resolveDecision(ctx, { buttonId, text });
    if (decision) {
      const outcome = await actions.decide(ctx, decision);
      await reply(ctx, from, { text: outcome.message, attachments: outcome.attachment ? [outcome.attachment] : [] });
      // A multi-step request (customer → bill) carries on by itself
      if (outcome.ranNow) {
        try {
          const lastAsk = await AssistantMessage.findOne({ conversationId: conversation._id, direction: "incoming", messageType: { $in: ["text", "audio"] }, _id: { $ne: incoming._id } })
            .sort({ createdAt: -1 })
            .select("content transcription")
            .lean();
          ctx.attachments = [];
          const next = await agent.continueAfter(ctx, { outcomeMessage: outcome.message, messageId: incoming._id, languageText: lastAsk?.transcription || lastAsk?.content || "" });
          if (next) {
            await afterAnswer(conversation, next);
            await reply(ctx, from, { text: next.reply, buttons: next.buttons, list: next.list, attachments: ctx.attachments });
          }
        } catch (error) {
          console.error("Business assistant: follow-up step failed:", error.message);
        }
      }
      return finish({ processingStatus: "done", intent: `confirm:${outcome.status}`, actionId: outcome.actionId });
    }
    // ----- answering a "which one?" question? -----
    const pick = await resolvePick(ctx, { buttonId, text });
    if (pick) {
      if (!pick.retry) {
        await AssistantConversation.updateOne({ _id: conversation._id }, { $set: { awaitingChoiceId: null } });
        conversation.awaitingChoiceId = null;
      }
      if (pick.problem) {
        await reply(ctx, from, { text: pick.problem });
        return finish({ processingStatus: "done", intent: "stale_pick" });
      }
      const lastAsk = await lastRequest(conversation._id, incoming._id);
      const next = await agent.continueWithPick(ctx, { choice: pick.choice, index: pick.index, messageId: incoming._id, languageText: lastAsk });
      await afterAnswer(conversation, next);
      await reply(ctx, from, { text: next.reply, buttons: next.buttons, list: next.list, attachments: ctx.attachments });
      return finish({ processingStatus: "done", intent: `pick:${next.intent}`, toolsUsed: next.toolsUsed, actionId: next.actionId });
    }

    // ✏️ Edit on a confirmation: the dashboard page for it (the request stays open)
    const edit = /^edit:([a-f0-9]{24})$/.exec(buttonId || "");
    if (edit) {
      const action = await PendingAssistantAction.findOne({ _id: edit[1], userId: ctx.userId, conversationId: conversation._id }).lean();
      const url = action?.actionPayload?.editUrl;
      await reply(ctx, from, { text: url ? `Yahan bill check karke badal sakte hain, phir wahin confirm kijiye:\n${url}\n\nYa yahin batayiye kya badalna hai.` : "Ye request ab nahi mili. Please dobara bhejiye." });
      return finish({ processingStatus: "done", intent: "edit_link", actionId: action?._id });
    }
    if (buttonId) {
      await reply(ctx, from, { text: "Ye button ab kaam nahi karta. Please apni request dobara bhejiye." });
      return finish({ processingStatus: "done", intent: "stale_button" });
    }

    // ----- the AI agent -----
    const answer = await agent.respond(ctx, { text, image, messageId: incoming._id });
    await afterAnswer(conversation, answer);
    await reply(ctx, from, { text: answer.reply, buttons: answer.buttons, list: answer.list, attachments: ctx.attachments });
    return finish({ processingStatus: "done", intent: answer.intent, toolsUsed: answer.toolsUsed, actionId: answer.actionId });
  } catch (error) {
    const known = {
      AI_NOT_CONFIGURED: "AI assistant abhi server par set up nahi hai. Thodi der baad try kijiye.",
      TRANSCRIPTION_NOT_CONFIGURED: "Voice notes abhi support nahi hain. Please likh kar bhejiye.",
      UNSUPPORTED_MEDIA: "Ye file type support nahi hai. Photo (JPG/PNG), PDF ya voice note bhejiye.",
      MEDIA_TOO_LARGE: "File bahut badi hai. Chhoti photo ya voice note bhejiye.",
    }[error.code];
    console.error("Business assistant: request failed:", error.code || "", error.message);
    await reply(ctx, from, { text: error.userFacing || known || "Sorry, abhi ye request process nahi ho payi. Thodi der baad dobara try kijiye." }).catch(() => {});
    return finish({ processingStatus: "failed", error: `${error.code ? `${error.code}: ` : ""}${error.message}`.slice(0, 500) });
  }
}

module.exports = { receive, drain, isAssistantNumber, handle };
