const axios = require("axios");
const { GRAPH_API_URL, toMetaError, ChannelError } = require("../utils/meta");

// Converzi's own WhatsApp number (the "Business Assistant" number), through
// the WhatsApp Cloud API. Credentials come only from the environment; the
// token never reaches the browser and is never logged (toMetaError drops
// request details).

const config = () => ({
  phoneNumberId: process.env.BUSINESS_ASSISTANT_PHONE_NUMBER_ID || "",
  accessToken: process.env.BUSINESS_ASSISTANT_ACCESS_TOKEN || "",
  wabaId: process.env.BUSINESS_ASSISTANT_WABA_ID || "",
  displayNumber: process.env.BUSINESS_ASSISTANT_DISPLAY_NUMBER || "",
  otpTemplate: process.env.BUSINESS_ASSISTANT_OTP_TEMPLATE || "",
  otpTemplateLanguage: process.env.BUSINESS_ASSISTANT_OTP_TEMPLATE_LANG || "en",
});

const configured = () => Boolean(config().phoneNumberId && config().accessToken);

// What can be received, and how big (WhatsApp's own limits are higher; these
// keep AI calls fast and cheap)
const ALLOWED_MEDIA = {
  image: { types: ["image/jpeg", "image/png", "image/webp"], maxBytes: 5 * 1024 * 1024 },
  // Supplier bills sent as a file: PDF, or a photo sent as a document
  document: { types: ["application/pdf", "image/jpeg", "image/png", "image/webp"], maxBytes: Math.max(1, Number(process.env.PURCHASE_MAX_FILE_MB) || 10) * 1024 * 1024 },
  audio: { types: ["audio/ogg", "audio/mpeg", "audio/mp4", "audio/aac", "audio/amr", "audio/wav", "audio/webm"], maxBytes: 16 * 1024 * 1024 },
};

function requireConfig() {
  if (!configured()) {
    throw new ChannelError("ASSISTANT_NOT_CONFIGURED", "The WhatsApp Assistant number isn't set up on this server.");
  }
  return config();
}

const headers = (token) => ({ Authorization: `Bearer ${token}` });

async function post(body) {
  const { phoneNumberId, accessToken } = requireConfig();
  try {
    const response = await axios.post(`${GRAPH_API_URL}/${phoneNumberId}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", ...body }, {
      headers: headers(accessToken),
      timeout: 15000,
    });
    return response.data;
  } catch (error) {
    throw toMetaError(error, "WhatsApp message could not be sent");
  }
}

// WhatsApp text bodies are limited to 4096 characters
const clip = (text, max = 4096) => (String(text).length > max ? `${String(text).slice(0, max - 1)}…` : String(text));

const sendText = (to, text) => post({ to, type: "text", text: { body: clip(text), preview_url: false } });

// A question with up to three reply buttons ({ id, title } — title ≤ 20 chars)
const sendButtons = (to, text, buttons) =>
  post({
    to,
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: clip(text, 1024) },
      action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.title.slice(0, 20) } })) },
    },
  });

// A pick-one list (up to 10 rows: { id, title ≤ 24, description ≤ 72 })
const sendList = (to, text, buttonLabel, rows) =>
  post({
    to,
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: clip(text, 4096) },
      action: {
        button: String(buttonLabel).slice(0, 20),
        sections: [{ title: "Options", rows: rows.slice(0, 10).map((r) => ({ id: r.id, title: r.title.slice(0, 24), ...(r.description && { description: r.description.slice(0, 72) }) })) }],
      },
    },
  });

// Upload a file to WhatsApp, then send it as a document (no public URL needed)
async function sendDocument(to, buffer, fileName, caption) {
  const { phoneNumberId, accessToken } = requireConfig();
  let mediaId;
  try {
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", "application/pdf");
    form.append("file", new Blob([buffer], { type: "application/pdf" }), fileName);
    const response = await axios.post(`${GRAPH_API_URL}/${phoneNumberId}/media`, form, { headers: headers(accessToken), timeout: 30000 });
    mediaId = response.data.id;
  } catch (error) {
    throw toMetaError(error, "Could not upload the PDF to WhatsApp");
  }
  return post({ to, type: "document", document: { id: mediaId, filename: fileName, ...(caption && { caption: clip(caption, 1024) }) } });
}

// OTP through an approved "authentication" template (business-initiated
// messages need a template). Authentication templates take the code as the
// body variable and again for the copy-code button.
function sendOtp(to, code) {
  const { otpTemplate, otpTemplateLanguage } = requireConfig();
  if (!otpTemplate) {
    throw new ChannelError("OTP_TEMPLATE_MISSING", "The OTP template isn't set up on this server (BUSINESS_ASSISTANT_OTP_TEMPLATE).");
  }
  return post({
    to,
    type: "template",
    template: {
      name: otpTemplate,
      language: { code: otpTemplateLanguage },
      components: [
        { type: "body", parameters: [{ type: "text", text: code }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
      ],
    },
  });
}

// Mark an incoming message read (blue ticks) and show "typing…" while the
// assistant works. Best effort.
async function markRead(messageId) {
  try {
    await post({ status: "read", message_id: messageId, typing_indicator: { type: "text" } });
  } catch {
    // not worth failing a request over
  }
}

/**
 * Download an incoming image or voice note. Checks the type and size Meta
 * reports before downloading, and the real size while downloading.
 * Resolves to { buffer, mimeType } or throws a ChannelError.
 */
async function downloadMedia(mediaId, kind) {
  const { accessToken } = requireConfig();
  const rules = ALLOWED_MEDIA[kind];
  if (!rules) throw new ChannelError("UNSUPPORTED_MEDIA", "This kind of file isn't supported.");

  let meta;
  try {
    meta = (await axios.get(`${GRAPH_API_URL}/${encodeURIComponent(mediaId)}`, { headers: headers(accessToken), timeout: 10000 })).data;
  } catch (error) {
    throw toMetaError(error, "Could not read the file from WhatsApp");
  }
  const mimeType = String(meta.mime_type || "").split(";")[0].trim().toLowerCase();
  if (!rules.types.includes(mimeType)) throw new ChannelError("UNSUPPORTED_MEDIA", `Files of type ${mimeType || "unknown"} aren't supported.`);
  if (meta.file_size && Number(meta.file_size) > rules.maxBytes) throw new ChannelError("MEDIA_TOO_LARGE", "This file is too large.");
  // Only ever download from Meta's own CDN (WhatsApp media is served from
  // lookaside.fbsbx.com)
  if (!/^https:\/\/([a-z0-9-]+\.)*(fbcdn\.net|fbsbx\.com|facebook\.com|whatsapp\.net)\//i.test(String(meta.url || ""))) {
    throw new ChannelError("UNTRUSTED_MEDIA_URL", "Unexpected media location.");
  }

  try {
    const response = await axios.get(meta.url, {
      headers: headers(accessToken),
      responseType: "arraybuffer",
      timeout: 20000,
      maxContentLength: rules.maxBytes,
      maxRedirects: 2,
    });
    return { buffer: Buffer.from(response.data), mimeType };
  } catch (error) {
    if (error.code === "ERR_BAD_RESPONSE" || /maxContentLength/i.test(error.message)) throw new ChannelError("MEDIA_TOO_LARGE", "This file is too large.");
    throw toMetaError(error, "Could not download the file from WhatsApp");
  }
}

module.exports = { config, configured, ALLOWED_MEDIA, sendText, sendButtons, sendList, sendDocument, sendOtp, markRead, downloadMedia };
