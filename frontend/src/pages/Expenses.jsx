import React, { useMemo, useState } from "react";
import { Plus, Receipt, Trash2 } from "lucide-react";
import { Button, Card, CardBody, CardHeader, ConfirmDialog, DataTable, Input, Modal, PageHeader, Select, StatCard, Tabs } from "../components/ui";
import { useToast } from "../components/Toast";
import api from "../services/api.service";
import { ErrorList, useLoad } from "../features/billing/components";
import { inr, newKey, toPaise } from "../features/billing/api";

// Shop expenses (kharcha): rent, salary, bijli, chai-pani… Reports takes them
// off gross profit to show net profit. Also recorded from WhatsApp
// ("aaj 1200 bijli ka bill diya").

export const EXPENSE_CATEGORIES = [
  { value: "RENT", label: "Rent" },
  { value: "SALARY", label: "Salary / staff" },
  { value: "ELECTRICITY", label: "Electricity" },
  { value: "TRANSPORT", label: "Transport / delivery" },
  { value: "TEA_SNACKS", label: "Chai-pani" },
  { value: "REPAIRS", label: "Repairs" },
  { value: "PHONE_INTERNET", label: "Phone / internet" },
  { value: "PACKING", label: "Packing material" },
  { value: "OTHER", label: "Other" },
];
const LABEL = Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c.value, c.label]));
const METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "Bank" },
];

// India dates
const ist = (d = new Date()) => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
function periodRange(period) {
  const today = ist();
  const [y, m] = today.split("-").map(Number);
  if (period === "today") return { from: today, to: today };
  if (period === "last_month") {
    const first = new Date(Date.UTC(y, m - 2, 1));
    const last = new Date(Date.UTC(y, m - 1, 0));
    return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
  }
  if (period === "year") return { from: `${m >= 4 ? y : y - 1}-04-01`, to: today }; // Indian financial year
  return { from: `${today.slice(0, 7)}-01`, to: today };
}
const PERIODS = [
  { value: "today", label: "Today" },
  { value: "month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "year", label: "This year (Apr–)" },
];

function AddExpense({ open, onOpenChange, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ amount: "", category: "ELECTRICITY", method: "CASH", date: ist(), note: "" });
  const [key] = useState(newKey()); // one expense per dialog, even if Save is pressed twice
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const amount = toPaise(form.amount);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.post("/expenses", { amount, category: form.category, method: form.method, date: form.date, note: form.note.trim() || undefined }, { headers: { "Idempotency-Key": key } });
      toast.success(`${LABEL[form.category]}: ${inr(amount)} saved`);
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
      title="Add expense"
      description="Money spent running the shop. Stock bought from a supplier goes in Purchase bills instead."
      footer={
        <Button loading={saving} disabled={amount <= 0} onClick={save}>
          Save
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Amount ₹" inputMode="decimal" autoFocus value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^\d.]/g, "") })} />
        <Select label="For" value={form.category} onChange={set("category")} options={EXPENSE_CATEGORIES} />
        <Select label="Paid by" value={form.method} onChange={set("method")} options={METHODS} />
        <Input label="Date" type="date" max={ist()} value={form.date} onChange={set("date")} />
        <Input label="Note (optional)" placeholder="December rent, Raju's salary…" value={form.note} onChange={set("note")} className="sm:col-span-2" />
      </div>
      {error && <ErrorList error={error} className="mt-3" />}
    </Modal>
  );
}

export default function Expenses() {
  const toast = useToast();
  const [period, setPeriod] = useState("month");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const range = useMemo(() => periodRange(period), [period]);
  const { data, loading, error, reload } = useLoad(() => api.get(`/expenses?from=${range.from}&to=${range.to}`), [range.from, range.to]);

  const remove = async () => {
    setDeleting(true);
    try {
      await api.delete(`/expenses/${removing._id}`);
      toast.success("Expense deleted");
      setRemoving(null);
      reload();
    } catch (e) {
      toast.error(e.message || "Couldn't delete");
    } finally {
      setDeleting(false);
    }
  };

  const top = data?.byCategory?.[0];
  const columns = [
    { key: "date", header: "Date" },
    { key: "category", header: "For", cell: (r) => <span className="font-medium text-fg">{LABEL[r.category] || r.category}</span> },
    { key: "note", header: "Note", hideBelow: "md", cell: (r) => r.note || (r.source === "WHATSAPP" ? "From WhatsApp" : "—") },
    { key: "method", header: "Paid by", hideBelow: "sm", cell: (r) => METHODS.find((m) => m.value === r.method)?.label || r.method },
    { key: "amountPaise", header: "Amount", align: "right", cell: (r) => <span className="tabular-nums">{inr(r.amountPaise)}</span> },
    {
      key: "actions",
      header: "",
      align: "right",
      cell: (r) => (
        <Button size="sm" variant="ghost" icon={Trash2} aria-label="Delete expense" onClick={(e) => (e.stopPropagation(), setRemoving(r))} />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Expenses"
        description="Rent, salary, bijli and other running costs. Reports takes them off your gross profit to show net profit. On WhatsApp: “aaj 1200 bijli ka bill diya”."
        actions={
          <Button icon={Plus} onClick={() => setAdding(true)}>
            Add expense
          </Button>
        }
      />
      <Tabs tabs={PERIODS} value={period} onChange={setPeriod} className="mb-4" label="Period" />
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <StatCard label="Spent" value={data ? inr(data.totalPaise, { whole: true }) : "—"} loading={loading && !data} icon={Receipt} />
        <StatCard label="Entries" value={data ? data.rows.length : "—"} loading={loading && !data} />
        <StatCard label="Biggest" value={top ? `${top.label}: ${inr(top.totalPaise, { whole: true })}` : "—"} loading={loading && !data} />
      </div>
      {data?.byCategory?.length > 1 && (
        <Card className="mb-5">
          <CardHeader title="By category" />
          <CardBody>
            <ul className="flex flex-col gap-2">
              {data.byCategory.map((c) => (
                <li key={c.category} className="flex items-center gap-3 text-sm">
                  <span className="w-40 shrink-0 text-fg">{c.label}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3">
                    <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(2, (c.totalPaise / data.totalPaise) * 100)}%` }} />
                  </span>
                  <span className="w-28 text-right tabular-nums text-fg">{inr(c.totalPaise, { whole: true })}</span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
      <DataTable
        columns={columns}
        rows={data?.rows || []}
        loading={loading && !data}
        error={error?.message}
        onRetry={reload}
        defaultSort={{ key: "date", dir: "desc" }}
        empty={{ icon: Receipt, title: "No expenses in this period", description: "Add rent, salary, bijli and other costs to see your net profit in Reports." }}
        pageSize={20}
      />
      {adding && <AddExpense open={adding} onOpenChange={setAdding} onSaved={reload} />}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        title="Delete this expense?"
        description={removing ? `${LABEL[removing.category]} ${inr(removing.amountPaise)} on ${removing.date}` : ""}
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={remove}
      />
    </>
  );
}
