const Message = require("../models/Message.model");

// Meta only lets a business send free-form messages for a while after the
// customer last wrote:
//   WhatsApp   24 hours ("customer service window"). Outside it, only an
//              approved template can be sent.
//   Messenger  24 hours ("standard messaging window"). Up to 7 days with the
//   Instagram  HUMAN_AGENT tag, which needs the Human Agent feature approved
//              in App Review: set META_HUMAN_AGENT_TAG=true once it is.
// Checking here gives the shop a clear reason before Meta rejects the send.

const HOUR = 60 * 60 * 1000;
const STANDARD_WINDOW = 24 * HOUR;
const HUMAN_AGENT_WINDOW = 7 * 24 * HOUR;

const humanAgentEnabled = (platform) => platform !== "whatsapp" && process.env.META_HUMAN_AGENT_TAG === "true";

// Pure: the window for a given last incoming time
function windowAt(platform, lastIncomingAt, now = Date.now()) {
  const last = lastIncomingAt ? new Date(lastIncomingAt).getTime() : null;
  const standardEnd = last ? last + STANDARD_WINDOW : null;
  if (standardEnd && now < standardEnd) {
    return { open: true, closesAt: new Date(standardEnd), lastIncomingAt, tag: null };
  }
  if (last && humanAgentEnabled(platform) && now < last + HUMAN_AGENT_WINDOW) {
    // Still reachable by a person on the team, tagged as such
    return { open: true, closesAt: new Date(last + HUMAN_AGENT_WINDOW), lastIncomingAt, tag: "HUMAN_AGENT" };
  }
  return {
    open: false,
    closesAt: standardEnd ? new Date(standardEnd) : null,
    lastIncomingAt: lastIncomingAt || null,
    tag: null,
    // On WhatsApp an approved template can still start the conversation
    templatesOnly: platform === "whatsapp",
  };
}

// The window for one customer on one channel (uses the userId+customerId+
// createdAt index on messages)
async function windowFor(userId, customerId, platform) {
  const last = await Message.findOne({ userId, customerId, platform, direction: "incoming" })
    .sort({ createdAt: -1 })
    .select("createdAt")
    .lean();
  return windowAt(platform, last?.createdAt);
}

function closedReason(platform) {
  if (platform === "whatsapp") {
    return "More than 24 hours have passed since this customer last wrote, so WhatsApp only allows an approved template message. Send a template to restart the chat.";
  }
  const name = platform === "instagram" ? "Instagram" : "Messenger";
  return `${name} only allows replies within 24 hours of the customer's last message. You can reply again once they write to you.`;
}

module.exports = { windowAt, windowFor, closedReason, STANDARD_WINDOW, HUMAN_AGENT_WINDOW };
