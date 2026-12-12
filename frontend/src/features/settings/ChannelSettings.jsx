import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Clock, ExternalLink, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import integrationsService from "../../services/integrations.service";
import { useToast } from "../../components/Toast";
import { Alert, Badge, Button, Card, ChannelIcon, CHANNELS, cn, ConfirmDialog, ErrorState, Modal, Skeleton } from "../../components/ui";
import { formatDate, formatDateTime } from "../../utils/format";
import { runOAuthPopup, runWhatsAppSignup } from "./metaConnect";

// Settings → Integrations → Social channels. Each channel connects with
// Meta's own sign-in; Converzi never asks for (or shows) an access token.

const CHANNEL_INFO = {
  whatsapp: {
    description: "Reply to WhatsApp Business messages, send photos and documents, and use approved templates.",
    connectLabel: "Connect with Meta",
    requirement: "Needs a WhatsApp Business Account. Meta walks you through creating one and verifying a number.",
    docs: "https://developers.facebook.com/docs/whatsapp/embedded-signup",
  },
  instagram: {
    description: "Answer Instagram Direct messages from your inbox.",
    connectLabel: "Connect with Instagram",
    requirement: "Works with Instagram Business and Creator accounts. Personal accounts can't be connected.",
    docs: "https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login",
  },
  facebook: {
    description: "Reply to Messenger chats on your Facebook Page.",
    connectLabel: "Connect with Facebook",
    requirement: "You need a role on the Page that can manage its messages.",
    docs: "https://developers.facebook.com/docs/messenger-platform",
  },
};

const STATUS_BADGE = {
  connected: { tone: "success", label: "Connected" },
  action_required: { tone: "warning", label: "Action required" },
  error: { tone: "danger", label: "Error" },
  disconnected: { tone: "neutral", label: "Not connected" },
};

const PLATFORM_NAMES = { whatsapp: "WhatsApp", instagram: "Instagram", facebook: "Facebook" };

function AccountDetails({ channel }) {
  const { account, platform } = channel;
  if (!account) return null;
  const rows = {
    whatsapp: [
      ["Business name", account.name],
      ["Phone number", account.phoneNumber],
      ["Connection", account.coexistence ? "Shared with the WhatsApp Business App" : "WhatsApp Cloud API"],
    ],
    instagram: [
      ["Account", account.username && `@${account.username}`],
      ["Name", account.name],
      ["Type", account.accountType === "MEDIA_CREATOR" ? "Creator" : account.accountType === "BUSINESS" ? "Business" : null],
    ],
    facebook: [
      ["Page", account.name],
      ["Connected by", account.connectedBy],
    ],
  }[platform].filter(([, value]) => value);

  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-fg-muted">{label}</dt>
          <dd className="truncate text-sm text-fg">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function HealthLine({ channel }) {
  const expiresSoon = channel.tokenExpiresAt && new Date(channel.tokenExpiresAt) < new Date(Date.now() + 7 * 86400000);
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
      {channel.lastSyncAt && (
        <li className="inline-flex items-center gap-1">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Last synced {formatDateTime(channel.lastSyncAt)}
        </li>
      )}
      {channel.webhookSubscribed && (
        <li className="inline-flex items-center gap-1">
          <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" /> Receiving messages
        </li>
      )}
      {channel.tokenExpiresAt && (
        <li className={cn("inline-flex items-center gap-1", expiresSoon && "text-warning-fg")}>
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          Access renews automatically · valid until {formatDate(channel.tokenExpiresAt)}
        </li>
      )}
    </ul>
  );
}

function ChannelCard({ channel, config, onChanged, pendingAction, setPendingAction }) {
  const toast = useToast();
  const { platform } = channel;
  const info = CHANNEL_INFO[platform];
  const name = CHANNELS[platform]?.label || PLATFORM_NAMES[platform];
  const badge = STATUS_BADGE[channel.status] || STATUS_BADGE.disconnected;
  const busy = pendingAction?.platform === platform;
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [checking, setChecking] = useState(false);
  const cancelRef = useRef(null);

  const connect = async ({ coexistence = false } = {}) => {
    setError("");
    setPendingAction({ platform, label: `Waiting for ${name} sign-in…` });
    try {
      if (platform === "whatsapp") {
        const result = await runWhatsAppSignup({ ...config, coexistence });
        setPendingAction({ platform, label: "Finishing WhatsApp setup…" });
        await integrationsService.connectWhatsApp(result);
        toast.success("WhatsApp connected");
        onChanged();
      } else {
        const { data } = await integrationsService.authorizeUrl(platform);
        const popup = runOAuthPopup(data.url);
        cancelRef.current = popup.cancel;
        setPendingAction({ platform, label: `Waiting for ${name} sign-in in the popup window…`, cancellable: true });
        const outcome = await popup.result;
        await onChanged({ oauth: { ...outcome, platform } });
      }
    } catch (err) {
      if (err.code !== "CANCELLED") setError(err.message || `Couldn't connect ${name}`);
    } finally {
      cancelRef.current = null;
      setPendingAction(null);
    }
  };

  const check = async () => {
    setChecking(true);
    try {
      const { data } = await integrationsService.check(platform);
      if (data.status === "connected") toast.success(`${name} is working`);
      else toast.error(data.lastError?.message || `${name} needs attention`);
      onChanged();
    } catch (err) {
      toast.error(err.message || "Couldn't check the connection");
    } finally {
      setChecking(false);
    }
  };

  const disconnect = async () => {
    try {
      await integrationsService.disconnect(platform);
      toast.success(`${name} disconnected`);
      setConfirm(false);
      onChanged();
    } catch (err) {
      toast.error(err.message || "Couldn't disconnect");
    }
  };

  const connectButton = (
    <Button size="sm" onClick={() => connect()} disabled={!channel.available || Boolean(pendingAction)}>
      {channel.connected ? "Reconnect" : info.connectLabel}
    </Button>
  );

  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3 p-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2">
          <ChannelIcon platform={platform} className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-fg">{name}</h3>
            <Badge tone={badge.tone} dot>
              {badge.label}
            </Badge>
          </div>
          <p className="mt-0.5 text-caption text-fg-muted">{info.description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {channel.connected ? (
            <>
              <Button variant="secondary" size="sm" icon={RefreshCw} loading={checking} onClick={check}>
                Check connection
              </Button>
              {connectButton}
              <Button variant="danger-ghost" size="sm" icon={Unplug} onClick={() => setConfirm(true)}>
                Disconnect
              </Button>
            </>
          ) : (
            connectButton
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3 border-t border-line px-5 py-4">
        {channel.connected ? (
          <>
            <AccountDetails channel={channel} />
            <HealthLine channel={channel} />
            {channel.authType === "manual" && (
              <Alert tone="warning" title="Reconnect with Meta sign-in">
                This channel was connected with a pasted access token. Reconnect it so Converzi can keep the connection healthy and renew access
                automatically.
              </Alert>
            )}
          </>
        ) : (
          <p className="text-caption text-fg-muted">
            {info.requirement}{" "}
            <a href={info.docs} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline">
              Learn more <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </p>
        )}

        {channel.lastError && channel.status !== "connected" && (
          <Alert tone={channel.status === "action_required" ? "warning" : "danger"}>{channel.lastError.message}</Alert>
        )}
        {!channel.available && (
          <Alert tone="info">
            {name} sign-in isn't set up on this server yet. Your administrator needs to add the Meta app settings (see the README section "Meta setup").
          </Alert>
        )}
        {platform === "whatsapp" && !channel.connected && channel.available && config?.whatsappCoexistence && (
          <p className="text-caption text-fg-muted">
            Already using the WhatsApp Business App on your phone?{" "}
            <button className="font-medium text-accent hover:underline disabled:opacity-50" disabled={Boolean(pendingAction)} onClick={() => connect({ coexistence: true })}>
              Connect it and keep using the app
            </button>
          </p>
        )}
        {busy && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-caption text-fg">
            <span className="inline-flex items-center gap-2">
              <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              {pendingAction.label}
            </span>
            {pendingAction.cancellable && (
              <Button variant="ghost" size="sm" onClick={() => cancelRef.current?.()}>
                Cancel
              </Button>
            )}
          </div>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Disconnect ${name}?`}
        description="New messages from this channel stop arriving and replies to its customers will fail until you reconnect. Your chat history stays."
        confirmLabel="Disconnect"
        onConfirm={disconnect}
      />
    </Card>
  );
}

// After Facebook login: choose which Page's Messenger to connect
function PagePicker({ open, onOpenChange, onConnected }) {
  const toast = useToast();
  const [pages, setPages] = useState(null);
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(null);

  useEffect(() => {
    if (!open) return;
    setPages(null);
    setError("");
    integrationsService
      .facebookPages()
      .then((res) => setPages(res.data))
      .catch((err) => setError(err.message || "Couldn't load your Pages"));
  }, [open]);

  const pick = async (page) => {
    setConnecting(page.id);
    setError("");
    try {
      await integrationsService.connectFacebookPage(page.id);
      toast.success(`Messenger connected for ${page.name}`);
      onOpenChange(false);
      onConnected();
    } catch (err) {
      setError(err.message || "Couldn't connect that Page");
    } finally {
      setConnecting(null);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Choose a Facebook Page" description="Messenger chats from this Page will arrive in your inbox.">
      {error && (
        <Alert tone="danger" className="mb-3">
          {error}
        </Alert>
      )}
      {!pages && !error ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-14 rounded-lg" />
          <Skeleton className="h-14 rounded-lg" />
        </div>
      ) : pages?.length === 0 ? (
        <p className="text-sm text-fg-muted">
          No Pages were shared. Click Connect again, and in the Facebook window tick the Page you want to use.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {(pages || []).map((page) => (
            <li key={page.id} className="flex items-center gap-3 rounded-lg border border-line p-3">
              {page.pictureUrl ? (
                <img src={page.pictureUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
              ) : (
                <ChannelIcon platform="facebook" className="h-9 w-9 p-2" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-fg">{page.name}</p>
                {!page.canMessage && <p className="text-xs text-fg-muted">Your role on this Page can't manage messages</p>}
              </div>
              <Button size="sm" disabled={!page.canMessage || Boolean(connecting)} loading={connecting === page.id} onClick={() => pick(page)}>
                Connect
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

export default function ChannelSettings() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState(null);
  const [config, setConfig] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [pagePicker, setPagePicker] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const pickerOffered = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [status, cfg] = await Promise.all([integrationsService.status(), integrationsService.config()]);
      setState(status.data);
      setConfig(cfg.data);
    } catch (err) {
      setLoadError(err.message || "Please try again.");
    }
  }, []);

  // What to do once a Facebook/Instagram login reports back
  const handleOAuth = useCallback(
    (outcome) => {
      if (!outcome) return;
      const name = PLATFORM_NAMES[outcome.platform] || "The channel";
      if (outcome.result === "select_page") setPagePicker(true);
      else if (outcome.result === "connected") toast.success(`${name} connected`);
      else if (outcome.result === "error") toast.error(outcome.message || `${name} couldn't be connected`);
    },
    [toast]
  );

  const reload = useCallback(
    async ({ oauth } = {}) => {
      await load();
      handleOAuth(oauth);
    },
    [load, handleOAuth]
  );

  useEffect(() => {
    load();
  }, [load]);

  // Coming back from a full-page login (popup was blocked)
  useEffect(() => {
    const result = params.get("oauth");
    if (!result) return;
    handleOAuth({ result, platform: params.get("platform"), message: params.get("message") });
    setParams({ tab: "channels" }, { replace: true });
  }, [params, setParams, handleOAuth]);

  // A Facebook login is still waiting for a Page to be picked (offer once)
  useEffect(() => {
    if (!state?.pendingFacebookPages || pickerOffered.current) return;
    pickerOffered.current = true;
    if (!state.channels.find((c) => c.platform === "facebook")?.connected) setPagePicker(true);
  }, [state]);

  if (loadError) {
    return (
      <Card>
        <ErrorState title="Couldn't load your integrations" description={loadError} onRetry={load} />
      </Card>
    );
  }

  if (!state || !config) {
    return (
      <div className="flex flex-col gap-4">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-40 rounded-xl" />
        ))}
      </div>
    );
  }

  const anyNeedsAttention = state.channels.some((c) => c.connected && c.status !== "connected");

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-base font-semibold text-fg">Social channels</h2>
        <p className="mt-0.5 text-caption text-fg-muted">
          Connect your accounts with Meta's secure sign-in. Messages from every channel arrive in one inbox; Converzi never sees your passwords.
        </p>
      </div>
      {anyNeedsAttention && (
        <Alert tone="warning" title="A channel needs attention">
          <span className="inline-flex items-center gap-1">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> Reconnect it below so messages keep flowing.
          </span>
        </Alert>
      )}
      {state.channels.map((channel) => (
        <ChannelCard
          key={channel.platform}
          channel={channel}
          config={config}
          onChanged={reload}
          pendingAction={pendingAction}
          setPendingAction={setPendingAction}
        />
      ))}
      <PagePicker open={pagePicker} onOpenChange={setPagePicker} onConnected={load} />
    </div>
  );
}
