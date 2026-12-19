import React, { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, IndianRupee, Pencil, Plus, Undo2 } from "lucide-react";
import { Badge, Button, Card, CardBody, CardHeader, DataTable, ErrorState, Input, Modal, PageHeader, PageLoader, Select, Textarea } from "../../components/ui";
import { useAuth } from "../../context/AuthContext";
import PartiesTabs from "../../features/customers/PartiesTabs";
import { useToast } from "../../components/Toast";
import { formatDateTime } from "../../utils/format";
import { useBilling } from "../../features/billing/BillingContext";
import { BillingGate, ErrorList, Money, Stat, useLoad } from "../../features/billing/components";
import { emiApi, fromPaise, inr, newKey, toPaise } from "../../features/billing/api";
import { PURCHASE_STATUS } from "./Purchases";

const B = "/dashboard/billing";

function SupplierForm({ supplier, open, onOpenChange, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: supplier?.name || "", phone: supplier?.phone || "", gstin: supplier?.gstin || "", address: supplier?.address || "", notes: supplier?.notes || "" });
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim() !== "" || supplier));
      const res = supplier ? await emiApi.patch(`/suppliers/${supplier._id}`, body) : await emiApi.post("/suppliers", body);
      toast.success(supplier ? "Supplier updated" : "Supplier added");
      onOpenChange(false);
      onSaved(res.data);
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
      title={supplier ? `Edit ${supplier.name}` : "Add supplier"}
      footer={
        <Button loading={saving} disabled={!form.name.trim()} onClick={save}>
          Save
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Name" required value={form.name} onChange={set("name")} className="sm:col-span-2" />
        <Input label="Phone" value={form.phone} onChange={set("phone")} />
        <Input label="GSTIN" value={form.gstin} onChange={set("gstin")} />
        <Textarea label="Address" value={form.address} onChange={set("address")} className="sm:col-span-2" />
        <Textarea label="Notes" value={form.notes} onChange={set("notes")} className="sm:col-span-2" />
      </div>
      {error && <ErrorList error={error} className="mt-3" />}
    </Modal>
  );
}

const PAY_METHODS = [
  { value: "CASH", label: "Cash" },
  { value: "UPI", label: "UPI" },
  { value: "BANK", label: "Bank transfer / cheque" },
];
const PAY_LABEL = { CASH: "Cash", UPI: "UPI", BANK: "Bank" };
const todayIst = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

// Money paid to the supplier: what you owe goes down
function PaySupplier({ supplier, open, onOpenChange, onDone }) {
  const toast = useToast();
  const [form, setForm] = useState({ amount: String(fromPaise(supplier.payablePaise)), method: "CASH", date: todayIst(), note: "" });
  const [key] = useState(newKey()); // one payment per dialog, even if Save is pressed twice
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const amount = toPaise(form.amount);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await emiApi.post(
        `/suppliers/${supplier._id}/payments`,
        { amount, method: form.method, date: form.date, note: form.note.trim() || undefined, expectedPayable: supplier.payablePaise },
        key
      );
      toast.success(`${res.data.payment.paymentNo}: ${inr(amount)} paid. ${inr(res.data.supplier.payablePaise)} still owed.`);
      onOpenChange(false);
      onDone();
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
      title={`Pay ${supplier.name}`}
      description={`You owe ${inr(supplier.payablePaise)}`}
      footer={
        <Button loading={saving} disabled={amount <= 0 || amount > supplier.payablePaise} onClick={save}>
          Save payment
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Amount ₹" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^\d.]/g, "") })} />
        <Select label="Paid by" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} options={PAY_METHODS} />
        <Input label="Date" type="date" max={todayIst()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
        <Input label="Note" placeholder="Cheque no., UTR…" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
      </div>
      {amount > supplier.payablePaise && <p className="mt-2 text-sm text-danger-fg">More than you owe ({inr(supplier.payablePaise)}).</p>}
      {error && <ErrorList error={error} className="mt-3" />}
    </Modal>
  );
}

function ReversePayment({ supplier, payment, onDone }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await emiApi.post(`/suppliers/${supplier._id}/payments/${payment._id}/reverse`, { reason: reason.trim() });
      toast.success(`${payment.paymentNo} undone: ${inr(payment.amountPaise)} owed again`);
      setOpen(false);
      onDone();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="ghost" icon={Undo2} onClick={() => setOpen(true)}>
        Undo
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={`Undo payment ${payment.paymentNo}?`}
        description={`${inr(payment.amountPaise)} will be owed to ${supplier.name} again.`}
        footer={
          <Button variant="danger" loading={saving} disabled={reason.trim().length < 3} onClick={submit}>
            Undo payment
          </Button>
        }
      >
        <Textarea label="Reason" placeholder="Entered twice, wrong amount…" value={reason} onChange={(e) => setReason(e.target.value)} />
        {error && <ErrorList error={error} className="mt-3" />}
      </Modal>
    </>
  );
}

function List() {
  const navigate = useNavigate();
  const { can } = useBilling();
  const { user } = useAuth();
  const [adding, setAdding] = useState(false);
  const { data, loading, error, reload } = useLoad(() => emiApi.get("/suppliers"), []);
  const due = (data || []).reduce((a, s) => a + (s.payablePaise || 0), 0);
  const columns = [
    { key: "name", header: "Supplier", cell: (r) => <span className="font-medium text-fg">{r.name}</span> },
    { key: "phone", header: "Phone", hideBelow: "md", cell: (r) => r.phone || "—" },
    { key: "gstin", header: "GSTIN", hideBelow: "lg", cell: (r) => r.gstin || "—" },
    { key: "billCount", header: "Bills", align: "right", hideBelow: "sm" },
    { key: "totalPurchasedPaise", header: "Bought", align: "right", hideBelow: "md", cell: (r) => <Money value={r.totalPurchasedPaise} whole /> },
    { key: "lastPurchaseAt", header: "Last bill", hideBelow: "lg", cell: (r) => (r.lastPurchaseAt ? formatDateTime(r.lastPurchaseAt) : "—") },
    { key: "payablePaise", header: "You owe", align: "right", cell: (r) => (r.payablePaise > 0 ? <Money value={r.payablePaise} /> : <span className="text-fg-muted">—</span>) },
  ];
  return (
    <>
      <PageHeader
        title={user?.role === "staff" ? "Suppliers" : "Parties"}
        description={data ? `You owe suppliers ${new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(due / 100)} in all` : "Who you buy from and what you owe them"}
        actions={
          can("supplier.manage") && (
            <Button icon={Plus} onClick={() => setAdding(true)}>
              Add supplier
            </Button>
          )
        }
      />
      <PartiesTabs value="suppliers" />
      <DataTable
        columns={columns}
        rows={data || []}
        loading={loading && !data}
        error={error?.message}
        onRetry={reload}
        searchable
        searchPlaceholder="Name, phone or GSTIN"
        searchText={(r) => [r.name, r.phone, r.gstin].join(" ")}
        onRowClick={(r) => navigate(`${B}/suppliers/${r._id}`)}
        defaultSort={{ key: "payablePaise", dir: "desc" }}
        empty={{ title: "No suppliers yet", description: "They are added when you confirm their first bill, or add one here." }}
      />
      {adding && <SupplierForm open={adding} onOpenChange={setAdding} onSaved={(s) => navigate(`${B}/suppliers/${s._id}`)} />}
    </>
  );
}

function Detail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can } = useBilling();
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const { data, loading, error, reload } = useLoad(() => emiApi.get(`/suppliers/${id}`), [id]);
  if (loading && !data) return <PageLoader />;
  if (error && !data) return <ErrorState title="Couldn't open this supplier" description={error.message} onRetry={reload} />;
  const { supplier, bills, items, payments = [] } = data;
  const columns = [
    { key: "purchaseNo", header: "Purchase", cell: (r) => <span className="font-medium text-fg">{r.purchaseNo || "Draft"}</span> },
    { key: "billDate", header: "Bill date", cell: (r) => r.billDate || "—" },
    { key: "billNo", header: "Bill no.", hideBelow: "sm", cell: (r) => r.billNo || "—" },
    { key: "totalPaise", header: "Total", align: "right", cell: (r) => (r.totalPaise == null ? "—" : <Money value={r.totalPaise} />) },
    { key: "paidPaise", header: "Paid", align: "right", hideBelow: "md", cell: (r) => <Money value={r.paidPaise} /> },
    {
      key: "status",
      header: "Status",
      cell: (r) => {
        const [tone, label] = PURCHASE_STATUS[r.status] || ["neutral", r.status];
        return <Badge tone={tone}>{label}</Badge>;
      },
    },
  ];
  return (
    <>
      <Link to={`${B}/suppliers`} className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Suppliers
      </Link>
      <PageHeader
        title={supplier.name}
        description={[supplier.phone, supplier.gstin].filter(Boolean).join(" · ") || "No phone or GSTIN saved"}
        actions={
          <>
            {can("supplier.manage") && (
              <Button variant="secondary" icon={Pencil} onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            {can("supplier.pay") && supplier.payablePaise > 0 && (
              <Button icon={IndianRupee} onClick={() => setPaying(true)}>
                Record payment
              </Button>
            )}
          </>
        }
      />
      <Card className="mb-5">
        <CardBody>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="You owe">
              <Money value={supplier.payablePaise} />
            </Stat>
            <Stat label="Bought in all">
              <Money value={supplier.totalPurchasedPaise} />
            </Stat>
            <Stat label="Bills">{supplier.billCount}</Stat>
            <Stat label="Last bill">{supplier.lastPurchaseAt ? formatDateTime(supplier.lastPurchaseAt) : "—"}</Stat>
          </dl>
          {supplier.address && <p className="mt-3 text-sm text-fg-muted">{supplier.address}</p>}
        </CardBody>
      </Card>
      <Card className="mb-5">
        <CardHeader title="Bills" />
        <DataTable columns={columns} rows={bills} onRowClick={(r) => navigate(`${B}/purchases/${r._id}`)} defaultSort={{ key: "billDate", dir: "desc" }} empty={{ title: "No bills yet" }} />
      </Card>
      <Card className="mb-5">
        <CardHeader title="Payments to them" description="Each payment lowers what you owe" />
        <DataTable
          columns={[
            { key: "paymentNo", header: "Payment", cell: (r) => <span className={r.status === "REVERSED" ? "text-fg-muted line-through" : "font-medium text-fg"}>{r.paymentNo}</span> },
            { key: "date", header: "Date" },
            { key: "method", header: "By", hideBelow: "sm", cell: (r) => PAY_LABEL[r.method] || r.method },
            { key: "note", header: "Note", hideBelow: "md", cell: (r) => r.note || (r.source === "WHATSAPP" ? "From WhatsApp" : "—") },
            { key: "amountPaise", header: "Amount", align: "right", cell: (r) => <Money value={r.amountPaise} /> },
            {
              key: "status",
              header: "",
              align: "right",
              cell: (r) =>
                r.status === "REVERSED" ? <Badge tone="neutral">Undone</Badge> : can("supplier.pay") ? <ReversePayment supplier={supplier} payment={r} onDone={reload} /> : null,
            },
          ]}
          rows={payments}
          defaultSort={{ key: "date", dir: "desc" }}
          empty={{ title: "No payments yet", description: supplier.payablePaise > 0 ? "Record a payment when you pay them." : undefined }}
        />
      </Card>
      <Card>
        <CardHeader title="Their item names" description="Learnt from confirmed bills: the next bill from this supplier is matched by itself" />
        <DataTable
          columns={[
            { key: "name", header: "On their bill" },
            { key: "productName", header: "Your product", cell: (r) => r.productName || "—" },
            { key: "unit", header: "Billed in", cell: (r) => r.unit || "—" },
            { key: "timesUsed", header: "Times", align: "right" },
          ]}
          rows={items}
          empty={{ title: "Nothing learnt yet" }}
        />
      </Card>
      {editing && <SupplierForm supplier={supplier} open={editing} onOpenChange={setEditing} onSaved={reload} />}
      {paying && <PaySupplier supplier={supplier} open={paying} onOpenChange={setPaying} onDone={reload} />}
    </>
  );
}

export default function Suppliers() {
  const { id } = useParams();
  return <BillingGate perm="supplier.read">{id ? <Detail /> : <List />}</BillingGate>;
}
