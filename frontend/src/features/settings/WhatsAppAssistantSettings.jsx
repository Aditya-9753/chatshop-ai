import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Activity, Bot, CheckCircle2, ExternalLink, MessageCircle, Mic, ShieldCheck, Unplug } from "lucide-react";
import businessAssistantService from "../../services/businessAssistant.service";
import { useToast } from "../../components/Toast";
import { Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, ErrorState, Input, Select, Skeleton, Switch } from "../../components/ui";
import { formatDateTime } from "../../utils/format";

// Inbox → WhatsApp Assistant → Setup: link the owner's own WhatsApp number to
// ChatShop's Assistant number, then manage the shop by chatting with it.
// (Customer channels are in Settings → Integrations; this is separate.)

const LANGUAGES = [
  { value: "auto", label: "Auto-detect" },
  { value: "hinglish", label: "Hinglish" },
  { value: "hindi", label: "हिंदी (Hindi)" },
  { value: "english", label: "English" },
];

const OPERATIONS = [
  { key: "inventory", label: "Inventory", description: "Stock, prices, new products" },
  { key: "sales", label: "Sales", description: "Revenue, top products, pending payments" },
  { key: "billing", label: "Billing", description: "Create bills and send bill PDFs" },
  { key: "orders", label: "Orders", description: "Look up orders, change their status" },
  { key: "customers", label: "Customers", description: "Find, add and update customers" },
  { key: "reports", label: "Reports", description: "Business summary and PDF reports" },
];

const EXAMPLES = ["Aaj kitni sale hui?", "Low stock products batao", "Blue shirt ka stock 40 kar do", "Rahul ke naam ka bill banao, 2 shirts", "Is month ka report PDF bhejo"];

function useCountdown(until) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!until) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  return until ? Math.max(0, Math.ceil((new Date(until).getTime() - now) / 1000)) : 0;
}

function LinkNumber({ status, onChanged }) {
  const toast = useToast();
  const [phone, setPhone] = useState(status.whatsappNumber || "+91 ");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [codeSent, setCodeSent] = useState(status.pendingVerification);
  const resendIn = useCountdown(status.resendAvailableAt);
  const expiresIn = useCountdown(codeSent ? status.otpExpiresAt : null);

  const send = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await businessAssistantService.requestOtp(phone);
      setCodeSent(true);
      setCode("");
      toast.success("Code sent on WhatsApp");
      onChanged(res.data);
    } catch (err) {
      setError(err.message || "Couldn't send the code");
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await businessAssistantService.verifyOtp(code.trim());
      toast.success("WhatsApp number linked");
      onChanged(res.data);
    } catch (err) {
      setError(err.message || "Couldn't verify the code");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader title="Link your WhatsApp number" description="We'll send a 6-digit code to this number on WhatsApp. Only this number can then use the assistant for your shop." />
      <CardBody className="flex flex-col gap-4">
        {!codeSent ? (
          <form onSubmit={send} className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Input label="Your WhatsApp number" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" className="flex-1" hint="Include the country code, e.g. +91 98765 43210" />
            <Button type="submit" loading={busy} disabled={phone.replace(/\D/g, "").length < 10}>
              Send code
            </Button>
          </form>
        ) : (
          <form onSubmit={verify} className="flex flex-col gap-3">
            <p className="text-caption text-fg-muted">
              Code sent to <span className="font-medium text-fg">{status.maskedNumber || phone}</span>
              {expiresIn > 0 ? ` · expires in ${Math.floor(expiresIn / 60)}:${String(expiresIn % 60).padStart(2, "0")}` : " · expired, send a new one"}
            </p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <Input
                label="6-digit code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                className="sm:w-48"
                inputClassName="font-mono tracking-[0.3em]"
              />
              <Button type="submit" loading={busy} disabled={code.length !== 6}>
                Verify and link
              </Button>
              <Button variant="ghost" onClick={send} disabled={busy || resendIn > 0}>
                {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend code"}
              </Button>
              <Button variant="ghost" onClick={() => setCodeSent(false)} disabled={busy}>
                Change number
              </Button>
            </div>
          </form>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
      </CardBody>
    </Card>
  );
}

function LinkedCard({ status, onChanged }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const chatLink = status.assistantNumber ? `https://wa.me/${status.assistantNumber.replace(/\D/g, "")}` : null;

  const unlink = async () => {
    try {
      const res = await businessAssistantService.unlink();
      toast.success("WhatsApp number unlinked");
      setConfirm(false);
      onChanged(res.data);
    } catch (err) {
      toast.error(err.message || "Couldn't unlink");
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3 p-5">
        <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface-2">
          <Bot className="h-5 w-5 text-accent" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-fg">{status.whatsappNumber}</h3>
            <Badge tone={status.assistantEnabled ? "success" : "neutral"} dot>
              {status.assistantEnabled ? "Connected" : "Paused"}
            </Badge>
          </div>
          <p className="mt-0.5 text-caption text-fg-muted">
            Linked {formatDateTime(status.verifiedAt)}
            {status.lastMessageAt && ` · last message ${formatDateTime(status.lastMessageAt)}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {chatLink && (
            <Button as="a" href={chatLink} target="_blank" rel="noreferrer" size="sm" icon={MessageCircle}>
              Open chat
            </Button>
          )}
          <Button as={Link} to="/dashboard/assistant?tab=requests" variant="secondary" size="sm" icon={Activity}>
            Activity
          </Button>
          <Button variant="danger-ghost" size="sm" icon={Unplug} onClick={() => setConfirm(true)}>
            Unlink
          </Button>
        </div>
      </div>
      <div className="border-t border-line px-5 py-4">
        <p className="text-caption text-fg-muted">
          Message {status.assistantNumber ? <span className="font-medium text-fg">{status.assistantNumber}</span> : "the ChatShop Assistant number"} from your linked number. Try:
        </p>
        <ul className="mt-2 flex flex-wrap gap-2">
          {EXAMPLES.map((example) => (
            <li key={example} className="rounded-md border border-line bg-surface-2 px-2 py-1 text-xs text-fg">
              {example}
            </li>
          ))}
        </ul>
        <p className="mt-3 flex items-start gap-1.5 text-xs text-fg-muted">
          <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
          Changes (stock, prices, bills, customers, orders) always show a summary first and only happen after you confirm. Deleting things and business settings
          stay in the dashboard.
        </p>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Unlink this WhatsApp number?"
        description="The assistant will stop answering this number. You can link it again any time with a new code."
        confirmLabel="Unlink"
        onConfirm={unlink}
      />
    </Card>
  );
}

function Preferences({ status, onChanged }) {
  const toast = useToast();
  const [saving, setSaving] = useState(null);

  const save = async (key, patch) => {
    setSaving(key);
    try {
      const res = await businessAssistantService.updateSettings(patch);
      onChanged(res.data);
    } catch (err) {
      toast.error(err.message || "Couldn't save");
    } finally {
      setSaving(null);
    }
  };

  return (
    <>
      <Card>
        <CardHeader title="Assistant preferences" />
        <CardBody className="flex flex-col gap-4">
          <Switch
            label="Assistant on"
            description="When off, messages from your number get a short note instead of an answer."
            checked={status.assistantEnabled}
            disabled={saving === "enabled"}
            onCheckedChange={(value) => save("enabled", { assistantEnabled: value })}
          />
          <Select
            label="Reply language"
            value={status.preferredLanguage}
            onChange={(e) => save("language", { preferredLanguage: e.target.value })}
            options={LANGUAGES}
            disabled={saving === "language"}
            hint="Auto-detect answers in the language you write in."
          />
          <Switch
            label="Allow changes from WhatsApp"
            description="Off = read-only: the assistant answers questions but can't change stock, prices, bills, customers or orders."
            checked={status.allowWrites}
            disabled={saving === "writes"}
            onCheckedChange={(value) => save("writes", { allowWrites: value })}
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Allowed operations" description="Switch off anything the assistant shouldn't handle." />
        <CardBody className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {OPERATIONS.map((op) => (
            <Switch
              key={op.key}
              label={op.label}
              description={op.description}
              checked={status.allowedOperations[op.key]}
              disabled={saving === op.key}
              onCheckedChange={(value) => save(op.key, { allowedOperations: { [op.key]: value } })}
            />
          ))}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Notifications" description="Sent on WhatsApp when you've messaged the assistant in the last 24 hours (WhatsApp's rule for business messages)." />
        <CardBody className="flex flex-col gap-4">
          <Switch
            label="Daily summary at 9 PM"
            description="Today's sales, top products and low stock."
            checked={status.notifications.dailySummary}
            disabled={saving === "summary"}
            onCheckedChange={(value) => save("summary", { notifications: { dailySummary: value } })}
          />
          <Switch
            label="Low stock alert at 10 AM"
            description="Products with 5 or fewer units."
            checked={status.notifications.lowStockAlerts}
            disabled={saving === "lowstock"}
            onCheckedChange={(value) => save("lowstock", { notifications: { lowStockAlerts: value } })}
          />
        </CardBody>
      </Card>
    </>
  );
}

export default function WhatsAppAssistantSettings() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await businessAssistantService.status();
      setStatus(res.data);
    } catch (err) {
      setError(err.message || "Please try again.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Settings changes return the connection; keep the server's AI status
  const onChanged = (next) => setStatus((current) => ({ ...next, ai: current?.ai }));

  if (error) {
    return (
      <Card>
        <ErrorState title="Couldn't load the WhatsApp Assistant" description={error} onRetry={load} />
      </Card>
    );
  }
  if (!status) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-56 rounded-xl" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-base font-semibold text-fg">WhatsApp AI Business Assistant</h2>
        <p className="mt-0.5 text-caption text-fg-muted">
          Run your shop from WhatsApp: ask about stock and sales, update inventory, make bills and get reports, by text, photo or voice note, in Hindi,
          English or Hinglish. This is only for you, the owner; customer chats stay in your inbox.
        </p>
      </div>

      {!status.configured && (
        <Alert tone="info" title="Not set up on this server yet">
          The ChatShop Assistant WhatsApp number isn't configured. Your administrator needs to add it (README: "WhatsApp AI Business Assistant").
        </Alert>
      )}
      {status.configured && !status.ai?.provider && (
        <Alert tone="warning">The AI provider isn't configured on the server, so the assistant can't answer yet.</Alert>
      )}
      {status.linked && status.ai?.provider && !status.ai?.voice && (
        <p className="flex items-center gap-1.5 text-xs text-fg-muted">
          <Mic className="h-3.5 w-3.5" aria-hidden="true" /> Voice notes aren't available on this server yet; text and photos work.
        </p>
      )}

      {status.linked ? (
        <>
          <LinkedCard status={status} onChanged={onChanged} />
          <Preferences status={status} onChanged={onChanged} />
        </>
      ) : (
        status.configured && <LinkNumber status={status} onChanged={onChanged} />
      )}

      {status.linked && (
        <p className="flex items-center gap-1.5 text-xs text-fg-muted">
          <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />
          Every change made from WhatsApp is recorded in{" "}
          <Link to="/dashboard/assistant?tab=changes" className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline">
            Changes & links <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </Link>
        </p>
      )}
    </div>
  );
}
