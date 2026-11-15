import React, { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Spinner } from "../components/ui";
import { CALLBACK_CHANNEL, CALLBACK_MESSAGE } from "../features/settings/metaConnect";

// Where Meta's login popup ends up (via our server's callback). It reports
// the result to the Settings page that opened it, then closes. When there
// was no popup (blocked, so the whole tab went to Meta), it goes back to
// Settings with the result in the URL instead.
export default function IntegrationCallback() {
  const [params] = useSearchParams();
  const navigate = useNavigate();

  useEffect(() => {
    const data = {
      type: CALLBACK_MESSAGE,
      platform: params.get("platform"),
      result: params.get("result") || "error",
      code: params.get("code") || undefined,
      message: params.get("message") || undefined,
    };

    try {
      window.opener?.postMessage(data, window.location.origin);
    } catch {
      // opener gone or cross-origin: the channel below still reaches it
    }
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(CALLBACK_CHANNEL);
      channel.postMessage(data);
      channel.close();
    }
    window.close();

    // Still open: this tab isn't a popup, so show the result in Settings
    const timer = setTimeout(() => {
      const back = new URLSearchParams({ tab: "channels", oauth: data.result, platform: data.platform || "" });
      if (data.message) back.set("message", data.message);
      navigate(`/dashboard/settings?${back}`, { replace: true });
    }, 800);
    return () => clearTimeout(timer);
  }, [params, navigate]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-canvas text-sm text-fg-muted">
      <Spinner />
      Finishing sign-in…
    </div>
  );
}
