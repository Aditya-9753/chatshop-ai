const User = require("../models/User.model");

// Connection health for each channel, shown on its Settings card.
// Every write here is best effort: a failure to record health must never
// break sending or receiving a message.

const CONFIG_KEY = { whatsapp: "whatsappConfig", instagram: "instagramConfig", facebook: "facebookConfig" };

// Meta error codes that mean the stored token no longer works and the
// shop has to sign in again (190: invalid/expired token; 102: session;
// 10/200-299: a permission was removed)
const REAUTH_CODES = new Set(["190", "102", "10"]);
const needsReauth = (code) => {
  const c = String(code || "");
  return REAUTH_CODES.has(c) || (Number(c) >= 200 && Number(c) <= 299);
};

// Throttle "last synced" writes: one per channel per minute is plenty
const lastWrite = new Map();

async function recordSuccess(userId, platform) {
  const key = CONFIG_KEY[platform];
  if (!key || !userId) return;
  const cacheKey = `${userId}:${platform}`;
  if (Date.now() - (lastWrite.get(cacheKey) || 0) < 60 * 1000) return;
  lastWrite.set(cacheKey, Date.now());
  try {
    await User.updateOne(
      { _id: userId, [`${key}.isConnected`]: true },
      { $set: { [`${key}.lastSyncAt`]: new Date(), [`${key}.status`]: "connected" }, $unset: { [`${key}.lastError`]: 1 } }
    );
  } catch (error) {
    console.warn("Could not record channel health:", error.message);
  }
}

// A call to Meta failed. Token problems flag the channel for reconnection;
// anything else is remembered as the last error without changing status.
async function recordError(userId, platform, error) {
  const key = CONFIG_KEY[platform];
  if (!key || !userId) return;
  const reauth = needsReauth(error?.code);
  const set = {
    [`${key}.lastError`]: {
      code: String(error?.code || "ERROR"),
      message: reauth
        ? "Meta no longer accepts this connection (the token expired or a permission was removed). Reconnect to keep messaging."
        : error?.message || "Request to Meta failed",
      at: new Date(),
    },
  };
  if (reauth) set[`${key}.status`] = "action_required";
  lastWrite.delete(`${userId}:${platform}`);
  try {
    await User.updateOne({ _id: userId }, { $set: set });
  } catch (err) {
    console.warn("Could not record channel error:", err.message);
  }
}

module.exports = { CONFIG_KEY, needsReauth, recordSuccess, recordError };
