import React, { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, BellRing, IndianRupee, Wallet } from "lucide-react";
import { Alert, Badge, Button, Card, CardBody, CardHeader, DataTable, ErrorState, Input, Modal, PageHeader, PageLoader, Select, StatCard } from "../components/ui";
import { useToast } from "../components/Toast";
import api from "../services/api.service";
import { formatDate, formatDateTime } from "../utils/format";
import { ErrorList, useLoad } from "../features/billing/components";
import { inr, newKey, toPaise } from "../features/billing/api";

// Udhaar khata: who owes the shop, each customer's statement, recording money
// received, and WhatsApp reminders with a UPI pay link. Reminders go only when
// the owner clicks Send after seeing the exact message.

const BASE = "/dashboard/udhaar";
const daysSince = (d) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86400000) : 0);

function List() {
  const navigate = useNavigate();
  const { data, loading, error, reload } = useLoad(() => api.get("/khata/customers?limit=200"), []);
  const rows = data?.customers || [];
  const overdue = rows.filter((r) => daysSince(r.oldest) >= 30);
  const columns = [
    { key: "name", header: "Customer", cell: (r) => <span className="font-medium text-fg">{r.name}</span> },
    { key: "phone", header: "Phone", hideBelow: "md", cell: (r) => r.phone || "—" },
    { key: "bills", header: "Open bills", align: "right", hideBelow: "sm" },
    {
      key: "oldest",
      header: "Oldest bill",
      hideBelow: "md",
      cell: (r) => {
        const days = daysSince(r.oldest);
        return (
          <span className="inline-flex items-center gap-2">
            {formatDate(r.oldest)}
            {days >= 30 && <Badge tone="warning">{days} days</Badge>}
          </span>
        );
      },
    },
    { key: "duePaise", header: "Owes you", align: "right", cell: (r) => <span className="font-medium tabular-nums">{inr(r.duePaise)}</span> },
  ];
  return (
    <>
      <PageHeader title="Udhaar khata" description="Money your customers still owe: counter bills not paid yet and pay-later invoices." />
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Total udhaar" value={inr(data?.totalPaise || 0, { whole: true })} icon={Wallet} loading={loading && !data} />
        <StatCard label="Customers who owe" value={data?.customerCount ?? 0} loading={loading && !data} />
        <StatCard label="Owing 30+ days" value={`${overdue.length} · ${inr(overdue.reduce((s, r) => s + r.duePaise, 0), { whole: true })}`} loading={loading && !data} />
      </div>
      <DataTable
        columns={columns}
        rows={rows}
        getRowId={(r) => r.customerId}
        loading={loading}
        error={error}
        onRetry={reload}
        searchable
        searchText={(r) => `${r.name} ${r.phone || ""}`}
        searchPlaceholder="Search customers…"
        onRowClick={(r) => navigate(`${BASE}/${r.customerId}`)}
        defaultSort={{ key: "duePaise", dir: "desc" }}
        empty={{ title: "No udhaar", description: "Nobody owes you money right now. Unpaid bills show up here." }}
      />
    </>
  );
}

function PaymentModal({ customerId, owedPaise, open, onOpenChange, onSaved }) {
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("CASH");
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  // One key per payment the owner enters: a retry or double click saves once
  const key = useRef(newKey());
  const paise = toPaise(amount);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await api.post(`/khata/customers/${customerId}/payments`, { amount: paise, method }, { headers: { "Idempotency-Key": key.current } });
      toast.success(`${inr(res.data.payment.amountPaise)} received · receipt ${res.data.payment.receiptNo}`);
      key.current = newKey();
      setAmount("");
      onOpenChange(false);
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Record payment"
      description={`Owes ${inr(owedPaise)}. The oldest bills are settled first.`}
      footer={
        <Button loading={saving} disabled={!(paise > 0) || paise > owedPaise} onClick={save}>
          Save payment
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Amount (₹)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus hint={paise > owedPaise ? "More than is owed" : undefined} />
        <Select label="Paid by" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="CASH">Cash</option>
          <option value="UPI">UPI</option>
        </Select>
      </div>
      <ErrorList error={error} className="mt-3" />
    </Modal>
  );
}

function ReminderModal({ customerId, open, onOpenChange, onSent }) {
  const toast = useToast();
  const { data: plan, loading, error } = useLoad(() => (open ? api.get(`/khata/customers/${customerId}/reminder`) : Promise.resolve(null)), [open, customerId]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(null);
  const send = async () => {
    setSending(true);
    setSendError(null);
    try {
      await api.post(`/khata/customers/${customerId}/reminder`, { expectedDuePaise: plan.duePaise });
      toast.success("Reminder sent on WhatsApp");
      onOpenChange(false);
      onSent();
    } catch (e) {
      setSendError(e);
    } finally {
      setSending(false);
    }
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Send udhaar reminder"
      description={
        plan?.manual
          ? "Opens WhatsApp with this message typed, with a link that opens the customer's UPI app. Just tap Send."
          : "Sent from your shop's WhatsApp number, with a link that opens the customer's UPI app."
      }
      footer={
        plan?.manual ? (
          <Button
            icon={BellRing}
            onClick={() => {
              window.open(plan.waLink, "_blank", "noopener");
              onOpenChange(false);
            }}
          >
            Send from my WhatsApp
          </Button>
        ) : (
          <Button icon={BellRing} loading={sending} disabled={!plan?.ok} onClick={send}>
            Send on WhatsApp
          </Button>
        )
      }
    >
      {loading && <p className="text-sm text-fg-muted">Preparing…</p>}
      <ErrorList error={error} />
      {plan && !plan.ok && !plan.manual && (
        <Alert tone="warning">
          {plan.problem}
          {/UPI ID/.test(plan.problem || "") && (
            <>
              {" "}
              <Link className="underline" to="/dashboard/settings?tab=profile">
                Open Settings
              </Link>
            </>
          )}
        </Alert>
      )}
      {(plan?.ok || plan?.manual) && (
        <>
          {plan.mode === "TEMPLATE" && <Alert tone="info" className="mb-3">The customer hasn't written in 24 hours, so WhatsApp's approved reminder template is used.</Alert>}
          <div className="whitespace-pre-wrap rounded-lg border border-line bg-surface-2 p-3 text-sm text-fg">{plan.text}</div>
        </>
      )}
      <ErrorList error={sendError} className="mt-3" />
    </Modal>
  );
}

function Detail({ id }) {
  const { data, loading, error, reload } = useLoad(() => api.get(`/khata/customers/${id}`), [id]);
  const [paying, setPaying] = useState(false);
  const [reminding, setReminding] = useState(false);
  const entries = useMemo(() => (data?.entries || []).slice().reverse(), [data]);
  if (loading && !data) return <PageLoader />;
  if (error) return <ErrorState title="Couldn't load this khata" description={error.message} onRetry={reload} />;

  const columns = [
    { key: "date", header: "Date", cell: (r) => formatDateTime(r.date) },
    { key: "description", header: "Entry", cell: (r) => <span className={["BILL", "REFUND"].includes(r.kind) ? "text-fg" : "text-success-fg"}>{r.description}</span> },
    { key: "debitPaise", header: "Udhaar", align: "right", cell: (r) => (r.debitPaise ? inr(r.debitPaise) : "") },
    { key: "creditPaise", header: "Received", align: "right", cell: (r) => (r.creditPaise ? inr(r.creditPaise) : "") },
    { key: "balancePaise", header: "Balance", align: "right", cell: (r) => <span className="font-medium tabular-nums">{inr(r.balancePaise)}</span> },
  ];
  return (
    <>
      <Link to={BASE} className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg">
        <ArrowLeft className="h-4 w-4" /> Udhaar khata
      </Link>
      <PageHeader
        title={data.customer.name}
        description={`${data.customer.phone || "No phone"} · owes ${inr(data.totalPaise)}`}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" icon={BellRing} disabled={!data.totalPaise} onClick={() => setReminding(true)}>
              Send reminder
            </Button>
            <Button icon={IndianRupee} disabled={!data.totalPaise} onClick={() => setPaying(true)}>
              Record payment
            </Button>
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card>
            <CardHeader title="Statement" description="Newest first, with the running balance" />
            <DataTable columns={columns} rows={entries} getRowId={(r) => `${r.kind}-${r.ref}-${r.date}`} pageSize={20} empty={{ title: "No entries", description: "No udhaar bills or payments for this customer yet." }} />
          </Card>
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Open bills" />
            <CardBody className="space-y-2">
              {!data.dues.length && <p className="text-sm text-fg-muted">Nothing owed.</p>}
              {data.dues.map((d) => (
                <div key={d.refId} className="flex items-center justify-between text-sm">
                  <span>
                    {d.number} <span className="text-fg-muted">· {formatDate(d.date)}</span>
                  </span>
                  <span className="tabular-nums">{inr(d.duePaise)}</span>
                </div>
              ))}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Reminders sent" />
            <CardBody className="space-y-2">
              {!data.reminders.length && <p className="text-sm text-fg-muted">None yet.</p>}
              {data.reminders.map((r) => (
                <div key={r._id} className="flex items-center justify-between text-sm">
                  <span>{formatDateTime(r.createdAt)}</span>
                  <span className="tabular-nums">
                    {inr(r.amountPaise)} {r.mode === "TEMPLATE" && <Badge>template</Badge>}
                  </span>
                </div>
              ))}
            </CardBody>
          </Card>
        </div>
      </div>
      <PaymentModal customerId={id} owedPaise={data.totalPaise} open={paying} onOpenChange={setPaying} onSaved={reload} />
      {reminding && <ReminderModal customerId={id} open={reminding} onOpenChange={setReminding} onSent={reload} />}
    </>
  );
}

export default function Udhaar() {
  const { id } = useParams();
  return id ? <Detail id={id} /> : <List />;
}
