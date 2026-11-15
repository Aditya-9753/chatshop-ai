const whatsappApi = require("../utils/whatsapp.api");
const instagramApi = require("../utils/instagram.api");
const facebookApi = require("../utils/facebook.api");
const { ChannelError, toPublicMediaUrl } = require("../utils/meta");
const { windowFor, closedReason } = require("./messagingWindow");
const health = require("../integrations/health");
const { IG_GRAPH } = require("../integrations/metaGraph");

const MEDIA_TYPES = ["image", "video", "audio", "document", "sticker"];

const PLATFORM_NAMES = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
};

// Meta's own errors carry numeric codes; ours (NOT_CONNECTED, OUTSIDE_WINDOW...)
// are words and say nothing about the connection's health
const isMetaError = (error) => error instanceof ChannelError && /^\d+$/.test(String(error.code || ""));

// One entry point for delivering an outgoing message to the customer's
// platform. Resolves to { platformMessageId } or throws a ChannelError.
// Checks run in this order: connected → messaging window → send.
class ChannelService {
  async send(platform, user, customer, message) {
    const senders = {
      whatsapp: this.sendWhatsApp,
      instagram: this.sendInstagram,
      facebook: this.sendFacebook,
    };
    const sender = senders[platform];
    if (!sender) throw new ChannelError("UNKNOWN_PLATFORM", `Unknown platform "${platform}"`);

    try {
      const result = await sender.call(this, user, customer, message);
      health.recordSuccess(user._id, platform);
      return result;
    } catch (error) {
      if (isMetaError(error)) health.recordError(user._id, platform, error);
      throw error;
    }
  }

  requireConnected(config, platform) {
    if (!config?.isConnected || !config.accessToken) {
      throw new ChannelError(
        "NOT_CONNECTED",
        `${PLATFORM_NAMES[platform]} is not connected. Connect it in Settings → Integrations.`
      );
    }
  }

  // Free-form messages need an open window; WhatsApp templates don't
  async requireWindow(user, customer, platform) {
    const window = await windowFor(user._id, customer._id, platform);
    if (!window.open) throw new ChannelError("OUTSIDE_WINDOW", closedReason(platform));
    return window;
  }

  // Text to send with the message (caption for media, body for text)
  textOf(message) {
    return message.content?.text || message.content?.caption || "";
  }

  async sendWhatsApp(user, customer, message) {
    const config = user.whatsappConfig;
    this.requireConnected(config, "whatsapp");

    if (!config.phoneNumberId) {
      throw new ChannelError(
        "MISSING_PHONE_NUMBER_ID",
        "WhatsApp phone number ID is missing. Reconnect WhatsApp in Settings → Integrations."
      );
    }

    const to = customer.platformId || customer.phone;
    if (!to) {
      throw new ChannelError("NO_RECIPIENT", "This customer has no WhatsApp number.");
    }

    // Approved templates may start a conversation at any time
    if (message.type === "template") {
      const template = message.content?.template;
      if (!template?.name || !template.language) {
        throw new ChannelError("INVALID_TEMPLATE", "Pick an approved template to send.");
      }
      const params = template.params || [];
      const response = await whatsappApi.sendTemplate(config.phoneNumberId, config.accessToken, to, {
        name: template.name,
        language: { code: template.language },
        ...(params.length && {
          components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text: String(text) })) }],
        }),
      });
      return { platformMessageId: response.messages?.[0]?.id };
    }

    await this.requireWindow(user, customer, "whatsapp");

    const isMedia = MEDIA_TYPES.includes(message.type) && message.content?.mediaUrl;
    const location = message.content?.location;
    const type = isMedia
      ? message.type
      : message.type === "location" && location?.latitude != null
        ? "location"
        : "text";

    const response = await whatsappApi.sendMessage({
      phoneNumberId: config.phoneNumberId,
      accessToken: config.accessToken,
      to,
      type,
      message: this.textOf(message),
      mediaUrl: isMedia ? toPublicMediaUrl(message.content.mediaUrl) : undefined,
      fileName: message.content?.fileName,
      location,
    });

    return { platformMessageId: response.messages?.[0]?.id };
  }

  async sendInstagram(user, customer, message) {
    const config = user.instagramConfig;
    this.requireConnected(config, "instagram");
    if (message.type === "template") {
      throw new ChannelError("UNSUPPORTED_TYPE", "Templates are only available on WhatsApp.");
    }

    if (!customer.platformId) {
      throw new ChannelError("NO_RECIPIENT", "This customer has no Instagram ID.");
    }

    const { tag } = await this.requireWindow(user, customer, "instagram");
    // Accounts connected with Instagram Login use graph.instagram.com;
    // older Page-linked connections keep using graph.facebook.com
    const options = {
      ...(config.authType === "instagram_login" && { baseUrl: IG_GRAPH }),
      ...(tag && { tag }),
    };

    const isMedia = MEDIA_TYPES.includes(message.type) && message.content?.mediaUrl;
    if (isMedia && message.type === "sticker") {
      throw new ChannelError("UNSUPPORTED_TYPE", "Instagram doesn't accept stickers. Send an image instead.");
    }
    const response = isMedia
      ? await instagramApi.sendMediaMessage(
          config.accessToken,
          customer.platformId,
          toPublicMediaUrl(message.content.mediaUrl),
          message.type === "document" ? "file" : message.type,
          options
        )
      : await instagramApi.sendMessage({
          accessToken: config.accessToken,
          recipientId: customer.platformId,
          message: this.textOf(message),
          ...options,
        });

    return { platformMessageId: response.message_id };
  }

  async sendFacebook(user, customer, message) {
    const config = user.facebookConfig;
    this.requireConnected(config, "facebook");
    if (message.type === "template") {
      throw new ChannelError("UNSUPPORTED_TYPE", "Templates are only available on WhatsApp.");
    }

    if (!customer.platformId) {
      throw new ChannelError("NO_RECIPIENT", "This customer has no Messenger ID.");
    }

    const { tag } = await this.requireWindow(user, customer, "facebook");

    const response = MEDIA_TYPES.includes(message.type) && message.content?.mediaUrl
      ? await facebookApi.sendMediaMessage(
          config.accessToken,
          customer.platformId,
          message.type,
          toPublicMediaUrl(message.content.mediaUrl),
          { tag }
        )
      : await facebookApi.sendTextMessage(
          config.accessToken,
          customer.platformId,
          this.textOf(message),
          { tag }
        );

    return { platformMessageId: response.message_id };
  }
}

module.exports = new ChannelService();
