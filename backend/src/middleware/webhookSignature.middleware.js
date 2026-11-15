const crypto = require("crypto");

// Verify Meta's X-Hub-Signature-256 header: an HMAC-SHA256 of the raw
// request body keyed with the app secret. Requests that don't match are
// rejected, so nobody can post fake messages into an inbox.
const verifyMetaSignature = (req, res, next) => {
  // Explicit opt-out for local testing with curl; never set in production
  if (process.env.META_WEBHOOK_SKIP_SIGNATURE === "true") return next();

  // WhatsApp and Messenger webhooks are signed with the Meta app's secret;
  // Instagram Login webhooks with the Instagram app's secret. Accept either.
  // The WhatsApp Business Assistant number may live in its own Meta app.
  const secrets = [process.env.META_APP_SECRET, process.env.INSTAGRAM_APP_SECRET, process.env.BUSINESS_ASSISTANT_APP_SECRET].filter(Boolean);
  if (!secrets.length) {
    console.error("META_APP_SECRET is not set - rejecting webhook");
    return res.status(500).json({
      success: false,
      message: "Webhook signature secret is not configured",
    });
  }

  const header = req.get("x-hub-signature-256") || "";
  const [algorithm, signature] = header.split("=");

  if (algorithm !== "sha256" || !signature || !req.rawBody) {
    return res.status(401).json({ success: false, message: "Invalid signature" });
  }

  const received = Buffer.from(signature, "hex");
  const valid = secrets.some((secret) => {
    const expected = crypto.createHmac("sha256", secret).update(req.rawBody).digest();
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  });

  if (!valid) {
    return res.status(401).json({ success: false, message: "Invalid signature" });
  }

  next();
};

module.exports = { verifyMetaSignature };
