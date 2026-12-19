const axios = require("axios");
const Customer = require("../models/Customer.model");
const Order = require("../models/Order.model");
const User = require("../models/User.model");
const Message = require("../models/Message.model");
const conversationService = require("./conversation.service");
const { windowFor } = require("./messagingWindow");
const { GRAPH_API_URL, toMetaError } = require("../utils/meta");

// Send a bill PDF to the customer, from the shop's own WhatsApp number (the
// one connected in Settings → Integrations, the same chat the customer sees).
//
// WhatsApp rules (Cloud API):
//  - inside the 24-hour customer service window (the customer wrote in the
//    last 24 hours) any message may be sent: the PDF goes as a document
//  - outside it only an approved template may be sent: the PDF goes as the
//    document header of the shop's bill template (WHATSAPP_BILL_TEMPLATE),
//    which every shop must have approved in its own WhatsApp account:
//      category UTILITY, header DOCUMENT, body with 4 variables:
//      {{1}} customer name, {{2}} shop name, {{3}} bill number, {{4}} amount
//
// The PDF is uploaded to WhatsApp (media id), never put at a public URL.
// planDelivery() only checks; deliver() sends and records the message in the
// shop's inbox.

class DeliveryError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const template = () => ({
  name: process.env.WHATSAPP_BILL_TEMPLATE || "",
  language: process.env.WHATSAPP_BILL_TEMPLATE_LANG || "en",
});

const rupeesText = (n) => `Rs. ${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0)}`;

/**
 * Can the shop message this customer on WhatsApp right now, and how? Shared
 * by bills and udhaar reminders. templateName: the approved template to use
 * outside the 24-hour window (empty = none set up).
 * Returns { ok, mode: "SESSION" | "TEMPLATE", to, problem?, code? }
 */
async function shopChannel(userId, { customer, user, templateName }) {
  const config = user?.whatsappConfig;
  if (!config?.isConnected || !config.accessToken || !config.phoneNumberId) {
    return { ok: false, code: "NOT_CONNECTED", problem: "Dukaan ka WhatsApp Business number Converzi se connect nahi hai, isliye Converzi customer ko seedha nahi bhej sakta." };
  }
  if (customer.isBlocked) return { ok: false, code: "BLOCKED", problem: `${customer.name} blocked hain.` };
  const to = String(customer.platform === "whatsapp" && customer.platformId ? customer.platformId : customer.phone || "").replace(/\D/g, "");
  if (to.length < 10) return { ok: false, code: "NO_NUMBER", problem: `${customer.name} ka WhatsApp number saved nahi hai.` };

  const window = await windowFor(userId, customer._id, "whatsapp");
  if (window.open) return { ok: true, mode: "SESSION", to, closesAt: window.closesAt };
  if (!templateName) {
    return { ok: false, code: "NO_TEMPLATE", problem: `${customer.name} ne pichhle 24 ghante mein message nahi kiya, isliye WhatsApp sirf approved template bhejne deta hai, aur iska template set up nahi hai.` };
  }
  return { ok: true, mode: "TEMPLATE", to, template: templateName };
}

/** Can this bill be sent to its customer on WhatsApp right now, and how? */
async function planDelivery(userId, { order, customer, user }) {
  const plan = await shopChannel(userId, { customer, user, templateName: template().name });
  if (plan.code === "NO_TEMPLATE") plan.problem += " Customer ke message karne ke baad bhej sakte hain, ya PDF aapko bhej deta hoon, aap forward kar dijiye.";
  return { ...plan, orderId: String(order._id) };
}

// Put a message the shop sent into its inbox, in the customer's chat
async function recordOutgoing(userId, customer, { type, content, platformMessageId }) {
  const conversation = await conversationService.getOrCreateConversation(userId, customer._id, "whatsapp");
  const message = await Message.create({
    userId,
    customerId: customer._id,
    conversationId: conversation._id,
    platform: "whatsapp",
    direction: "outgoing",
    type,
    content,
    status: "sent",
    metadata: { platformMessageId, timestamp: new Date() },
  });
  await conversationService.updateLastMessage(conversation._id, { content, type, direction: "outgoing" }).catch(() => {});
  return message;
}

async function uploadPdf(config, buffer, fileName) {
  try {
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", "application/pdf");
    form.append("file", new Blob([buffer], { type: "application/pdf" }), fileName);
    const response = await axios.post(`${GRAPH_API_URL}/${config.phoneNumberId}/media`, form, { headers: { Authorization: `Bearer ${config.accessToken}` }, timeout: 30000 });
    return response.data.id;
  } catch (error) {
    throw toMetaError(error, "Could not upload the bill PDF to WhatsApp");
  }
}

async function postMessage(config, body) {
  try {
    const response = await axios.post(
      `${GRAPH_API_URL}/${config.phoneNumberId}/messages`,
      { messaging_product: "whatsapp", recipient_type: "individual", ...body },
      { headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" }, timeout: 15000 }
    );
    return response.data;
  } catch (error) {
    throw toMetaError(error, "WhatsApp could not send the bill");
  }
}

/**
 * Send one order's bill PDF to its customer. pdfFor(order, shop) builds the
 * PDF (the same one the owner gets; no purchase cost in it).
 * Returns { mode, messageId, to }.
 */
async function deliver(userId, orderId, { pdfFor, shop }) {
  const [user, order] = await Promise.all([User.findById(userId), Order.findOne({ _id: orderId, userId }).populate("customerId", "name phone")]);
  if (!order) throw new DeliveryError("NOT_FOUND", "Bill nahi mila.");
  const customer = await Customer.findOne({ _id: order.customerId?._id || order.customerId, userId });
  if (!customer) throw new DeliveryError("NOT_FOUND", "Is bill ka customer nahi mila.");

  // The window may have closed since the owner saw the summary: check again
  const plan = await planDelivery(userId, { order, customer, user });
  if (!plan.ok) throw new DeliveryError(plan.code, plan.problem);

  const config = user.whatsappConfig;
  const fileName = `bill-${order.orderNumber}.pdf`;
  const mediaId = await uploadPdf(config, await pdfFor(order, shop), fileName);
  const shopName = shop?.name || "Shop";
  const caption = `${shopName}: bill ${order.orderNumber}, total ${rupeesText(order.total)}. Dhanyavaad!`;

  let response;
  let content;
  if (plan.mode === "SESSION") {
    response = await postMessage(config, { to: plan.to, type: "document", document: { id: mediaId, filename: fileName, caption } });
    content = { text: caption, caption, fileName, mimeType: "application/pdf", mediaId };
  } else {
    const t = template();
    const params = [customer.name, shopName, order.orderNumber, rupeesText(order.total)].map((p) => String(p).slice(0, 60));
    response = await postMessage(config, {
      to: plan.to,
      type: "template",
      template: {
        name: t.name,
        language: { code: t.language },
        components: [
          { type: "header", parameters: [{ type: "document", document: { id: mediaId, filename: fileName } }] },
          { type: "body", parameters: params.map((text) => ({ type: "text", text })) },
        ],
      },
    });
    content = { text: caption, fileName, mimeType: "application/pdf", mediaId, template: { name: t.name, language: t.language, params } };
  }

  const message = await recordOutgoing(userId, customer, { type: plan.mode === "SESSION" ? "document" : "template", content, platformMessageId: response?.messages?.[0]?.id });
  return { mode: plan.mode, messageId: String(message._id), to: plan.to };
}

module.exports = { planDelivery, deliver, DeliveryError, template, shopChannel, postMessage, recordOutgoing };
