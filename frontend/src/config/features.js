// Parts of the dashboard switched on per deployment (Vite env, read at build time).
// Phase 1 ships without the customer chat inbox: set VITE_FEATURE_INBOX=true
// to bring back Messages, chat notifications and the inbox cards.
export const FEATURES = {
  inbox: import.meta.env.VITE_FEATURE_INBOX === "true",
  // Shop EMI (installments): menu, New bill option, EMI rules. Off for launch;
  // VITE_FEATURE_EMI=true brings it back. Existing EMI contracts keep running.
  emi: import.meta.env.VITE_FEATURE_EMI === "true",
  // Approvals page (staff requests waiting for the owner). Off for launch.
  approvals: import.meta.env.VITE_FEATURE_APPROVALS === "true",
};
