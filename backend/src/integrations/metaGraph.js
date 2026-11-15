const axios = require("axios");
const { GRAPH_API_URL, toMetaError } = require("../utils/meta");

// Meta Graph API calls used to connect channels (sign-in, account lookup,
// webhook subscription, templates). Sending and receiving messages stay in
// utils/*.api.js. Tokens travel in the Authorization header where Meta
// allows it; errors are converted with toMetaError, which never includes
// the request URL or headers, so tokens and the app secret are not logged.

const GRAPH_VERSION = (GRAPH_API_URL.match(/v\d+\.\d+/) || ["v23.0"])[0];
// Instagram API with Instagram Login lives on graph.instagram.com
const IG_GRAPH = process.env.INSTAGRAM_GRAPH_API_URL || `https://graph.instagram.com/${GRAPH_VERSION}`;
const IG_GRAPH_ROOT = IG_GRAPH.replace(/\/v\d+\.\d+\/?$/, "");
const TIMEOUT = 15000;

// Permissions each login asks for (see README: Meta setup)
const FACEBOOK_SCOPES = ["pages_show_list", "pages_messaging", "pages_manage_metadata", "business_management"];
const INSTAGRAM_SCOPES = ["instagram_business_basic", "instagram_business_manage_messages"];
// Webhook fields each channel subscribes to
const PAGE_FIELDS = ["messages", "message_deliveries", "message_reads", "messaging_postbacks", "message_echoes"];
const INSTAGRAM_FIELDS = ["messages", "messaging_seen", "message_reactions"];

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

async function call(request, fallback) {
  try {
    const response = await axios({ timeout: TIMEOUT, ...request });
    return response.data;
  } catch (error) {
    throw toMetaError(error, fallback);
  }
}

const appCredentials = () => {
  if (!process.env.META_APP_ID || !process.env.META_APP_SECRET) {
    const error = new Error("Meta app is not configured on the server (META_APP_ID / META_APP_SECRET).");
    error.code = "META_NOT_CONFIGURED";
    throw error;
  }
  return { client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET };
};

// ---------- Facebook Login (Messenger) ----------

function facebookAuthorizeUrl({ state, redirectUri }) {
  const params = new URLSearchParams({ client_id: appCredentials().client_id, redirect_uri: redirectUri, state, response_type: "code" });
  // Facebook Login for Business uses a configuration (permissions picked in
  // the App Dashboard); classic Facebook Login takes the scopes directly
  if (process.env.FACEBOOK_LOGIN_CONFIG_ID) params.set("config_id", process.env.FACEBOOK_LOGIN_CONFIG_ID);
  else params.set("scope", FACEBOOK_SCOPES.join(","));
  return `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${params}`;
}

// Code from the redirect -> short-lived user token -> long-lived (~60 days).
// Page tokens read with a long-lived user token do not expire.
async function facebookUserToken(code, redirectUri) {
  const short = await call(
    { url: `${GRAPH_API_URL}/oauth/access_token`, params: { ...appCredentials(), redirect_uri: redirectUri, code } },
    "Facebook sign-in failed"
  );
  return call(
    {
      url: `${GRAPH_API_URL}/oauth/access_token`,
      params: { ...appCredentials(), grant_type: "fb_exchange_token", fb_exchange_token: short.access_token },
    },
    "Could not get a long-lived Facebook token"
  );
}

const getFacebookUser = (token) =>
  call({ url: `${GRAPH_API_URL}/me`, params: { fields: "id,name" }, headers: bearer(token) }, "Could not read the Facebook account");

async function grantedPermissions(token) {
  const data = await call({ url: `${GRAPH_API_URL}/me/permissions`, headers: bearer(token) }, "Could not read permissions");
  return (data.data || []).filter((p) => p.status === "granted").map((p) => p.permission);
}

// Pages the user can manage, with each Page's own access token
async function listPages(userToken) {
  const data = await call(
    {
      url: `${GRAPH_API_URL}/me/accounts`,
      params: { fields: "id,name,access_token,tasks,picture{url}", limit: 100 },
      headers: bearer(userToken),
    },
    "Could not list your Facebook Pages"
  );
  return data.data || [];
}

const subscribePage = (pageId, pageToken) =>
  call(
    { method: "post", url: `${GRAPH_API_URL}/${pageId}/subscribed_apps`, params: { subscribed_fields: PAGE_FIELDS.join(",") }, headers: bearer(pageToken) },
    "Could not subscribe the Page to messages"
  );

const unsubscribePage = (pageId, pageToken) =>
  call({ method: "delete", url: `${GRAPH_API_URL}/${pageId}/subscribed_apps`, headers: bearer(pageToken) }, "Could not unsubscribe the Page");

const getPage = (pageId, pageToken) =>
  call({ url: `${GRAPH_API_URL}/${pageId}`, params: { fields: "id,name" }, headers: bearer(pageToken) }, "Could not read the Page");

// ---------- WhatsApp Embedded Signup ----------

// The Embedded Signup popup returns a code (no redirect URI: the JS SDK
// handled the dialog). It exchanges for a business integration system user
// token scoped to the WABA the customer shared; it does not expire.
const whatsappToken = (code) =>
  call({ url: `${GRAPH_API_URL}/oauth/access_token`, params: { ...appCredentials(), code } }, "WhatsApp sign-up could not be completed");

async function wabaPhoneNumbers(wabaId, token) {
  const data = await call(
    { url: `${GRAPH_API_URL}/${wabaId}/phone_numbers`, params: { fields: "id,display_phone_number,verified_name,quality_rating" }, headers: bearer(token) },
    "Could not read the WhatsApp Business Account"
  );
  return data.data || [];
}

const subscribeWaba = (wabaId, token) =>
  call({ method: "post", url: `${GRAPH_API_URL}/${wabaId}/subscribed_apps`, headers: bearer(token) }, "Could not subscribe to WhatsApp messages");

const unsubscribeWaba = (wabaId, token) =>
  call({ method: "delete", url: `${GRAPH_API_URL}/${wabaId}/subscribed_apps`, headers: bearer(token) }, "Could not unsubscribe from WhatsApp messages");

// Cloud API numbers must be registered before they can send. The PIN
// becomes the number's two-step verification PIN.
const registerPhone = (phoneNumberId, token, pin) =>
  call(
    { method: "post", url: `${GRAPH_API_URL}/${phoneNumberId}/register`, data: { messaging_product: "whatsapp", pin }, headers: bearer(token) },
    "Could not register the WhatsApp number"
  );

async function listTemplates(wabaId, token) {
  const data = await call(
    {
      url: `${GRAPH_API_URL}/${wabaId}/message_templates`,
      params: { fields: "name,language,status,category,components", status: "APPROVED", limit: 200 },
      headers: bearer(token),
    },
    "Could not load WhatsApp templates"
  );
  return data.data || [];
}

// ---------- Instagram API with Instagram Login ----------

const instagramApp = () => {
  if (!process.env.INSTAGRAM_APP_ID || !process.env.INSTAGRAM_APP_SECRET) {
    const error = new Error("Instagram login is not configured on the server (INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET).");
    error.code = "META_NOT_CONFIGURED";
    throw error;
  }
  return { client_id: process.env.INSTAGRAM_APP_ID, client_secret: process.env.INSTAGRAM_APP_SECRET };
};

function instagramAuthorizeUrl({ state, redirectUri }) {
  const params = new URLSearchParams({
    client_id: instagramApp().client_id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: INSTAGRAM_SCOPES.join(","),
    state,
  });
  return `https://www.instagram.com/oauth/authorize?${params}`;
}

// Code -> short-lived token (1 hour) -> long-lived token (60 days)
async function instagramToken(code, redirectUri) {
  const form = new URLSearchParams({ ...instagramApp(), grant_type: "authorization_code", redirect_uri: redirectUri, code });
  const raw = await call(
    { method: "post", url: "https://api.instagram.com/oauth/access_token", data: form.toString(), headers: { "Content-Type": "application/x-www-form-urlencoded" } },
    "Instagram sign-in failed"
  );
  // Older responses are flat; newer ones wrap the result in data[]
  const short = raw.data?.[0] || raw;
  const long = await call(
    { url: `${IG_GRAPH_ROOT}/access_token`, params: { grant_type: "ig_exchange_token", client_secret: instagramApp().client_secret, access_token: short.access_token } },
    "Could not get a long-lived Instagram token"
  );
  const permissions = Array.isArray(short.permissions) ? short.permissions : String(short.permissions || "").split(",").filter(Boolean);
  return { accessToken: long.access_token, expiresIn: long.expires_in, permissions };
}

// A long-lived token at least a day old can be renewed for another 60 days
const refreshInstagramToken = (token) =>
  call({ url: `${IG_GRAPH_ROOT}/refresh_access_token`, params: { grant_type: "ig_refresh_token", access_token: token } }, "Could not refresh the Instagram token");

const getInstagramAccount = (token) =>
  call(
    { url: `${IG_GRAPH}/me`, params: { fields: "user_id,username,name,account_type,profile_picture_url" }, headers: bearer(token) },
    "Could not read the Instagram account"
  );

const subscribeInstagram = (token) =>
  call(
    { method: "post", url: `${IG_GRAPH}/me/subscribed_apps`, params: { subscribed_fields: INSTAGRAM_FIELDS.join(",") }, headers: bearer(token) },
    "Could not subscribe to Instagram messages"
  );

const unsubscribeInstagram = (token) =>
  call({ method: "delete", url: `${IG_GRAPH}/me/subscribed_apps`, headers: bearer(token) }, "Could not unsubscribe from Instagram messages");

module.exports = {
  GRAPH_VERSION,
  IG_GRAPH,
  FACEBOOK_SCOPES,
  INSTAGRAM_SCOPES,
  facebookAuthorizeUrl,
  facebookUserToken,
  getFacebookUser,
  grantedPermissions,
  listPages,
  subscribePage,
  unsubscribePage,
  getPage,
  whatsappToken,
  wabaPhoneNumbers,
  subscribeWaba,
  unsubscribeWaba,
  registerPhone,
  listTemplates,
  instagramAuthorizeUrl,
  instagramToken,
  refreshInstagramToken,
  getInstagramAccount,
  subscribeInstagram,
  unsubscribeInstagram,
};
