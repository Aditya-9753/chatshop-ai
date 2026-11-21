import React, { useEffect, useMemo, useState } from "react";
import { FileText } from "lucide-react";
import integrationsService from "../../services/integrations.service";
import { Alert, Badge, Button, cn, EmptyState, Input, Modal, Skeleton } from "../../components/ui";

// Fill {{1}}, {{2}}… with the values typed so far
const render = (text, params) => text.replace(/\{\{\s*(\d+)\s*\}\}/g, (match, n) => params[Number(n) - 1] || match);

/**
 * Pick an approved WhatsApp template and fill in its variables. Templates
 * are the only way to message a customer who hasn't written in 24 hours.
 * onSend({ name, language, params, text })
 */
export default function TemplatePicker({ open, onOpenChange, customerName, onSend }) {
  const [templates, setTemplates] = useState(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState(null);
  const [params, setParams] = useState([]);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setError("");
    setTemplates(null);
    integrationsService
      .whatsappTemplates()
      .then((res) => setTemplates(res.data))
      .catch((err) => {
        setTemplates([]);
        setError(err.message || "Couldn't load your templates");
      });
  }, [open]);

  const choose = (template) => {
    setPicked(template);
    // The first variable is usually the customer's name
    setParams(Array.from({ length: template.variables }, (_, i) => (i === 0 && customerName ? customerName : "")));
  };

  const preview = useMemo(() => (picked ? render(picked.body, params) : ""), [picked, params]);
  const missing = picked ? params.findIndex((p) => !p.trim()) : -1;

  const send = async () => {
    setSending(true);
    try {
      await onSend({
        name: picked.name,
        language: picked.language,
        params: params.map((p) => p.trim()),
        text: [picked.header, preview].filter(Boolean).join("\n"),
      });
      onOpenChange(false);
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={picked ? picked.name.replace(/_/g, " ") : "Send a WhatsApp template"}
      description={picked ? `${picked.category?.toLowerCase()} · ${picked.language}` : "Approved message templates from your WhatsApp Business Account."}
      footer={
        picked && (
          <>
            <Button variant="secondary" onClick={() => setPicked(null)}>
              Back
            </Button>
            <Button onClick={send} loading={sending} disabled={missing !== -1}>
              Send template
            </Button>
          </>
        )
      }
    >
      {error && (
        <Alert tone="danger" className="mb-3">
          {error}
        </Alert>
      )}

      {picked ? (
        <div className="flex flex-col gap-4">
          {params.map((value, i) => (
            <Input
              key={i}
              label={`Variable {{${i + 1}}}`}
              value={value}
              maxLength={1024}
              onChange={(e) => setParams((list) => list.map((p, j) => (j === i ? e.target.value : p)))}
            />
          ))}
          <div>
            <p className="mb-1 text-xs text-fg-muted">Preview</p>
            <div className="whitespace-pre-wrap rounded-lg border border-line bg-surface-2 p-3 text-sm text-fg">
              {picked.header && <p className="mb-1 font-semibold">{picked.header}</p>}
              {preview}
              {picked.footer && <p className="mt-2 text-xs text-fg-muted">{picked.footer}</p>}
            </div>
          </div>
        </div>
      ) : templates === null ? (
        <div className="flex flex-col gap-2">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      ) : templates.length === 0 && !error ? (
        <EmptyState
          icon={FileText}
          title="No approved templates yet"
          description="Create templates in WhatsApp Manager. Meta reviews them, usually within a day."
          action={
            <Button as="a" href="https://business.facebook.com/wa/manage/message-templates/" target="_blank" rel="noreferrer" variant="secondary" size="sm">
              Open WhatsApp Manager
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {templates.map((template) => (
            <li key={`${template.name}-${template.language}`}>
              <button
                type="button"
                disabled={!template.supported}
                onClick={() => choose(template)}
                className={cn(
                  "w-full rounded-lg border border-line p-3 text-left transition-colors",
                  template.supported ? "hover:border-line-strong hover:bg-surface-2" : "cursor-not-allowed opacity-60"
                )}
              >
                <span className="flex items-center gap-2">
                  <span className="text-sm font-medium text-fg">{template.name.replace(/_/g, " ")}</span>
                  <Badge>{template.language}</Badge>
                  <Badge tone="accent">{template.category?.toLowerCase()}</Badge>
                </span>
                <span className="mt-1 line-clamp-2 block text-caption text-fg-muted">{template.body}</span>
                {!template.supported && (
                  <span className="mt-1 block text-xs text-warning-fg">
                    {template.unsupportedReason}: send it from WhatsApp Manager instead
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!picked && templates?.length > 0 && (
        <p className="mt-3 text-xs text-fg-muted">
          Need a new one? Create it in{" "}
          <a href="https://business.facebook.com/wa/manage/message-templates/" target="_blank" rel="noreferrer" className="text-accent hover:underline">
            WhatsApp Manager
          </a>
          .
        </p>
      )}
    </Modal>
  );
}
