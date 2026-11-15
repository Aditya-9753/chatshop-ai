const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const User = require("../models/User.model");

// The OAuth `state` parameter for the Facebook and Instagram login popups.
//
// It is a short-lived JWT naming the shop and platform, plus a random nonce
// that is also saved on the shop's record. The callback accepts a state only
// if the signature checks out, it hasn't expired, and the nonce matches the
// one saved; the nonce is then cleared, so each login result is used once
// (CSRF and replay protection). `purpose` keeps it from ever being accepted
// as a login token by the auth middleware.

const TTL_SECONDS = 10 * 60;

const invalid = (message) => Object.assign(new Error(message), { code: "INVALID_STATE" });
const PURPOSE = "meta_oauth";

async function createState(userId, platform) {
  const nonce = crypto.randomBytes(16).toString("hex");
  await User.updateOne(
    { _id: userId },
    { $set: { metaOAuth: { nonce, platform, expiresAt: new Date(Date.now() + TTL_SECONDS * 1000) } } }
  );
  return jwt.sign({ uid: String(userId), platform, nonce, purpose: PURPOSE }, process.env.JWT_SECRET, {
    expiresIn: TTL_SECONDS,
  });
}

// Resolves to the user's id, or throws when the state is invalid
async function consumeState(state, platform) {
  let payload;
  try {
    payload = jwt.verify(String(state || ""), process.env.JWT_SECRET);
  } catch {
    throw invalid("This sign-in link has expired. Please try connecting again.");
  }
  if (payload.purpose !== PURPOSE || payload.platform !== platform) {
    throw invalid("Invalid sign-in request. Please try connecting again.");
  }

  // Atomically match and clear the nonce: a second use finds nothing
  const user = await User.findOneAndUpdate(
    {
      _id: payload.uid,
      "metaOAuth.nonce": payload.nonce,
      "metaOAuth.platform": platform,
      "metaOAuth.expiresAt": { $gt: new Date() },
    },
    { $unset: { metaOAuth: 1 } }
  ).select("_id");
  if (!user) throw invalid("This sign-in was already used or has expired. Please try connecting again.");
  return user._id;
}

module.exports = { createState, consumeState };
