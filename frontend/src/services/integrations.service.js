import api from "./api.service";

// Settings → Integrations (/api/integrations). The server holds every token;
// these calls only ever carry one-time codes and account IDs.
const integrationsService = {
  status: () => api.get("/integrations"),
  config: () => api.get("/integrations/config"),

  // WhatsApp Embedded Signup result: { code, wabaId, phoneNumberId, businessId, coexistence }
  connectWhatsApp: (result) => api.post("/integrations/whatsapp/embedded-signup", result),

  // Facebook / Instagram: the URL of Meta's login dialog
  authorizeUrl: (platform) => api.post(`/integrations/${platform}/authorize`),

  facebookPages: () => api.get("/integrations/facebook/pages"),
  connectFacebookPage: (pageId) => api.post(`/integrations/facebook/pages/${pageId}`),

  check: (platform) => api.post(`/integrations/${platform}/check`),
  disconnect: (platform) => api.post(`/integrations/${platform}/disconnect`),

  whatsappTemplates: () => api.get("/integrations/whatsapp/templates"),
};

export default integrationsService;
