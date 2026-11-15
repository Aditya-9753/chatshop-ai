const cron = require("node-cron");
const User = require("../models/User.model");
const graph = require("./metaGraph");
const { recordError } = require("./health");

const DAY = 24 * 60 * 60 * 1000;
const REFRESH_WITHIN = 10 * DAY;

// Instagram Login tokens last 60 days and can be renewed once they are a day
// old. Renew any that expire within 10 days; a failure flags the channel so
// the shop sees "Reconnect" on its Settings card well before it stops.
async function refreshInstagramTokens(now = new Date()) {
  const due = await User.find({
    "instagramConfig.isConnected": true,
    "instagramConfig.authType": "instagram_login",
    "instagramConfig.tokenExpiresAt": { $lt: new Date(now.getTime() + REFRESH_WITHIN) },
  });

  const summary = { checked: due.length, refreshed: 0, failed: 0 };
  for (const user of due) {
    try {
      const { access_token: token, expires_in: expiresIn } = await graph.refreshInstagramToken(user.instagramConfig.accessToken);
      user.instagramConfig.accessToken = token;
      user.instagramConfig.tokenExpiresAt = new Date(now.getTime() + (expiresIn || 60 * 24 * 3600) * 1000);
      user.instagramConfig.lastSyncAt = now;
      await user.save();
      summary.refreshed += 1;
    } catch (error) {
      summary.failed += 1;
      await recordError(user._id, "instagram", error);
    }
  }
  return summary;
}

// Like the other jobs, run on one server only (EMI_CRON=off elsewhere)
function startIntegrationJobs() {
  if (process.env.NODE_ENV === "test" || process.env.EMI_CRON === "off") return;
  cron.schedule(
    "15 3 * * *",
    async () => {
      try {
        const summary = await refreshInstagramTokens();
        if (summary.checked) console.log("Instagram token refresh:", JSON.stringify(summary));
      } catch (error) {
        console.error("Instagram token refresh failed:", error.message);
      }
    },
    { timezone: "Asia/Kolkata" }
  );
}

module.exports = { startIntegrationJobs, refreshInstagramTokens };
