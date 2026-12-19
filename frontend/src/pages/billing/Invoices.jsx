import React, { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { FileText, Plus } from "lucide-react";
import { Button, DataTable, PageHeader, Tabs } from "../../components/ui";
import { useBilling } from "../../features/billing/BillingContext";
import { BillingGate, FINANCE_LABELS, Money, StateBadge, useLoad } from "../../features/billing/components";
import { emiApi } from "../../features/billing/api";
import OrderDrawer from "../../features/orders/OrderDrawer";
import orderService from "../../services/order.service";
import { useToast } from "../../components/Toast";
import { FEATURES } from "../../config/features";

const B = "/dashboard/billing";
const VIEWS = [
  { value: "", label: "All" },
  { value: "DUE", label: "Unpaid & part paid" },
  { value: "OVERDUE", label: "Overdue" },
  ...(FEATURES.emi ? [{ value: "EMI_ACTIVE", label: "On EMI" }] : []),
  ...(FEATURES.approvals ? [{ value: "PENDING_APPROVAL", label: "Needs approval" }] : []),
  ...(FEATURES.emi ? [{ value: "NBFC_PENDING", label: "NBFC pending" }] : []),
  { value: "PAID", label: "Paid" },
  { value: "CANCELLED", label: "Cancelled" },
];

// With Orders hidden, bills that have no GST invoice behind them (WhatsApp
// counter bills made before Billing was set up, older orders) are listed here
// too, as rows shaped like invoices
const SHOW_COUNTER_BILLS = !FEATURES.inbox;
const ist = (d) => new Date(new Date(d).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
function counterRow(o) {
  const total = Math.round((o.total || 0) * 100);
  const paid = o.paymentStatus === "paid" ? total : Math.min(total, o.amountPaidPaise || 0);
  const status =
    o.status === "cancelled" ? "CANCELLED" : o.paymentStatus === "paid" ? "PAID" : paid > 0 ? "PARTIALLY_PAID" : o.paymentStatus === "refunded" ? "CANCELLED" : "UNPAID";
  return {
    _id: o._id,
    counter: o,
    invoiceNo: o.orderNumber,
    date: ist(o.createdAt),
    createdAt: o.createdAt,
    customer: o.customerId || { name: "Customer" },
    financeType: status === "PAID" ? "NONE" : "CREDIT",
    grossTotal: total,
    balanceDue: ["UNPAID", "PARTIALLY_PAID"].includes(status) ? total - paid : 0,
    status,
    lines: [],
  };
}
const COUNTER_VIEW = {
  "": () => true,
  DUE: (r) => r.status === "UNPAID" || r.status === "PARTIALLY_PAID",
  PAID: (r) => r.status === "PAID",
  CANCELLED: (r) => r.status === "CANCELLED",
};

function List() {
  const navigate = useNavigate();
  const { can, stores, isOwner } = useBilling();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState(VIEWS.some((v) => v.value === params.get("view")) ? params.get("view") : "");
  const query = status === "OVERDUE" ? { overdue: "true" } : status === "DUE" ? null : { status: status || undefined };
  const { data, loading, error, reload } = useLoad(
    // Pay-later invoices with money owed come from /dues (unpaid and part paid together)
    () => (query ? emiApi.get("/invoices", query) : emiApi.get("/dues").then((res) => ({ data: res.data.rows }))),
    [status]
  );
  const counter = useCounterBills(SHOW_COUNTER_BILLS && isOwner);
  const counterRows = (counter.rows || []).filter(COUNTER_VIEW[status] || (() => false));
  const rows = data ? [...data, ...counterRows] : null;
  const openId = params.get("bill");
  const openOrder = (counter.rows || []).find((r) => r._id === openId)?.counter || null;
  const setOpen = (id) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (id) next.set("bill", id);
        else next.delete("bill");
        return next;
      },
      { replace: true }
    );
  // A link to a bill that has a GST invoice goes to the invoice itself
  useEffect(() => {
    if (!openId || !counter.loaded || openOrder) return;
    orderService
      .getOrder(openId)
      .then((res) => {
        const o = res.data;
        if (o?.invoiceId) navigate(`${B}/invoices/${o.invoiceId}`, { replace: true });
        else if (o) counter.add(o);
      })
      .catch(() => setOpen(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, counter.loaded]);
  const today = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const overdue = (r) => ["UNPAID", "PARTIALLY_PAID"].includes(r.status) && r.balanceDue > 0 && r.dueDate && r.dueDate < today;
  const storeName = (id) => stores.find((s) => s._id === id)?.name;

  const columns = [
    {
      key: "invoiceNo",
      header: "Invoice",
      cell: (r) => (
        <span className="font-medium text-fg">
          {r.invoiceNo}
          {r.taxMode === "NONE" && <span className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-xs font-normal text-fg-muted">No GST</span>}
          {r.counter && <span className="ml-2 rounded bg-surface-2 px-1.5 py-0.5 text-xs font-normal text-fg-muted">Counter bill</span>}
          {r.returnedTotal > 0 && r.status !== "CANCELLED" && (
            <span className="ml-2 rounded bg-warning-soft px-1.5 py-0.5 text-xs font-normal text-warning-fg">{r.returnedTotal >= r.grossTotal ? "Returned" : "Part returned"}</span>
          )}
        </span>
      ),
    },
    { key: "date", header: "Date", hideBelow: "sm" },
    { key: "customer", header: "Customer", sortValue: (r) => r.customer?.name, cell: (r) => <span className="block max-w-48 truncate">{r.customer?.name}</span> },
    { key: "financeType", header: "Payment", hideBelow: "md", cell: (r) => FINANCE_LABELS[r.financeType] },
    { key: "storeId", header: "Store", hideBelow: "lg", cell: (r) => storeName(r.storeId) || "—" },
    { key: "grossTotal", header: "Amount", align: "right", cell: (r) => <Money value={r.grossTotal} /> },
    { key: "balanceDue", header: "Due", align: "right", hideBelow: "md", cell: (r) => (r.balanceDue > 0 && r.status !== "CANCELLED" ? <span><Money value={r.balanceDue} /><span className="block text-xs text-fg-muted">by {r.dueDate}</span></span> : "—") },
    { key: "status", header: "Status", cell: (r) => (overdue(r) ? <StateBadge status="OVERDUE" label="Overdue" /> : <StateBadge status={r.status} />) },
  ];

  return (
    <>
      <PageHeader
        title="Sale bills"
        description="GST invoices and bills without GST for counter sales"
        actions={
          can("invoice.create") && (
            <Button as={Link} to={`${B}/sale`} icon={Plus}>
              New sale
            </Button>
          )
        }
      />
      <Tabs tabs={VIEWS} value={status} onChange={setStatus} className="mb-4" label="Invoice status" />
      <DataTable
        columns={columns}
        rows={rows || []}
        loading={loading && !data}
        error={error?.message}
        onRetry={reload}
        searchable
        searchPlaceholder="Invoice no., customer, phone or IMEI"
        searchText={(r) => [r.invoiceNo, r.customer?.name, r.customer?.phone, ...(r.lines || []).map((l) => l.imei)].join(" ")}
        onRowClick={(r) => (r.counter ? setOpen(r._id) : navigate(`${B}/invoices/${r._id}`))}
        defaultSort={SHOW_COUNTER_BILLS ? { key: "date", dir: "desc" } : { key: "invoiceNo", dir: "desc" }}
        empty={{ icon: FileText, title: "No invoices yet", description: "Invoices appear here as soon as a sale is made." }}
        pageSize={15}
      />
      <OrderDrawer
        order={openOrder}
        open={!!openOrder}
        onOpenChange={(open) => !open && setOpen(null)}
        onUpdate={async (order, changes) => {
          try {
            const res = await orderService.updateOrderStatus(order._id, changes);
            counter.replace(res.data);
            toast.success(changes.status === "cancelled" ? "Bill cancelled, stock put back" : "Bill updated");
          } catch (err) {
            toast.error(err.message || "Couldn't update the bill");
          }
        }}
        onDelete={async (order) => {
          try {
            await orderService.deleteOrder(order._id);
            counter.remove(order._id);
            setOpen(null);
            toast.success("Bill deleted");
          } catch (err) {
            toast.error(err.message || "Couldn't delete the bill");
          }
        }}
      />
    </>
  );
}

// The shop's bills that have no GST invoice (owner only: the orders API is the
// owner's), newest 200
function useCounterBills(enabled) {
  const [orders, setOrders] = useState(null);
  useEffect(() => {
    if (!enabled) return;
    orderService
      .getOrders({ withoutInvoice: "true", limit: 200 })
      .then((res) => setOrders(res.data || []))
      .catch(() => setOrders([]));
  }, [enabled]);
  return {
    rows: enabled ? (orders || []).map(counterRow) : [],
    loaded: !enabled || orders !== null,
    add: (o) => setOrders((list) => [o, ...(list || []).filter((x) => x._id !== o._id)]),
    replace: (o) => setOrders((list) => (list || []).map((x) => (x._id === o._id ? o : x))),
    remove: (id) => setOrders((list) => (list || []).filter((x) => x._id !== id)),
  };
}

export default function Invoices() {
  return (
    <BillingGate perm="invoice.read">
      <List />
    </BillingGate>
  );
}
