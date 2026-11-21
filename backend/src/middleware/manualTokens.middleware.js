// The old "paste your access token" endpoints. Channels are now connected
// through Meta's own sign-in (Settings → Integrations), which checks that
// the account really belongs to the person connecting it. A pasted token
// or account ID can't be checked that way: someone could claim another
// shop's Instagram or Page ID and have its messages routed to them.
//
// Kept only for local development against a test number:
// set ALLOW_MANUAL_CHANNEL_TOKENS=true (never in production).
exports.manualTokensGate = (req, res, next) => {
  if (process.env.ALLOW_MANUAL_CHANNEL_TOKENS === "true") return next();
  return res.status(410).json({
    success: false,
    code: "USE_META_SIGN_IN",
    message: "Connect channels from Settings → Integrations using Meta sign-in. Pasting access tokens is no longer supported.",
  });
};
