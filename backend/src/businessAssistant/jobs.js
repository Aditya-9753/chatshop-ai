const cron = require("node-cron");
const { AssistantConnection, AssistantMessage, AssistantConversation } = require("./models");
const { byName } = require("./tools");
const whatsapp = require("./whatsappClient");
const { fmt } = require("./billing");

// Optional WhatsApp notifications from the Assistant (Settings → WhatsApp
// Assistant → Notifications).
//
// WhatsApp only allows free-form messages within 24 hours of the owner's
// last message to the Assistant; outside that window a pre-approved template
// is required. These jobs therefore only send to owners who messaged in the
// last 24 hours and skip the rest (see README: notification templates).

const WINDOW = 24 * 3600 * 1000;

async function eligible(flag, now = new Date()) {
  return AssistantConnection.find({
    verified: true,
    assistantEnabled: true,
    [`notifications.${flag}`]: true,
    lastMessageAt: { $gt: new Date(now.getTime() - WINDOW) },
  });
}

async function send(connection, text) {
  await whatsapp.sendText(connection.whatsappNumber, text);
  const conversation = await AssistantConversation.findOne({ connectionId: connection._id }).select("_id");
  if (conversation) {
    await AssistantMessage.create({ userId: connection.userId, conversationId: conversation._id, direction: "outgoing", content: text, processingStatus: "done" });
  }
}

async function dailySummaries() {
  const summary = { sent: 0, failed: 0 };
  for (const connection of await eligible("dailySummary")) {
    try {
      const ctx = { userId: connection.userId, connection, attachments: [] };
      const today = await byName.get("sales_summary").run(ctx, { period: "today" });
      const low = await byName.get("low_stock_products").run(ctx, {});
      const top = today.topProducts.slice(0, 3).map((p, i) => `${i + 1}. ${p.name} (${p.quantity})`).join("\n");
      await send(
        connection,
        [`📊 Aaj ka summary`, `Sale: ${fmt(today.revenue)} · Orders: ${today.orders}`, top && `Top products:\n${top}`, low.count ? `⚠️ ${low.count} products low stock mein hain.` : null].filter(Boolean).join("\n\n")
      );
      summary.sent += 1;
    } catch (error) {
      summary.failed += 1;
      console.error("Assistant daily summary failed:", error.message);
    }
  }
  return summary;
}

async function lowStockAlerts() {
  const summary = { sent: 0, failed: 0 };
  for (const connection of await eligible("lowStockAlerts")) {
    try {
      const low = await byName.get("low_stock_products").run({ userId: connection.userId, connection }, {});
      if (!low.count) continue;
      const lines = low.products.slice(0, 10).map((p) => `• ${p.name}: ${p.stock}`);
      await send(connection, [`⚠️ ${low.count} products low stock mein hain:`, ...lines, low.count > 10 ? `…aur ${low.count - 10} aur` : null].filter(Boolean).join("\n"));
      summary.sent += 1;
    } catch (error) {
      summary.failed += 1;
      console.error("Assistant low stock alert failed:", error.message);
    }
  }
  return summary;
}

// Like the other jobs, run on one server only (EMI_CRON=off elsewhere)
function startAssistantJobs() {
  if (process.env.NODE_ENV === "test" || process.env.EMI_CRON === "off" || !whatsapp.configured()) return;
  const options = { timezone: "Asia/Kolkata" };
  cron.schedule("0 21 * * *", () => dailySummaries().catch((e) => console.error("Assistant summaries failed:", e.message)), options);
  cron.schedule("0 10 * * *", () => lowStockAlerts().catch((e) => console.error("Assistant alerts failed:", e.message)), options);
}

module.exports = { startAssistantJobs, dailySummaries, lowStockAlerts };
