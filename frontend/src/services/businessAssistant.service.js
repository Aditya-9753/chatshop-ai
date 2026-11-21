import api from "./api.service";

// WhatsApp AI Business Assistant (/api/business-assistant): the shop owner
// links their own WhatsApp number and runs the shop by messaging ChatShop.
// Separate from the customer inbox and Settings → Integrations.
const businessAssistantService = {
  status: () => api.get("/business-assistant"),
  requestOtp: (phone) => api.post("/business-assistant/link/request-otp", { phone }),
  verifyOtp: (code) => api.post("/business-assistant/link/verify", { code }),
  unlink: () => api.post("/business-assistant/unlink"),
  updateSettings: (settings) => api.put("/business-assistant/settings", settings),
  activity: (before) => api.get("/business-assistant/activity", { params: { limit: 30, ...(before && { before }) } }),
  audit: () => api.get("/business-assistant/audit"),
};

export default businessAssistantService;
