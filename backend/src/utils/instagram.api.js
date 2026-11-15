const axios = require("axios");

const { GRAPH_API_URL: INSTAGRAM_API_URL, toMetaError } = require("./meta");

class InstagramAPI {
  // Send message via Instagram Graph API
  // baseUrl: graph.instagram.com for accounts connected with Instagram Login,
  // graph.facebook.com (default) for older Page-linked connections.
  // tag: "HUMAN_AGENT" to reply after the 24-hour window (see messagingWindow).
  async sendMessage(data) {
    const { accessToken, recipientId, message, baseUrl = INSTAGRAM_API_URL, tag } = data;

    try {
      const response = await axios.post(
        `${baseUrl}/me/messages`,
        {
          recipient: { id: recipientId },
          message: { text: message },
          ...(tag && { messaging_type: "MESSAGE_TAG", tag }),
        },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
        }
      );

      return response.data;
    } catch (error) {
      console.error(
        "Instagram API send message error:",
        error.response?.data || error.message
      );
      throw toMetaError(error, "Failed to send Instagram message");
    }
  }

  // Send media message
  async sendMediaMessage(
    accessToken,
    recipientId,
    mediaUrl,
    mediaType = "image",
    { baseUrl = INSTAGRAM_API_URL, tag } = {}
  ) {
    try {
      const messageData = {
        recipient: { id: recipientId },
        message: {
          attachment: {
            type: mediaType,
            payload: {
              url: mediaUrl,
            },
          },
        },
        ...(tag && { messaging_type: "MESSAGE_TAG", tag }),
      };

      const response = await axios.post(
        `${baseUrl}/me/messages`,
        messageData,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
        }
      );

      return response.data;
    } catch (error) {
      console.error(
        "Instagram API send media error:",
        error.response?.data || error.message
      );
      throw toMetaError(error, "Failed to send media message");
    }
  }

  // Get user profile
  async getUserProfile(userId, accessToken, { baseUrl = INSTAGRAM_API_URL, fields = "id,username,name,profile_picture_url" } = {}) {
    try {
      const response = await axios.get(`${baseUrl}/${userId}`, {
        params: { fields },
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });

      return response.data;
    } catch (error) {
      console.error(
        "Instagram API get profile error:",
        error.response?.data || error.message
      );
      throw new Error("Failed to get user profile");
    }
  }

  // Mark message as seen
  async markAsSeen(accessToken, messageId) {
    try {
      const response = await axios.post(
        `${INSTAGRAM_API_URL}/me/messages`,
        {
          recipient: { id: messageId },
          sender_action: "mark_seen",
        },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
        }
      );

      return response.data;
    } catch (error) {
      console.error(
        "Instagram API mark as seen error:",
        error.response?.data || error.message
      );
      throw new Error("Failed to mark message as seen");
    }
  }
}

module.exports = new InstagramAPI();
