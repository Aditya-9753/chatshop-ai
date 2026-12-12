const crypto = require("crypto");
const { AssistantConnection, AssistantConversation, AssistantAuditLog, OPERATION_GROUPS } = require("./models");
const whatsapp = require("./whatsappClient");

// Linking a shop owner's WhatsApp number to their Converzi account.
//
// The owner, signed in to the dashboard, enters their number; Converzi sends
// a 6-digit code to it from the Assistant number; the owner types the code
// back into the dashboard. Only someone who holds both the Converzi login and
// the phone can link it. Incoming assistant messages are then accepted only
// from that verified number, and only act on that owner's shop.

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;

class LinkError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/**
 * Normalise to digits with country code. A 10-digit Indian mobile gets 91;
 * anything else must already include its country code.
 */
function normalizeNumber(input) {
  let digits = String(input || "").replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (/^0?[6-9]\d{9}$/.test(digits)) digits = `91${digits.replace(/^0/, "")}`;
  digits = digits.replace(/\D/g, "");
  if (!/^[1-9]\d{9,14}$/.test(digits)) throw new LinkError("INVALID_NUMBER", "Enter a valid WhatsApp number with country code, e.g. +91 98765 43210.");
  return digits;
}

// Keyed hash: a leaked database doesn't reveal codes (and 6 digits are too few
// for a plain hash to hide anything)
const otpKey = () => crypto.createHash("sha256").update(`assistant-otp:${process.env.TOKEN_ENCRYPTION_KEY || process.env.JWT_SECRET}`).digest();
const hashOtp = (connectionId, number, code) =>
  crypto.createHmac("sha256", otpKey()).update(`${connectionId}:${number}:${code}`).digest("hex");

const log = (userId, action, status, detail, extra = {}) =>
  AssistantAuditLog.create({ userId, action, entityType: "connection", status, detail, ...extra }).catch(() => {});

const mask = (number) => (number ? `+${number.slice(0, -4).replace(/\d(?=\d{2})/g, "•")}${number.slice(-4)}` : null);

function present(connection) {
  const c = connection || {};
  return {
    configured: whatsapp.configured(),
    assistantNumber: whatsapp.config().displayNumber || null,
    linked: Boolean(c.verified),
    whatsappNumber: c.whatsappNumber ? `+${c.whatsappNumber}` : null,
    maskedNumber: mask(c.whatsappNumber),
    verifiedAt: c.verifiedAt || null,
    pendingVerification: Boolean(!c.verified && c.otp?.expiresAt && c.otp.expiresAt > new Date()),
    otpExpiresAt: !c.verified ? c.otp?.expiresAt || null : null,
    resendAvailableAt: c.otp?.sentAt ? new Date(new Date(c.otp.sentAt).getTime() + RESEND_COOLDOWN_MS) : null,
    assistantEnabled: c.assistantEnabled !== false,
    preferredLanguage: c.preferredLanguage || "auto",
    allowedOperations: Object.fromEntries(OPERATION_GROUPS.map((g) => [g, c.allowedOperations?.[g] !== false])),
    allowWrites: c.allowWrites !== false,
    notifications: { dailySummary: Boolean(c.notifications?.dailySummary), lowStockAlerts: Boolean(c.notifications?.lowStockAlerts) },
    lastMessageAt: c.lastMessageAt || null,
  };
}

async function status(userId) {
  return present(await AssistantConnection.findOne({ userId }));
}

async function requestOtp(userId, rawNumber) {
  if (!whatsapp.configured()) throw new LinkError("NOT_CONFIGURED", "The WhatsApp Assistant isn't set up on this server yet.", 503);
  const number = normalizeNumber(rawNumber);

  const takenElsewhere = await AssistantConnection.exists({ whatsappNumber: number, verified: true, userId: { $ne: userId } });
  if (takenElsewhere) {
    await log(userId, "link.rejected", "failed", `Number ${mask(number)} is linked to another account`);
    throw new LinkError("NUMBER_TAKEN", "This number is already linked to another Converzi account. Unlink it there first.", 409);
  }

  let connection = await AssistantConnection.findOne({ userId });
  const now = Date.now();
  if (connection?.verified && connection.whatsappNumber === number) {
    throw new LinkError("ALREADY_LINKED", "This number is already linked to your account.");
  }
  if (connection?.otp?.sentAt && now - connection.otp.sentAt.getTime() < RESEND_COOLDOWN_MS) {
    const wait = Math.ceil((RESEND_COOLDOWN_MS - (now - connection.otp.sentAt.getTime())) / 1000);
    throw new LinkError("RESEND_COOLDOWN", `Please wait ${wait} seconds before asking for another code.`, 429);
  }
  const windowFresh = connection?.otp?.windowStart && now - connection.otp.windowStart.getTime() < 60 * 60 * 1000;
  if (windowFresh && connection.otp.windowCount >= MAX_SENDS_PER_HOUR) {
    throw new LinkError("TOO_MANY_CODES", "Too many codes requested. Please try again in an hour.", 429);
  }

  // Changing to a new number unlinks the old one until the new one is verified
  if (!connection) connection = new AssistantConnection({ userId, whatsappNumber: number });
  const previousNumber = connection.verified ? connection.whatsappNumber : null;
  connection.whatsappNumber = number;
  connection.verified = false;
  connection.verifiedAt = undefined;

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  connection.otp = {
    hash: hashOtp(connection._id, number, code),
    expiresAt: new Date(now + OTP_TTL_MS),
    attempts: 0,
    sentAt: new Date(now),
    windowStart: windowFresh ? connection.otp.windowStart : new Date(now),
    windowCount: (windowFresh ? connection.otp.windowCount : 0) + 1,
  };
  await connection.save();

  try {
    await whatsapp.sendOtp(number, code);
  } catch (error) {
    // Let the shop try again straight away
    await AssistantConnection.updateOne({ _id: connection._id }, { $unset: { "otp.hash": 1, "otp.expiresAt": 1, "otp.sentAt": 1 } });
    await log(userId, "link.otp_failed", "failed", error.message);
    const notOnWhatsApp = ["131026", "131030"].includes(String(error.code));
    throw new LinkError(
      "OTP_SEND_FAILED",
      notOnWhatsApp ? "We couldn't reach this number on WhatsApp. Check the number and try again." : `The code couldn't be sent: ${error.message}`,
      502
    );
  }

  await log(userId, "link.otp_sent", "info", `Code sent to ${mask(number)}${previousNumber ? ` (replacing ${mask(previousNumber)})` : ""}`);
  return present(connection);
}

async function verifyOtp(userId, code) {
  if (!/^\d{6}$/.test(String(code || ""))) throw new LinkError("INVALID_CODE", "Enter the 6-digit code.");
  const connection = await AssistantConnection.findOne({ userId }).select("+otp.hash");
  if (!connection?.otp?.hash || !connection.otp.expiresAt) throw new LinkError("NO_CODE", "Ask for a new code first.");
  if (connection.otp.expiresAt < new Date()) throw new LinkError("CODE_EXPIRED", "This code has expired. Ask for a new one.");
  if (connection.otp.attempts >= MAX_ATTEMPTS) throw new LinkError("TOO_MANY_ATTEMPTS", "Too many wrong codes. Ask for a new one.", 429);

  const expected = Buffer.from(connection.otp.hash, "hex");
  const given = Buffer.from(hashOtp(connection._id, connection.whatsappNumber, String(code)), "hex");
  if (!crypto.timingSafeEqual(expected, given)) {
    // Count the attempt atomically so parallel guesses can't exceed the limit
    await AssistantConnection.updateOne({ _id: connection._id }, { $inc: { "otp.attempts": 1 } });
    await log(userId, "link.verify_failed", "failed", `Wrong code for ${mask(connection.whatsappNumber)}`);
    const left = MAX_ATTEMPTS - connection.otp.attempts - 1;
    throw new LinkError("WRONG_CODE", left > 0 ? `That code isn't right. ${left} attempt${left === 1 ? "" : "s"} left.` : "Too many wrong codes. Ask for a new one.");
  }

  connection.verified = true;
  connection.verifiedAt = new Date();
  connection.otp = { windowStart: connection.otp.windowStart, windowCount: connection.otp.windowCount };
  try {
    await connection.save();
  } catch (error) {
    // Someone else verified this number in the meantime
    if (error.code === 11000) throw new LinkError("NUMBER_TAKEN", "This number was just linked to another Converzi account.", 409);
    throw error;
  }
  await AssistantConversation.updateOne(
    { connectionId: connection._id },
    { $set: { userId, whatsappNumber: connection.whatsappNumber, conversationStatus: "active", awaitingActionId: null } },
    { upsert: true }
  );
  await log(userId, "link.verified", "success", `Linked ${mask(connection.whatsappNumber)}`);

  // Say hello on WhatsApp; the owner can reply right away (best effort: the
  // 24-hour window may not be open yet, which is fine)
  whatsapp
    .sendText(connection.whatsappNumber, "✅ Your number is linked to Converzi. Ask me anything about your shop, e.g. \"Aaj kitni sale hui?\" or \"Low stock products batao\".")
    .catch(() => {});
  return present(connection);
}

async function unlink(userId) {
  const connection = await AssistantConnection.findOne({ userId });
  if (!connection) return present(null);
  const number = connection.whatsappNumber;
  await AssistantConversation.updateOne({ connectionId: connection._id }, { $set: { conversationStatus: "closed", awaitingActionId: null } });
  await AssistantConnection.deleteOne({ _id: connection._id });
  await log(userId, "link.removed", "info", `Unlinked ${mask(number)}`);
  return present(null);
}

const SETTINGS_LANGUAGES = ["auto", "english", "hindi", "hinglish"];

async function updateSettings(userId, body = {}) {
  const connection = await AssistantConnection.findOne({ userId });
  if (!connection?.verified) throw new LinkError("NOT_LINKED", "Link your WhatsApp number first.");
  if (body.assistantEnabled !== undefined) connection.assistantEnabled = Boolean(body.assistantEnabled);
  if (body.preferredLanguage !== undefined) {
    if (!SETTINGS_LANGUAGES.includes(body.preferredLanguage)) throw new LinkError("INVALID_INPUT", "Unknown language.");
    connection.preferredLanguage = body.preferredLanguage;
  }
  if (body.allowWrites !== undefined) connection.allowWrites = Boolean(body.allowWrites);
  for (const group of OPERATION_GROUPS) {
    if (body.allowedOperations?.[group] !== undefined) connection.allowedOperations[group] = Boolean(body.allowedOperations[group]);
  }
  for (const key of ["dailySummary", "lowStockAlerts"]) {
    if (body.notifications?.[key] !== undefined) connection.notifications[key] = Boolean(body.notifications[key]);
  }
  await connection.save();
  await log(userId, "settings.updated", "info", "Assistant settings changed in the dashboard");
  return present(connection);
}

// The verified, enabled link for an incoming WhatsApp sender, or null
async function connectionForSender(fromNumber) {
  const number = String(fromNumber || "").replace(/\D/g, "");
  if (!number) return null;
  return AssistantConnection.findOne({ whatsappNumber: number, verified: true });
}

module.exports = { LinkError, normalizeNumber, status, requestOtp, verifyOtp, unlink, updateSettings, connectionForSender, present, mask, OTP_TTL_MS, MAX_ATTEMPTS };
