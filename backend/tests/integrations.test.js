// Settings → Integrations: connecting WhatsApp (Embedded Signup), Messenger
// (Facebook Login + Page) and Instagram (Instagram Login), with every Meta
// call faked. Also covers token encryption, the 24-hour messaging window,
// templates, tenant isolation and the token refresh job.
const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const request = require("supertest");
const mongoose = require("mongoose");
const { startApp, stopApp, registerUser, postWebhook, sign, stub } = require("./helpers");

let app, User, Customer, Message, Conversation, graph, whatsappApi, facebookApi;
let shopA, shopB;
let restores = [];
const fake = (object, method, implementation) => restores.push(stub(object, method, implementation));
const auth = (shop) => ({ Authorization: `Bearer ${shop.token}` });

// The value MongoDB actually holds, bypassing the schema getters
const rawConfig = async (userId, key) =>
  (await mongoose.connection.db.collection("users").findOne({ _id: new mongoose.Types.ObjectId(userId) }))[key];

before(async () => {
  app = await startApp("chatshop-test-integrations");
  Object.assign(process.env, {
    META_APP_ID: "111",
    META_APP_SECRET: "test-app-secret",
    WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID: "222",
    INSTAGRAM_APP_ID: "333",
    INSTAGRAM_APP_SECRET: "test-ig-secret",
    PUBLIC_BASE_URL: "https://api.example.com",
  });
  User = require("../src/models/User.model");
  Customer = require("../src/models/Customer.model");
  Message = require("../src/models/Message.model");
  Conversation = require("../src/models/Conversation.model");
  graph = require("../src/integrations/metaGraph");
  whatsappApi = require("../src/utils/whatsapp.api");
  facebookApi = require("../src/utils/facebook.api");
  shopA = await registerUser(app);
  shopB = await registerUser(app);
});

after(stopApp);

beforeEach(async () => {
  const empty = { isConnected: false, status: "disconnected" };
  await User.updateMany({}, { $set: { whatsappConfig: empty, instagramConfig: empty, facebookConfig: empty } });
  await Promise.all([Customer.deleteMany({}), Message.deleteMany({}), Conversation.deleteMany({})]);
});

afterEach(() => {
  restores.reverse().forEach((restore) => restore());
  restores = [];
});

// ---------- WhatsApp Embedded Signup ----------

function fakeWhatsAppSignup({ numbers = [{ id: "5550001", display_phone_number: "+91 98765 43210", verified_name: "Asha Kurtis" }] } = {}) {
  const calls = { subscribed: [], registered: [] };
  fake(graph, "whatsappToken", async (code) => {
    assert.equal(code, "signup-code");
    return { access_token: "wa-system-user-token" };
  });
  fake(graph, "wabaPhoneNumbers", async () => numbers);
  fake(graph, "subscribeWaba", async (wabaId) => calls.subscribed.push(wabaId));
  fake(graph, "registerPhone", async (id, token, pin) => calls.registered.push({ id, pin }));
  return calls;
}

const embeddedSignup = (shop, body) =>
  request(app)
    .post("/api/integrations/whatsapp/embedded-signup")
    .set(auth(shop))
    .send({ code: "signup-code", wabaId: "9990001", phoneNumberId: "5550001", businessId: "7770001", ...body });

test("WhatsApp Embedded Signup connects, subscribes, registers and stores the token encrypted", async () => {
  const calls = fakeWhatsAppSignup();
  const res = await embeddedSignup(shopA);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.status, "connected");
  assert.equal(res.body.data.account.phoneNumber, "+91 98765 43210");
  assert.deepEqual(calls.subscribed, ["9990001"]);
  assert.equal(calls.registered[0].id, "5550001");
  assert.match(calls.registered[0].pin, /^\d{6}$/);

  // Encrypted at rest, readable through the model, never in API responses
  const raw = await rawConfig(shopA.user.id, "whatsappConfig");
  assert.match(raw.accessToken, /^enc:v1:/);
  assert.match(raw.registrationPin, /^enc:v1:/);
  assert.equal((await User.findById(shopA.user.id)).whatsappConfig.accessToken, "wa-system-user-token");

  const status = await request(app).get("/api/integrations").set(auth(shopA));
  assert.doesNotMatch(JSON.stringify(status.body), /wa-system-user-token|enc:v1/);
  const profile = await request(app).get("/api/users/profile").set(auth(shopA));
  assert.doesNotMatch(JSON.stringify(profile.body), /wa-system-user-token|enc:v1|registrationPin/);
});

test("Embedded Signup rejects a phone number that isn't in the shared account", async () => {
  fakeWhatsAppSignup();
  const res = await embeddedSignup(shopA, { phoneNumberId: "5559999" });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, "ACCOUNT_MISMATCH");
  assert.equal((await User.findById(shopA.user.id)).whatsappConfig.isConnected, false);
});

test("a WhatsApp number connected to one shop can't be connected to another", async () => {
  fakeWhatsAppSignup();
  assert.equal((await embeddedSignup(shopA)).status, 200);
  const res = await embeddedSignup(shopB);
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "ALREADY_CONNECTED_ELSEWHERE");
});

test("a failed number registration connects with 'action required', and Check retries it", async () => {
  fakeWhatsAppSignup();
  const { ChannelError } = require("../src/utils/meta");
  restores.pop()(); // replace the registerPhone fake
  let attempts = 0;
  fake(graph, "registerPhone", async () => {
    attempts += 1;
    if (attempts === 1) throw new ChannelError("133005", "Two step verification PIN mismatch");
  });
  const res = await embeddedSignup(shopA);
  assert.equal(res.body.data.status, "action_required");
  assert.equal(res.body.data.lastError.code, "REGISTRATION_FAILED");

  fake(whatsappApi, "getPhoneNumber", async () => ({ display_phone_number: "+91 98765 43210", verified_name: "Asha Kurtis" }));
  const check = await request(app).post("/api/integrations/whatsapp/check").set(auth(shopA));
  assert.equal(check.body.data.status, "connected");
  assert.equal(check.body.data.lastError, null);
  assert.equal(attempts, 2);
});

// ---------- Facebook Login (Messenger) ----------

async function startLogin(shop, platform) {
  const res = await request(app).post(`/api/integrations/${platform}/authorize`).set(auth(shop));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return new URL(res.body.data.url);
}

const callback = (platform, query) => request(app).get(`/api/integrations/${platform}/callback`).query(query);
const resultOf = (res) => {
  assert.equal(res.status, 302);
  return Object.fromEntries(new URL(res.headers.location).searchParams);
};

function fakeFacebookLogin({ permissions = ["pages_show_list", "pages_messaging", "pages_manage_metadata"] } = {}) {
  const calls = { subscribed: [] };
  fake(graph, "facebookUserToken", async (code, redirectUri) => {
    assert.equal(redirectUri, "https://api.example.com/api/integrations/facebook/callback");
    return { access_token: "fb-user-token", expires_in: 5000000 };
  });
  fake(graph, "grantedPermissions", async () => permissions);
  fake(graph, "getFacebookUser", async () => ({ id: "1", name: "Asha" }));
  fake(graph, "listPages", async () => [
    { id: "4440001", name: "Asha Kurtis", access_token: "page-token-1", tasks: ["MESSAGING", "MANAGE"], picture: { data: { url: "https://x/p.jpg" } } },
    { id: "4440002", name: "Read-only Page", access_token: "page-token-2", tasks: ["ANALYZE"] },
  ]);
  fake(graph, "subscribePage", async (pageId) => calls.subscribed.push(pageId));
  return calls;
}

test("Facebook: login → pick a Page → connected, with the Page subscribed to webhooks", async () => {
  const calls = fakeFacebookLogin();
  const url = await startLogin(shopA, "facebook");
  assert.equal(url.hostname, "www.facebook.com");
  assert.match(url.searchParams.get("scope"), /pages_messaging/);
  const state = url.searchParams.get("state");

  const back = resultOf(await callback("facebook", { code: "fb-code", state }));
  assert.equal(back.result, "select_page");
  assert.match((await rawConfig(shopA.user.id, "facebookConfig")).pendingUserToken, /^enc:v1:/);

  const pages = await request(app).get("/api/integrations/facebook/pages").set(auth(shopA));
  assert.deepEqual(pages.body.data.map((p) => [p.id, p.canMessage]), [["4440001", true], ["4440002", false]]);
  assert.doesNotMatch(JSON.stringify(pages.body), /page-token/);

  const denied = await request(app).post("/api/integrations/facebook/pages/4440002").set(auth(shopA));
  assert.equal(denied.body.code, "MISSING_PAGE_ROLE");

  const res = await request(app).post("/api/integrations/facebook/pages/4440001").set(auth(shopA));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.account.name, "Asha Kurtis");
  assert.deepEqual(calls.subscribed, ["4440001"]);

  const raw = await rawConfig(shopA.user.id, "facebookConfig");
  assert.match(raw.accessToken, /^enc:v1:/);
  assert.equal(raw.pendingUserToken, undefined, "the user token is discarded once a Page is picked");
});

test("Facebook: a login result can't be replayed, forged or used by another shop", async () => {
  fakeFacebookLogin();
  const state = (await startLogin(shopA, "facebook")).searchParams.get("state");

  assert.equal(resultOf(await callback("facebook", { code: "c", state })).result, "select_page");
  const replay = resultOf(await callback("facebook", { code: "c", state }));
  assert.equal(replay.result, "error");

  const forged = resultOf(await callback("facebook", { code: "c", state: "not-a-real-state" }));
  assert.equal(forged.result, "error");

  // Shop B never logged in: it has no pending Pages to pick from
  const other = await request(app).get("/api/integrations/facebook/pages").set(auth(shopB));
  assert.equal(other.body.code, "SESSION_EXPIRED");
});

test("Facebook: cancelling the dialog and missing permissions come back as clear results", async () => {
  fakeFacebookLogin({ permissions: ["pages_show_list"] });
  let state = (await startLogin(shopA, "facebook")).searchParams.get("state");
  const cancelled = resultOf(await callback("facebook", { error: "access_denied", error_reason: "user_denied", state }));
  assert.equal(cancelled.result, "cancelled");

  state = (await startLogin(shopA, "facebook")).searchParams.get("state");
  const missing = resultOf(await callback("facebook", { code: "c", state }));
  assert.equal(missing.code, "MISSING_PERMISSIONS");
  assert.match(missing.message, /pages_messaging/);
});

// ---------- Instagram Login ----------

function fakeInstagramLogin(accountType = "BUSINESS") {
  const calls = { subscribed: 0 };
  fake(graph, "instagramToken", async () => ({ accessToken: "ig-long-token", expiresIn: 60 * 24 * 3600, permissions: ["instagram_business_basic", "instagram_business_manage_messages"] }));
  fake(graph, "getInstagramAccount", async () => ({ user_id: "17841400000000001", username: "asha.kurtis", name: "Asha Kurtis", account_type: accountType }));
  fake(graph, "subscribeInstagram", async () => (calls.subscribed += 1));
  return calls;
}

test("Instagram: a professional account connects with its token expiry recorded", async () => {
  const calls = fakeInstagramLogin();
  const url = await startLogin(shopA, "instagram");
  assert.equal(url.hostname, "www.instagram.com");
  const back = resultOf(await callback("instagram", { code: "ig-code", state: url.searchParams.get("state") }));
  assert.equal(back.result, "connected");
  assert.equal(calls.subscribed, 1);

  const { body } = await request(app).get("/api/integrations").set(auth(shopA));
  const instagram = body.data.channels.find((c) => c.platform === "instagram");
  assert.equal(instagram.account.username, "asha.kurtis");
  assert.ok(new Date(instagram.tokenExpiresAt) > new Date(Date.now() + 59 * 24 * 3600 * 1000));
  assert.match((await rawConfig(shopA.user.id, "instagramConfig")).accessToken, /^enc:v1:/);
});

test("Instagram: personal accounts are refused", async () => {
  fakeInstagramLogin("PERSONAL");
  const state = (await startLogin(shopA, "instagram")).searchParams.get("state");
  const back = resultOf(await callback("instagram", { code: "ig-code", state }));
  assert.equal(back.code, "UNSUPPORTED_ACCOUNT");
  assert.equal((await User.findById(shopA.user.id)).instagramConfig.isConnected, false);
});

test("Instagram webhooks signed with the Instagram app secret are accepted", async () => {
  fakeInstagramLogin();
  const state = (await startLogin(shopA, "instagram")).searchParams.get("state");
  await callback("instagram", { code: "c", state });
  fake(require("../src/utils/instagram.api"), "getUserProfile", async () => ({ name: "Ravi", profile_pic: "https://x/r.jpg" }));

  const body = {
    object: "instagram",
    entry: [{ id: "17841400000000001", messaging: [{ sender: { id: "IGSID-1" }, recipient: { id: "17841400000000001" }, timestamp: Date.now(), message: { mid: "ig.mid.1", text: "Price?" } }] }],
  };
  const res = await postWebhook(app, "/api/instagram/webhook", body, sign(JSON.stringify(body), "test-ig-secret"));
  assert.equal(res.status, 200);
  const customer = await Customer.findOne({ platformId: "IGSID-1" });
  assert.equal(String(customer.userId), String(shopA.user.id));
  assert.equal(customer.name, "Ravi");
  assert.equal(customer.profilePicture, "https://x/r.jpg");
});

test("the Instagram refresh job renews tokens close to expiry", async () => {
  const user = await User.findById(shopA.user.id);
  user.instagramConfig = { isConnected: true, authType: "instagram_login", businessAccountId: "1784", accessToken: "old", tokenExpiresAt: new Date(Date.now() + 3 * 24 * 3600 * 1000) };
  await user.save();
  fake(graph, "refreshInstagramToken", async (token) => {
    assert.equal(token, "old");
    return { access_token: "renewed", expires_in: 60 * 24 * 3600 };
  });
  const { refreshInstagramTokens } = require("../src/integrations/jobs");
  assert.deepEqual(await refreshInstagramTokens(), { checked: 1, refreshed: 1, failed: 0 });
  const after = await User.findById(shopA.user.id);
  assert.equal(after.instagramConfig.accessToken, "renewed");
  assert.ok(after.instagramConfig.tokenExpiresAt > new Date(Date.now() + 59 * 24 * 3600 * 1000));
});

// ---------- Disconnect, legacy endpoints, health ----------

test("disconnecting unsubscribes the webhooks and forgets the token", async () => {
  fakeWhatsAppSignup();
  await embeddedSignup(shopA);
  let unsubscribed = null;
  fake(graph, "unsubscribeWaba", async (wabaId, token) => (unsubscribed = { wabaId, token }));

  const res = await request(app).post("/api/integrations/whatsapp/disconnect").set(auth(shopA));
  assert.equal(res.body.data.status, "disconnected");
  assert.deepEqual(unsubscribed, { wabaId: "9990001", token: "wa-system-user-token" });
  const raw = await rawConfig(shopA.user.id, "whatsappConfig");
  assert.equal(raw.accessToken, undefined);
  assert.equal(raw.phoneNumberId, undefined);
});

test("the old paste-a-token endpoints are switched off", async () => {
  for (const [method, path] of [
    ["post", "/api/whatsapp/connect"],
    ["post", "/api/instagram/connect"],
    ["post", "/api/facebook/connect"],
    ["put", "/api/users/instagram-config"],
  ]) {
    const res = await request(app)[method](path).set(auth(shopA)).send({ businessAccountId: "1784", accessToken: "x", username: "x" });
    assert.equal(res.status, 410, path);
  }
});

test("Meta rejecting the token flags the channel for reconnection", async () => {
  fakeWhatsAppSignup();
  await embeddedSignup(shopA);
  const { ChannelError } = require("../src/utils/meta");
  fake(whatsappApi, "sendMessage", async () => {
    throw new ChannelError("190", "Error validating access token: Session has expired");
  });
  const customer = await Customer.create({ userId: shopA.user.id, name: "C", platform: "whatsapp", platformId: "919800000001" });
  await Message.create({ userId: shopA.user.id, customerId: customer._id, platform: "whatsapp", direction: "incoming", content: { text: "hi" }, status: "received" });

  const sent = await request(app).post("/api/messages/send").set(auth(shopA)).send({ customerId: customer._id, content: { text: "Hello" } });
  assert.equal(sent.body.data.status, "failed");
  await new Promise((resolve) => setTimeout(resolve, 50)); // health is recorded in the background

  const { body } = await request(app).get("/api/integrations").set(auth(shopA));
  const whatsapp = body.data.channels.find((c) => c.platform === "whatsapp");
  assert.equal(whatsapp.status, "action_required");
  assert.match(whatsapp.lastError.message, /Reconnect/);
});

// ---------- Messaging window and templates ----------

async function connectWhatsAppDirectly(shop) {
  const user = await User.findById(shop.user.id);
  user.whatsappConfig = { isConnected: true, phoneNumberId: "5550001", businessAccountId: "9990001", accessToken: "token", authType: "embedded_signup", status: "connected" };
  await user.save();
}

test("outside the 24-hour window a reply is refused without calling Meta, but a template goes out", async () => {
  await connectWhatsAppDirectly(shopA);
  const customer = await Customer.create({ userId: shopA.user.id, name: "Old", platform: "whatsapp", platformId: "919800000002" });
  await Message.create({
    userId: shopA.user.id, customerId: customer._id, platform: "whatsapp", direction: "incoming",
    content: { text: "hi" }, status: "received", createdAt: new Date(Date.now() - 30 * 3600 * 1000),
  });
  let metaCalls = 0;
  fake(whatsappApi, "sendMessage", async () => (metaCalls += 1));
  let templateSent;
  fake(whatsappApi, "sendTemplate", async (phoneNumberId, token, to, template) => {
    templateSent = { to, template };
    return { messages: [{ id: "wamid.TPL" }] };
  });

  const reply = await request(app).post("/api/messages/send").set(auth(shopA)).send({ customerId: customer._id, content: { text: "Still there?" } });
  assert.equal(reply.body.data.status, "failed");
  assert.equal(reply.body.data.errorDetails.code, "OUTSIDE_WINDOW");
  assert.equal(metaCalls, 0);

  const conversation = await Conversation.findOne({ customerId: customer._id });
  const window = await request(app).get(`/api/conversations/${conversation._id}/window`).set(auth(shopA));
  assert.equal(window.body.data.open, false);
  assert.equal(window.body.data.templatesOnly, true);

  const template = await request(app)
    .post("/api/messages/send")
    .set(auth(shopA))
    .send({ customerId: customer._id, type: "template", content: { text: "Hi Old, your order is ready", template: { name: "order_ready", language: "en", params: ["Old"] } } });
  assert.equal(template.body.data.status, "sent");
  assert.equal(templateSent.to, "919800000002");
  assert.deepEqual(templateSent.template, {
    name: "order_ready",
    language: { code: "en" },
    components: [{ type: "body", parameters: [{ type: "text", text: "Old" }] }],
  });

  // Shop B can't read shop A's chat window
  const other = await request(app).get(`/api/conversations/${conversation._id}/window`).set(auth(shopB));
  assert.equal(other.status, 404);
});

test("Messenger replies are tagged HUMAN_AGENT within 7 days only when enabled", async () => {
  const user = await User.findById(shopA.user.id);
  user.facebookConfig = { isConnected: true, pageId: "4440001", accessToken: "page-token", status: "connected" };
  await user.save();
  const customer = await Customer.create({ userId: shopA.user.id, name: "M", platform: "facebook", platformId: "PSID-1" });
  await Message.create({
    userId: shopA.user.id, customerId: customer._id, platform: "facebook", direction: "incoming",
    content: { text: "hi" }, status: "received", createdAt: new Date(Date.now() - 3 * 24 * 3600 * 1000),
  });
  let options;
  fake(facebookApi, "sendTextMessage", async (token, to, text, opts) => {
    options = opts;
    return { message_id: "m_1" };
  });
  const send = () => request(app).post("/api/messages/send").set(auth(shopA)).send({ customerId: customer._id, content: { text: "Update" } });

  assert.equal((await send()).body.data.errorDetails.code, "OUTSIDE_WINDOW");
  process.env.META_HUMAN_AGENT_TAG = "true";
  try {
    assert.equal((await send()).body.data.status, "sent");
    assert.deepEqual(options, { tag: "HUMAN_AGENT" });
  } finally {
    delete process.env.META_HUMAN_AGENT_TAG;
  }
});

test("templates list only approved ones and flags those the inbox can't fill in", async () => {
  await connectWhatsAppDirectly(shopA);
  fake(graph, "listTemplates", async (wabaId) => {
    assert.equal(wabaId, "9990001");
    return [
      { name: "order_ready", language: "en", category: "UTILITY", components: [{ type: "BODY", text: "Hi {{1}}, order {{2}} is ready" }] },
      { name: "new_arrivals", language: "en", category: "MARKETING", components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "New!" }] },
    ];
  });
  const res = await request(app).get("/api/integrations/whatsapp/templates").set(auth(shopA));
  assert.deepEqual(
    res.body.data.map((t) => [t.name, t.variables, t.supported]),
    [["order_ready", 2, true], ["new_arrivals", 0, false]]
  );
});

// ---------- Team assignment isolation ----------

test("a chat can only be assigned to someone on the shop's own team", async () => {
  const customer = await Customer.create({ userId: shopA.user.id, name: "C", platform: "whatsapp", platformId: "919800000003" });
  const conversation = await Conversation.create({ userId: shopA.user.id, customerId: customer._id, platform: "whatsapp" });

  const team = await request(app).get("/api/conversations/team").set(auth(shopA));
  assert.deepEqual(team.body.data.map((m) => String(m._id)), [String(shopA.user.id)]);

  const foreign = await request(app).put(`/api/conversations/${conversation._id}/assign`).set(auth(shopA)).send({ assignedTo: shopB.user.id });
  assert.equal(foreign.status, 400);
  assert.doesNotMatch(JSON.stringify(foreign.body), new RegExp(shopB.user.email || "@example.com"));

  const own = await request(app).put(`/api/conversations/${conversation._id}/assign`).set(auth(shopA)).send({ assignedTo: shopA.user.id });
  assert.equal(own.status, 200);
  assert.equal(String(own.body.data.assignedTo._id), String(shopA.user.id));
});
