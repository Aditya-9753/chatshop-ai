const crypto = require("crypto");
const User = require("../models/User.model");
const graph = require("./metaGraph");
const whatsappApi = require("../utils/whatsapp.api");
const { createState, consumeState } = require("./oauthState");
const { CONFIG_KEY, recordError } = require("./health");

// Connecting, checking and disconnecting the three Meta channels.
//
// WhatsApp   Embedded Signup (JS SDK popup in the browser) → the browser
//            posts the one-time code and the WABA / phone number IDs here.
//            The IDs are re-checked against Meta with the new token, so a
//            tampered request can't attach someone else's number.
// Messenger  Facebook Login redirect → callback here → the shop picks one
//            of their Pages → its Page token is stored.
// Instagram  Instagram Login redirect → callback here (professional
//            accounts only).
// No token is ever sent to the browser.

const PLATFORMS = ["whatsapp", "instagram", "facebook"];
const PENDING_PAGE_TTL = 15 * 60 * 1000;
const REQUIRED_PAGE_PERMISSIONS = ["pages_show_list", "pages_messaging", "pages_manage_metadata"];
const META_ID = /^\d{5,30}$/;

class IntegrationError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const publicBase = () => (process.env.PUBLIC_BASE_URL || "").replace(/\/$/, "");
const redirectUri = (platform) => `${publicBase()}/api/integrations/${platform}/callback`;

// What the server is configured for (drives the Connect buttons)
function availability() {
  const meta = Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET);
  return {
    whatsapp: meta && Boolean(process.env.WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID),
    facebook: meta && Boolean(publicBase()),
    instagram: Boolean(process.env.INSTAGRAM_APP_ID && process.env.INSTAGRAM_APP_SECRET && publicBase()),
  };
}

// Public settings for the browser's Meta JS SDK (no secrets)
function clientConfig() {
  return {
    appId: process.env.META_APP_ID || null,
    graphVersion: graph.GRAPH_VERSION,
    whatsappConfigId: process.env.WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID || null,
    // Offer the WhatsApp Business App ("coexistence") option in the popup
    whatsappCoexistence: process.env.WHATSAPP_COEXISTENCE === "true",
    available: availability(),
  };
}

// ---------- Status ----------

function describe(platform, config = {}) {
  const connected = Boolean(config.isConnected);
  // Connections made before health tracking have no status yet
  const status = !connected ? "disconnected" : config.status && config.status !== "disconnected" ? config.status : "connected";
  const account = {
    whatsapp: {
      name: config.verifiedName || config.phoneNumber || null,
      phoneNumber: config.phoneNumber || null,
      phoneNumberId: config.phoneNumberId || null,
      wabaId: config.businessAccountId || null,
      businessId: config.businessId || null,
      coexistence: Boolean(config.coexistence),
    },
    instagram: {
      name: config.name || null,
      username: config.username || null,
      accountId: config.businessAccountId || null,
      accountType: config.accountType || null,
      pictureUrl: config.profilePictureUrl || null,
    },
    facebook: {
      name: config.pageName || null,
      pageId: config.pageId || null,
      pictureUrl: config.pagePictureUrl || null,
      connectedBy: config.connectedByName || null,
    },
  }[platform];

  return {
    platform,
    connected,
    status,
    authType: config.authType || (connected ? "manual" : null),
    account: connected ? account : null,
    connectedAt: config.connectedAt || null,
    lastSyncAt: config.lastSyncAt || null,
    tokenExpiresAt: config.tokenExpiresAt || null,
    webhookSubscribed: Boolean(config.webhookSubscribed),
    permissions: config.permissions || [],
    lastError: config.lastError?.message ? config.lastError : null,
  };
}

async function status(userId) {
  const user = await User.findById(userId).select("+facebookConfig.pendingExpiresAt");
  if (!user) throw new IntegrationError("NOT_FOUND", "User not found", 404);
  const available = availability();
  return {
    channels: PLATFORMS.map((p) => ({ ...describe(p, user[CONFIG_KEY[p]]), available: available[p] })),
    // A Facebook login is waiting for the shop to pick a Page
    pendingFacebookPages: Boolean(user.facebookConfig?.pendingExpiresAt && user.facebookConfig.pendingExpiresAt > new Date()),
  };
}

// One Meta account can only feed one shop: webhooks are routed by its ID
async function assertNotTaken(userId, field, value, label) {
  const other = await User.findOne({ _id: { $ne: userId }, [field]: value, [field.replace(/\.\w+$/, ".isConnected")]: true }).select("_id");
  if (other) {
    throw new IntegrationError("ALREADY_CONNECTED_ELSEWHERE", `This ${label} is already connected to another ChatShop account. Disconnect it there first.`, 409);
  }
}

// ---------- WhatsApp: Embedded Signup ----------

async function connectWhatsApp(userId, body) {
  const { code, wabaId, phoneNumberId, businessId, coexistence } = body || {};
  if (!code || typeof code !== "string") throw new IntegrationError("MISSING_CODE", "WhatsApp sign-up didn't finish. Please try again.");
  if (!META_ID.test(String(wabaId || "")) || !META_ID.test(String(phoneNumberId || ""))) {
    throw new IntegrationError("MISSING_ACCOUNT", "Pick a WhatsApp Business Account and phone number in the sign-up window.");
  }
  if (businessId && !META_ID.test(String(businessId))) throw new IntegrationError("INVALID_INPUT", "Invalid business ID.");

  const { access_token: token } = await graph.whatsappToken(code);

  // Don't trust the IDs from the browser: the token must be able to see them
  const numbers = await graph.wabaPhoneNumbers(wabaId, token);
  const number = numbers.find((n) => String(n.id) === String(phoneNumberId));
  if (!number) {
    throw new IntegrationError("ACCOUNT_MISMATCH", "That phone number doesn't belong to the WhatsApp Business Account you shared. Please try again.");
  }
  await assertNotTaken(userId, "whatsappConfig.phoneNumberId", String(phoneNumberId), "WhatsApp number");

  const user = await User.findById(userId).select("+whatsappConfig.registrationPin");
  const previous = user.whatsappConfig || {};

  // Receive this WABA's webhooks in our app
  await graph.subscribeWaba(wabaId, token);

  // A Cloud API number has to be registered before it can send. Numbers
  // shared from the WhatsApp Business App (coexistence) are already live.
  let registrationError = null;
  let pin = previous.phoneNumberId === String(phoneNumberId) ? previous.registrationPin : null;
  if (!coexistence) {
    pin = pin || String(crypto.randomInt(100000, 1000000));
    try {
      await graph.registerPhone(phoneNumberId, token, pin);
    } catch (error) {
      registrationError = error;
    }
  }

  user.whatsappConfig = {
    isConnected: true,
    phoneNumberId: String(phoneNumberId),
    phoneNumber: number.display_phone_number || "",
    verifiedName: number.verified_name || "",
    businessAccountId: String(wabaId),
    businessId: businessId ? String(businessId) : undefined,
    coexistence: Boolean(coexistence),
    accessToken: token,
    registrationPin: pin || undefined,
    authType: "embedded_signup",
    status: registrationError ? "action_required" : "connected",
    connectedAt: new Date(),
    lastSyncAt: new Date(),
    tokenExpiresAt: null,
    webhookSubscribed: true,
    permissions: ["whatsapp_business_management", "whatsapp_business_messaging"],
    lastError: registrationError
      ? {
          code: "REGISTRATION_FAILED",
          message: `Connected, but Meta couldn't register the number for sending (${registrationError.message}). Use "Check connection" to try again.`,
          at: new Date(),
        }
      : undefined,
  };
  await user.save();
  return describe("whatsapp", user.whatsappConfig);
}

// ---------- Facebook & Instagram: login redirect ----------

async function authorizeUrl(userId, platform) {
  if (!availability()[platform]) {
    throw new IntegrationError("META_NOT_CONFIGURED", `${platform === "facebook" ? "Facebook" : "Instagram"} login isn't set up on this server yet.`, 503);
  }
  const state = await createState(userId, platform);
  const args = { state, redirectUri: redirectUri(platform) };
  return platform === "facebook" ? graph.facebookAuthorizeUrl(args) : graph.instagramAuthorizeUrl(args);
}

// Meta redirected the popup back to us. Returns what the browser should do
// next: { platform, result: "connected" | "select_page" }
async function handleCallback(platform, query) {
  if (query.error) {
    // Closing the dialog or pressing Cancel: error=access_denied
    const cancelled = query.error === "access_denied" || query.error_reason === "user_denied";
    throw new IntegrationError(cancelled ? "CANCELLED" : "AUTH_FAILED", cancelled ? "Sign-in was cancelled." : query.error_description || "Sign-in failed.");
  }
  if (!query.code) throw new IntegrationError("MISSING_CODE", "Sign-in didn't return an authorization code.");
  const userId = await consumeState(query.state, platform);

  if (platform === "facebook") {
    const { access_token: userToken, expires_in: expiresIn } = await graph.facebookUserToken(query.code, redirectUri("facebook"));
    const granted = await graph.grantedPermissions(userToken);
    const missing = REQUIRED_PAGE_PERMISSIONS.filter((p) => !granted.includes(p));
    if (missing.length) {
      throw new IntegrationError("MISSING_PERMISSIONS", `ChatShop needs these permissions to manage Messenger: ${missing.join(", ")}. Connect again and allow them.`);
    }
    // Keep the user token for a few minutes while the shop picks a Page
    const user = await User.findById(userId);
    user.facebookConfig.pendingUserToken = userToken; // encrypted by the schema setter
    user.facebookConfig.pendingExpiresAt = new Date(Date.now() + Math.min(PENDING_PAGE_TTL, (expiresIn || 3600) * 1000));
    await user.save();
    return { platform, result: "select_page" };
  }

  // Instagram
  const { accessToken, expiresIn, permissions } = await graph.instagramToken(query.code, redirectUri("instagram"));
  const account = await graph.getInstagramAccount(accessToken);
  if (!["BUSINESS", "MEDIA_CREATOR"].includes(account.account_type)) {
    throw new IntegrationError(
      "UNSUPPORTED_ACCOUNT",
      "This is a personal Instagram account. Switch it to a Business or Creator (professional) account in the Instagram app, then connect again."
    );
  }
  const accountId = String(account.user_id || account.id);
  await assertNotTaken(userId, "instagramConfig.businessAccountId", accountId, "Instagram account");
  await graph.subscribeInstagram(accessToken);

  const user = await User.findById(userId);
  user.instagramConfig = {
          isConnected: true,
          username: account.username,
          name: account.name,
          profilePictureUrl: account.profile_picture_url,
          accountType: account.account_type,
          businessAccountId: accountId,
          accessToken, // encrypted by the schema setter
          authType: "instagram_login",
          status: "connected",
          connectedAt: new Date(),
          lastSyncAt: new Date(),
          tokenExpiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
          webhookSubscribed: true,
          permissions,
  };
  await user.save();
  return { platform, result: "connected" };
}

async function pendingFacebookToken(userId) {
  const user = await User.findById(userId).select("+facebookConfig.pendingUserToken +facebookConfig.pendingExpiresAt");
  const config = user?.facebookConfig;
  if (!config?.pendingUserToken || !config.pendingExpiresAt || config.pendingExpiresAt < new Date()) {
    throw new IntegrationError("SESSION_EXPIRED", "Your Facebook sign-in has expired. Click Connect to sign in again.");
  }
  return { user, token: config.pendingUserToken };
}

// Pages can be used for Messenger when the person can message as the Page
const canMessage = (page) => (page.tasks || []).some((t) => ["MESSAGING", "MANAGE", "MODERATE"].includes(t));

async function facebookPages(userId) {
  const { token } = await pendingFacebookToken(userId);
  const pages = await graph.listPages(token);
  return pages.map((page) => ({
    id: page.id,
    name: page.name,
    pictureUrl: page.picture?.data?.url || null,
    canMessage: canMessage(page),
  }));
}

async function connectFacebookPage(userId, pageId) {
  if (!META_ID.test(String(pageId || ""))) throw new IntegrationError("INVALID_INPUT", "Pick a Page to connect.");
  const { user, token } = await pendingFacebookToken(userId);

  // The Page and its token come from Meta, never from the browser
  const page = (await graph.listPages(token)).find((p) => String(p.id) === String(pageId));
  if (!page) throw new IntegrationError("PAGE_NOT_FOUND", "That Page isn't one you manage, or permission to it wasn't granted.");
  if (!canMessage(page)) {
    throw new IntegrationError("MISSING_PAGE_ROLE", `You need a role on "${page.name}" that can manage messages. Ask a Page admin, or pick another Page.`);
  }
  await assertNotTaken(userId, "facebookConfig.pageId", String(page.id), "Facebook Page");

  // Switching Pages: stop the old Page's webhooks (best effort)
  const previous = user.facebookConfig;
  if (previous?.isConnected && previous.pageId && previous.pageId !== String(page.id) && previous.accessToken) {
    graph.unsubscribePage(previous.pageId, previous.accessToken).catch(() => {});
  }

  await graph.subscribePage(page.id, page.access_token);
  const [fbUser, permissions] = await Promise.all([graph.getFacebookUser(token), graph.grantedPermissions(token)]);

  user.facebookConfig = {
    isConnected: true,
    pageId: String(page.id),
    pageName: page.name,
    pagePictureUrl: page.picture?.data?.url,
    connectedByName: fbUser.name,
    accessToken: page.access_token,
    authType: "facebook_login",
    status: "connected",
    connectedAt: new Date(),
    lastSyncAt: new Date(),
    // Page tokens from a long-lived user token don't expire (they stop
    // working if the person loses their Page role or changes password)
    tokenExpiresAt: null,
    webhookSubscribed: true,
    permissions,
    pendingUserToken: undefined,
    pendingExpiresAt: undefined,
  };
  await user.save();
  return describe("facebook", user.facebookConfig);
}

// ---------- Check / disconnect ----------

// Ask Meta whether the stored connection still works
async function check(userId, platform) {
  const key = CONFIG_KEY[platform];
  const user = await User.findById(userId);
  const config = user?.[key];
  if (!config?.isConnected || !config.accessToken) throw new IntegrationError("NOT_CONNECTED", "This channel isn't connected.");

  try {
    if (platform === "whatsapp") {
      const number = await whatsappApi.getPhoneNumber(config.phoneNumberId, config.accessToken);
      config.phoneNumber = number.display_phone_number || config.phoneNumber;
      config.verifiedName = number.verified_name || config.verifiedName;
    } else if (platform === "facebook") {
      const page = await graph.getPage(config.pageId, config.accessToken);
      config.pageName = page.name || config.pageName;
    } else if (config.authType === "instagram_login") {
      const account = await graph.getInstagramAccount(config.accessToken);
      config.username = account.username || config.username;
    } else {
      throw new IntegrationError("RECONNECT_REQUIRED", "This Instagram account was connected with a pasted token. Reconnect it with Instagram Login.");
    }
    // Registration failed when connecting: try again now
    if (platform === "whatsapp" && config.lastError?.code === "REGISTRATION_FAILED" && !config.coexistence) {
      const withPin = await User.findById(userId).select("+whatsappConfig.registrationPin");
      const pin = withPin.whatsappConfig.registrationPin || String(crypto.randomInt(100000, 1000000));
      try {
        await graph.registerPhone(config.phoneNumberId, config.accessToken, pin);
      } catch (error) {
        // Still not registered: keep the code so the next check retries
        config.lastError = { code: "REGISTRATION_FAILED", message: `Meta couldn't register the number for sending (${error.message}).`, at: new Date() };
        config.lastSyncAt = new Date();
        await user.save();
        return (await status(userId)).channels.find((c) => c.platform === platform);
      }
      config.registrationPin = pin;
    }
    config.status = "connected";
    config.lastError = undefined;
    config.lastSyncAt = new Date();
    await user.save();
  } catch (error) {
    if (error instanceof IntegrationError) throw error;
    await recordError(userId, platform, error);
  }
  return (await status(userId)).channels.find((c) => c.platform === platform);
}

async function disconnect(userId, platform) {
  const key = CONFIG_KEY[platform];
  const user = await User.findById(userId);
  if (!user) throw new IntegrationError("NOT_FOUND", "User not found", 404);
  const config = user[key] || {};

  // Stop Meta sending this account's webhooks to us (best effort: the
  // connection is removed here even if Meta can't be reached)
  if (config.isConnected && config.accessToken) {
    const unsubscribe = {
      whatsapp: () => config.authType === "embedded_signup" && config.businessAccountId && graph.unsubscribeWaba(config.businessAccountId, config.accessToken),
      facebook: () => config.pageId && graph.unsubscribePage(config.pageId, config.accessToken),
      instagram: () => config.authType === "instagram_login" && graph.unsubscribeInstagram(config.accessToken),
    }[platform];
    try {
      await unsubscribe();
    } catch (error) {
      console.warn(`Unsubscribing ${platform} webhooks failed:`, error.message);
    }
  }

  user[key] = { isConnected: false, status: "disconnected" };
  await user.save();
  return describe(platform, user[key]);
}

// ---------- WhatsApp templates ----------

// Approved templates, with what the inbox needs to fill them in. Only text
// headers without variables, body variables and static buttons can be sent
// from the inbox; others are listed as unsupported with the reason.
async function whatsappTemplates(userId) {
  const user = await User.findById(userId);
  const config = user?.whatsappConfig;
  if (!config?.isConnected || !config.accessToken) throw new IntegrationError("NOT_CONNECTED", "WhatsApp isn't connected.");
  if (!config.businessAccountId) {
    throw new IntegrationError("MISSING_WABA", "Reconnect WhatsApp with Embedded Signup to use templates (the WhatsApp Business Account ID is missing).");
  }

  let templates;
  try {
    templates = await graph.listTemplates(config.businessAccountId, config.accessToken);
  } catch (error) {
    await recordError(userId, "whatsapp", error);
    throw error;
  }

  return templates.map((t) => {
    const components = t.components || [];
    const header = components.find((c) => c.type === "HEADER");
    const body = components.find((c) => c.type === "BODY");
    const buttons = components.find((c) => c.type === "BUTTONS");
    const variables = (body?.text?.match(/\{\{\s*\d+\s*\}\}/g) || []).length;
    let unsupported = null;
    if (header && header.format !== "TEXT") unsupported = `Has a ${String(header.format).toLowerCase()} header`;
    else if (header && /\{\{/.test(header.text || "")) unsupported = "Header has variables";
    else if ((buttons?.buttons || []).some((b) => /\{\{/.test(b.url || ""))) unsupported = "Has a button with a variable";
    return {
      name: t.name,
      language: t.language,
      category: t.category,
      header: header?.format === "TEXT" ? header.text : null,
      body: body?.text || "",
      footer: components.find((c) => c.type === "FOOTER")?.text || null,
      variables,
      supported: !unsupported,
      unsupportedReason: unsupported,
    };
  });
}

module.exports = {
  PLATFORMS,
  IntegrationError,
  availability,
  clientConfig,
  describe,
  status,
  connectWhatsApp,
  authorizeUrl,
  handleCallback,
  facebookPages,
  connectFacebookPage,
  check,
  disconnect,
  whatsappTemplates,
};
