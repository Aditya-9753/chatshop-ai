import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import WhatsAppAssistantSettings from "../features/settings/WhatsAppAssistantSettings";
import { Bot, FileText, Image as ImageIcon, MessageSquare, Mic } from "lucide-react";
import businessAssistantService from "../services/businessAssistant.service";
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Skeleton, Tabs } from "../components/ui";
import { formatDateTime } from "../utils/format";

// Inbox → WhatsApp Assistant: link the owner's number and set the assistant
// up (Setup), see each request it handled (Requests) and every change it
// made (Changes). Kept apart from the customer inbox.

const TYPE_ICONS = { text: MessageSquare, interactive: MessageSquare, image: ImageIcon, audio: Mic, document: FileText };

const ACTION_TONE = { executed: "success", pending: "accent", executing: "accent", cancelled: "neutral", superseded: "neutral", expired: "neutral", failed: "danger" };
const ACTION_LABEL = { executed: "Done", pending: "Waiting for confirmation", executing: "Running", cancelled: "Cancelled", superseded: "Replaced", expired: "Expired", failed: "Failed" };

const humanize = (name) => String(name || "").replace(/^confirm:/, "confirmation: ").replace(/_/g, " ");

function ActivityItem({ item }) {
  const Icon = TYPE_ICONS[item.type] || MessageSquare;
  return (
    <li className="flex flex-col gap-2 border-b border-line px-5 py-4 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{formatDateTime(item.at)}</span>
        {item.intent && <Badge tone="accent">{humanize(item.intent)}</Badge>}
        {item.status === "failed" && <Badge tone="danger">Failed</Badge>}
        {item.status === "ignored" && <Badge>Skipped</Badge>}
        {item.ms ? <span className="tabular-nums">{(item.ms / 1000).toFixed(1)}s</span> : null}
      </div>
      <p className="whitespace-pre-wrap text-sm text-fg">
        {item.type === "audio" ? <span className="text-fg-muted">🎤 </span> : item.type === "image" ? <span className="text-fg-muted">📷 </span> : null}
        {item.transcription || item.content || <span className="text-fg-muted">({item.type})</span>}
      </p>
      {item.toolsUsed.length > 0 && <p className="text-xs text-fg-muted">Tools: {[...new Set(item.toolsUsed)].map(humanize).join(", ")}</p>}
      {item.action && (
        <div className="rounded-lg border border-line bg-surface-2 p-3">
          <div className="mb-1 flex items-center gap-2">
            <span className="text-xs font-medium text-fg">{humanize(item.action.type)}</span>
            <Badge tone={ACTION_TONE[item.action.status] || "neutral"} dot>
              {ACTION_LABEL[item.action.status] || item.action.status}
            </Badge>
          </div>
          <p className="whitespace-pre-wrap text-caption text-fg-muted">{item.action.summary}</p>
          {item.action.error && <p className="mt-1 text-xs text-danger-fg">{item.action.error}</p>}
        </div>
      )}
      {item.reply && (
        <div className="flex gap-2 text-caption">
          <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
          <p className="whitespace-pre-wrap text-fg-muted">
            {item.reply.text}
            {item.reply.attachment && <span className="ml-1 inline-flex items-center gap-1 text-fg">📎 {item.reply.attachment}</span>}
          </p>
        </div>
      )}
      {item.error && <p className="text-xs text-danger-fg">Error: {item.error}</p>}
    </li>
  );
}

function ChangeItem({ row }) {
  return (
    <li className="flex flex-col gap-1 border-b border-line px-5 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
        <span>{formatDateTime(row.at)}</span>
        <Badge tone={row.status === "success" ? "success" : row.status === "failed" ? "danger" : "neutral"}>{humanize(row.action)}</Badge>
      </div>
      {row.detail && <p className="whitespace-pre-wrap text-caption text-fg">{row.detail}</p>}
    </li>
  );
}

const TABS = ["setup", "requests", "changes"];

export default function AssistantActivity() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get("tab")) ? params.get("tab") : "setup";
  const [items, setItems] = useState(null);
  const [changes, setChanges] = useState(null);
  const [nextBefore, setNextBefore] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (tab === "setup") return;
    setError(null);
    try {
      if (tab === "changes") {
        const res = await businessAssistantService.audit();
        setChanges(res.data);
      } else {
        const res = await businessAssistantService.activity();
        setItems(res.data.items);
        setNextBefore(res.data.nextBefore);
      }
    } catch (err) {
      setError(err.message || "Please try again.");
    }
  }, [tab]);

  useEffect(() => {
    load();
  }, [load]);

  const more = async () => {
    setLoadingMore(true);
    try {
      const res = await businessAssistantService.activity(nextBefore);
      setItems((list) => [...list, ...res.data.items]);
      setNextBefore(res.data.nextBefore);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingMore(false);
    }
  };

  const list = tab === "changes" ? changes : items;

  return (
    <div>
      <PageHeader title="WhatsApp Assistant" description="Run your shop from WhatsApp: stock, sales, bills and reports by text, photo or voice note." />
      <Tabs
        className="mb-4"
        label="WhatsApp Assistant"
        value={tab}
        onChange={(value) => setParams(value === "setup" ? {} : { tab: value })}
        tabs={[
          { value: "setup", label: "Setup" },
          { value: "requests", label: "Requests" },
          { value: "changes", label: "Changes & links" },
        ]}
      />
      {tab === "setup" ? (
        <div className="max-w-3xl">
          <WhatsAppAssistantSettings />
        </div>
      ) : (
      <>
      <Card>
        {error ? (
          <ErrorState title="Couldn't load the activity" description={error} onRetry={load} />
        ) : list === null ? (
          <div className="flex flex-col gap-3 p-5">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-20 rounded-lg" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <EmptyState
            icon={Bot}
            title={tab === "changes" ? "No changes yet" : "No requests yet"}
            description="Link your WhatsApp number in the Setup tab, then message the assistant."
          />
        ) : (
          <ul>{tab === "changes" ? changes.map((row) => <ChangeItem key={row.id} row={row} />) : items.map((item) => <ActivityItem key={item.id} item={item} />)}</ul>
        )}
      </Card>
      {tab === "requests" && nextBefore && (
        <div className="mt-4 flex justify-center">
          <Button variant="secondary" onClick={more} loading={loadingMore}>
            Load older
          </Button>
        </div>
      )}
      </>
      )}
    </div>
  );
}
