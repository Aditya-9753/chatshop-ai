import React, { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Camera, PencilLine } from "lucide-react";
import { Badge, Button, DataTable, Input, PageHeader, Select, Tabs } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { useBilling } from "../../features/billing/BillingContext";
import { BillingGate, Money, useLoad } from "../../features/billing/components";
import { emiApi } from "../../features/billing/api";

const B = "/dashboard/billing";
const VIEWS = [
  { value: "", label: "All" },
  { value: "DRAFT", label: "To check" },
  { value: "CONFIRMED", label: "Saved" },
  { value: "REVERSED", label: "Reversed" },
];
export const PURCHASE_STATUS = { DRAFT: ["warning", "To check"], CONFIRMED: ["success", "Saved"], REVERSED: ["danger", "Reversed"], DISCARDED: ["neutral", "Discarded"] };
export const SOURCE_LABELS = { WHATSAPP: "WhatsApp", DASHBOARD: "Upload", MANUAL: "Typed in" };
export const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

// Upload a bill photo / PDF and open the draft the AI read
export function UploadBill({ children = "Scan bill", variant = "primary" }) {
  const input = useRef(null);
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const pick = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await emiApi.post("/purchases/upload", form);
      const { bill } = res.data;
      if (bill.extraction?.error) toast.error("Couldn't read the bill automatically: please type it in");
      navigate(`${B}/purchases/${bill._id}`);
    } catch (error) {
      if (error.code === "DUPLICATE_FILE" && error.data?.billId) {
        toast.error(error.message);
        navigate(`${B}/purchases/${error.data.billId}`);
      } else toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <input ref={input} type="file" accept={ACCEPT} capture="environment" className="hidden" onChange={pick} />
      <Button icon={Camera} variant={variant} loading={busy} onClick={() => input.current?.click()}>
        {busy ? "Reading bill…" : children}
      </Button>
    </>
  );
}

function List() {
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = useBilling();
  const [status, setStatus] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const suppliers = useLoad(() => emiApi.get("/suppliers"), []);
  const { data, loading, error, reload } = useLoad(
    () => emiApi.get("/purchases", { status: status || undefined, supplierId: supplierId || undefined, from: from || undefined, to: to || undefined }),
    [status, supplierId, from, to]
  );

  const manual = async () => {
    try {
      const res = await emiApi.post("/purchases", {});
      navigate(`${B}/purchases/${res.data.bill._id}`);
    } catch (e) {
      toast.error(e.message);
    }
  };

  const columns = [
    {
      key: "purchaseNo",
      header: "Purchase",
      cell: (r) => (
        <span className="font-medium text-fg">
          {r.purchaseNo || "Draft"}
          <span className="ml-2 text-xs font-normal text-fg-muted">{SOURCE_LABELS[r.source]}</span>
        </span>
      ),
    },
    { key: "billDate", header: "Bill date", hideBelow: "sm", cell: (r) => r.billDate || "—" },
    { key: "supplier", header: "Supplier", sortValue: (r) => r.supplier?.name, cell: (r) => <span className="block max-w-48 truncate">{r.supplier?.name || "—"}</span> },
    { key: "billNo", header: "Bill no.", hideBelow: "md", cell: (r) => r.billNo || "—" },
    { key: "itemCount", header: "Items", align: "right", hideBelow: "md", cell: (r) => (r.unmatched ? <Badge tone="warning">{r.unmatched} to match</Badge> : r.itemCount) },
    { key: "totalPaise", header: "Total", align: "right", cell: (r) => (r.totalPaise == null ? "—" : <Money value={r.totalPaise} />) },
    { key: "due", header: "Unpaid", align: "right", hideBelow: "lg", sortValue: (r) => (r.totalPaise || 0) - (r.paidPaise || 0), cell: (r) => (r.status === "CONFIRMED" && r.totalPaise - r.paidPaise > 0 ? <Money value={r.totalPaise - r.paidPaise} /> : "—") },
    {
      key: "status",
      header: "Status",
      cell: (r) => {
        const [tone, label] = PURCHASE_STATUS[r.status] || ["neutral", r.status];
        return (
          <span className="flex flex-wrap items-center gap-1">
            <Badge tone={tone}>{label}</Badge>
            {r.duplicateOf?.length > 0 && r.status === "DRAFT" && <Badge tone="danger">Duplicate?</Badge>}
          </span>
        );
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="Purchase bills"
        description="Supplier bills: snap a photo or PDF, check what was read, and confirm to add the stock"
        actions={
          can("purchase.create") && (
            <div className="flex gap-2">
              <Button variant="secondary" icon={PencilLine} onClick={manual}>
                Type in
              </Button>
              <UploadBill />
            </div>
          )
        }
      />
      <Tabs tabs={VIEWS} value={status} onChange={setStatus} className="mb-4" label="Purchase status" />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Select label="Supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} options={[{ value: "", label: "All suppliers" }, ...(suppliers.data || []).map((s) => ({ value: s._id, label: s.name }))]} />
        <Input label="Bill date from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <Input label="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <DataTable
        columns={columns}
        rows={data || []}
        loading={loading && !data}
        error={error?.message}
        onRetry={reload}
        searchable
        searchPlaceholder="Purchase no., bill no. or supplier"
        searchText={(r) => [r.purchaseNo, r.billNo, r.supplier?.name].join(" ")}
        onRowClick={(r) => navigate(`${B}/purchases/${r._id}`)}
        empty={{
          title: "No purchase bills yet",
          description: (
            <>
              Scan a supplier bill here, or send its photo or PDF to your{" "}
              <Link className="text-accent underline" to="/dashboard/assistant">
                WhatsApp Assistant
              </Link>
              .
            </>
          ),
        }}
      />
    </>
  );
}

export default function Purchases() {
  return (
    <BillingGate perm="purchase.read">
      <List />
    </BillingGate>
  );
}
