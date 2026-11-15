// Browser side of Meta sign-in.
//
// WhatsApp uses Embedded Signup: Meta's JS SDK opens a popup where the shop
// picks (or creates) a WhatsApp Business Account and phone number. The SDK
// hands back a one-time code, and Meta separately posts the chosen account
// IDs to this window as a "WA_EMBEDDED_SIGNUP" message. Both go to our
// server, which exchanges the code and re-checks the IDs with Meta.
//
// Facebook and Instagram use a plain OAuth redirect in a popup: our server
// builds the URL (with a signed, one-time state) and handles the callback;
// the callback page then reports back with a postMessage (see
// pages/IntegrationCallback.jsx).

const SDK_URL = "https://connect.facebook.net/en_US/sdk.js";
const META_ORIGINS = ["https://www.facebook.com", "https://web.facebook.com"];
export const CALLBACK_MESSAGE = "chatshop:meta-oauth";

let sdkPromise = null;

export function loadFacebookSdk({ appId, graphVersion }) {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise((resolve, reject) => {
    if (window.FB) {
      window.FB.init({ appId, autoLogAppEvents: false, xfbml: false, version: graphVersion });
      return resolve(window.FB);
    }
    window.fbAsyncInit = () => {
      window.FB.init({ appId, autoLogAppEvents: false, xfbml: false, version: graphVersion });
      resolve(window.FB);
    };
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    script.defer = true;
    script.crossOrigin = "anonymous";
    script.onerror = () => {
      sdkPromise = null;
      reject(new Error("Couldn't load Meta's sign-in. Check that your browser or ad blocker isn't blocking facebook.com."));
    };
    document.body.appendChild(script);
  });
  return sdkPromise;
}

const cancelled = (message = "WhatsApp sign-up was cancelled.") => Object.assign(new Error(message), { code: "CANCELLED" });

/**
 * Run WhatsApp Embedded Signup. Resolves to
 * { code, wabaId, phoneNumberId, businessId, coexistence } or rejects
 * (code "CANCELLED" when the shop closed the popup).
 */
export async function runWhatsAppSignup({ appId, graphVersion, whatsappConfigId, coexistence = false }) {
  const FB = await loadFacebookSdk({ appId, graphVersion });

  return new Promise((resolve, reject) => {
    let session = null; // account IDs from Meta's postMessage
    let code = null; // from FB.login's callback
    let settled = false;

    const finish = () => {
      if (settled || !code || !session) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      resolve({ code, ...session, coexistence });
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      reject(error);
    };

    // Only trust messages from Meta's own origin
    function onMessage(event) {
      if (!META_ORIGINS.includes(event.origin)) return;
      let data;
      try {
        data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (data?.type !== "WA_EMBEDDED_SIGNUP") return;

      if (data.event === "CANCEL") {
        const step = data.data?.current_step;
        return fail(cancelled(step ? `WhatsApp sign-up was closed at "${String(step).toLowerCase().replace(/_/g, " ")}".` : undefined));
      }
      if (data.event === "ERROR") {
        return fail(new Error(data.data?.error_message || "Meta reported an error during WhatsApp sign-up."));
      }
      // FINISH (new Cloud API number), FINISH_ONLY_WABA (no number yet),
      // FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING (coexistence)
      if (String(data.event).startsWith("FINISH")) {
        const { phone_number_id: phoneNumberId, waba_id: wabaId, business_id: businessId } = data.data || {};
        if (!phoneNumberId) {
          return fail(new Error("Your WhatsApp Business Account was created, but no phone number was added. Run Connect again and add a number."));
        }
        session = { phoneNumberId, wabaId, businessId, coexistence: data.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" || coexistence };
        finish();
      }
    }
    window.addEventListener("message", onMessage);

    FB.login(
      (response) => {
        if (response.authResponse?.code) {
          code = response.authResponse.code;
          finish();
          // The account IDs normally arrive first; give them a moment
          setTimeout(() => !settled && fail(new Error("WhatsApp sign-up didn't return your account details. Please try again.")), 15000);
        } else {
          fail(cancelled());
        }
      },
      {
        config_id: whatsappConfigId,
        response_type: "code",
        override_default_response_type: true,
        extras: {
          setup: {},
          sessionInfoVersion: "3",
          ...(coexistence && { featureType: "whatsapp_business_app_onboarding" }),
        },
      }
    );
  });
}

export const CALLBACK_CHANNEL = "chatshop-meta-oauth";

/**
 * Open Meta's login dialog for Facebook or Instagram in a popup and wait for
 * our callback page to report the result ({ result, message, code }).
 *
 * The result arrives by postMessage to this window or, when Meta's pages
 * cut the link between popup and opener (Cross-Origin-Opener-Policy), on a
 * BroadcastChannel, which only needs the same origin. For the same reason
 * popup.closed can't be trusted, so the caller shows a Cancel button and
 * calls cancel() instead.
 *
 * If the popup is blocked, the whole tab goes to Meta instead and the
 * callback page brings the shop back to Settings afterwards.
 */
export function runOAuthPopup(url) {
  const width = 600;
  const height = 720;
  const left = window.screenX + Math.max(0, (window.outerWidth - width) / 2);
  const top = window.screenY + Math.max(0, (window.outerHeight - height) / 2);
  const popup = window.open(url, "chatshop-meta-login", `width=${width},height=${height},left=${left},top=${top}`);

  if (!popup) {
    window.location.assign(url);
    return { result: new Promise(() => {}), cancel: () => {} }; // the page is navigating away
  }

  let cleanup = () => {};
  let cancel = () => {};
  const result = new Promise((resolve) => {
    const done = (data) => {
      cleanup();
      resolve(data);
    };
    const onMessage = (event) => {
      // Our callback page is on our own origin
      if (event.origin !== window.location.origin || event.data?.type !== CALLBACK_MESSAGE) return;
      done(event.data);
    };
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(CALLBACK_CHANNEL) : null;
    if (channel) channel.onmessage = (event) => event.data?.type === CALLBACK_MESSAGE && done(event.data);
    window.addEventListener("message", onMessage);

    cleanup = () => {
      window.removeEventListener("message", onMessage);
      channel?.close();
    };
    cancel = () => {
      try {
        popup.close();
      } catch {
        // already closed or no longer reachable
      }
      done({ result: "cancelled", message: "Sign-in was cancelled." });
    };
  });

  return { result, cancel };
}
