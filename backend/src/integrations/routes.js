const express = require("express");
const rateLimit = require("express-rate-limit");
const { protect, ownerOnly, checkSubscription } = require("../middleware/auth.middleware");
const service = require("./service");
const { needsReauth } = require("./health");
const { ChannelError } = require("../utils/meta");

// Settings → Integrations: connect WhatsApp, Instagram and Messenger with
// Meta's own sign-in. Mounted at /api/integrations.
const router = express.Router();

const PLATFORM = /^(whatsapp|instagram|facebook)$/;
const LOGIN_PLATFORM = /^(instagram|facebook)$/;

// Rate limits Meta applies to an app or account
const RATE_LIMIT_CODES = new Set(["4", "17", "32", "613", "80001", "80002", "80004", "80006", "80007", "130429", "131056"]);

// Turn any error into a status code and a message a shop owner can act on
function present(error) {
  if (error instanceof service.IntegrationError) return { status: error.status, code: error.code, message: error.message };
  if (error.code === "META_NOT_CONFIGURED") return { status: 503, code: error.code, message: error.message };
  if (error.code === "INVALID_STATE") return { status: 400, code: error.code, message: error.message };
  // Past this point only Meta's own errors carry a code worth showing
  // (database errors have numeric codes too, and must not leak)
  if (!(error instanceof ChannelError)) {
    console.error("Integration error:", error.message);
    return { status: 500, code: "SERVER_ERROR", message: "Something went wrong. Please try again." };
  }
  const code = String(error.code || "");
  if (RATE_LIMIT_CODES.has(code)) {
    return { status: 429, code: "RATE_LIMITED", message: "Meta is limiting requests right now. Please wait a few minutes and try again." };
  }
  if (needsReauth(code)) {
    return { status: 400, code: "TOKEN_INVALID", message: `Meta rejected the connection (${error.message}). Please connect again.` };
  }
  if (/^\d+$/.test(code)) return { status: 502, code: `META_${code}`, message: error.message };
  // Network problems reaching Meta (timeouts, DNS)
  return { status: 502, code: "META_UNREACHABLE", message: "Couldn't reach Meta. Please try again in a moment." };
}

const handle = (fn) => async (req, res) => {
  try {
    res.json({ success: true, data: await fn(req, res) });
  } catch (error) {
    const { status, code, message } = present(error);
    res.status(status).json({ success: false, code, message });
  }
};

// Only the shop owner connects channels (not staff, not a Super Admin
// viewing the shop)
const shopOwner = (req, res, next) => {
  if (req.user.role === "staff") return res.status(403).json({ success: false, message: "Only the shop owner can manage integrations." });
  next();
};

// Connecting calls Meta several times: keep it to a sensible pace
const connectLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, code: "TOO_MANY_ATTEMPTS", message: "Too many connection attempts. Please wait a few minutes." },
});

// ---------- Public: Meta redirects the login popup here ----------

const frontendUrl = () => (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");

router.get("/:platform/callback", async (req, res) => {
  const { platform } = req.params;
  const target = new URL(`${frontendUrl()}/integrations/callback`);
  target.searchParams.set("platform", platform);
  if (!LOGIN_PLATFORM.test(platform)) {
    target.searchParams.set("result", "error");
    target.searchParams.set("message", "Unknown channel.");
    return res.redirect(target.toString());
  }
  try {
    const { result } = await service.handleCallback(platform, req.query);
    target.searchParams.set("result", result);
  } catch (error) {
    const { code, message } = present(error);
    target.searchParams.set("result", code === "CANCELLED" ? "cancelled" : "error");
    target.searchParams.set("code", code);
    target.searchParams.set("message", message);
  }
  // Never let the code or state linger in browser history or logs
  res.set("Referrer-Policy", "no-referrer");
  res.redirect(target.toString());
});

// ---------- Signed-in shop ----------

router.use(protect, shopOwner);

router.get("/", handle((req) => service.status(req.user._id)));
router.get("/config", handle(() => service.clientConfig()));

// WhatsApp Embedded Signup result from the browser
router.post("/whatsapp/embedded-signup", ownerOnly, checkSubscription, connectLimiter, handle((req) => service.connectWhatsApp(req.user._id, req.body)));

// Start Facebook / Instagram login: the browser opens the returned URL
router.post(
  "/:platform/authorize",
  ownerOnly,
  checkSubscription,
  connectLimiter,
  handle(async (req) => {
    if (!LOGIN_PLATFORM.test(req.params.platform)) throw new service.IntegrationError("INVALID_INPUT", "Unknown channel.");
    return { url: await service.authorizeUrl(req.user._id, req.params.platform) };
  })
);

// After Facebook login: the Pages to choose from, then the chosen one
router.get("/facebook/pages", ownerOnly, handle((req) => service.facebookPages(req.user._id)));
router.post("/facebook/pages/:pageId", ownerOnly, checkSubscription, connectLimiter, handle((req) => service.connectFacebookPage(req.user._id, req.params.pageId)));

router.get("/whatsapp/templates", checkSubscription, handle((req) => service.whatsappTemplates(req.user._id)));

router.post(
  "/:platform/check",
  handle((req) => {
    if (!PLATFORM.test(req.params.platform)) throw new service.IntegrationError("INVALID_INPUT", "Unknown channel.");
    return service.check(req.user._id, req.params.platform);
  })
);

router.post(
  "/:platform/disconnect",
  ownerOnly,
  handle((req) => {
    if (!PLATFORM.test(req.params.platform)) throw new service.IntegrationError("INVALID_INPUT", "Unknown channel.");
    return service.disconnect(req.user._id, req.params.platform);
  })
);

module.exports = router;
