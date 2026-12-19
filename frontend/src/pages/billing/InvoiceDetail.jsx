import React, { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { FEATURES } from "../../config/features";
import { ArrowLeft, Ban, BellRing, CalendarClock, FileDown, Printer, Send, Undo2, Wallet } from "lucide-react";
import { Alert, Button, Card, CardBody, CardHeader, DetailRow, ErrorState, Input, Modal, PageHeader, PageLoader, Select, Textarea } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { formatDateTime } from "../../utils/format";
import { useBilling } from "../../features/billing/BillingContext";
import { APPROVAL_LABELS, BillingGate, ErrorList, FINANCE_LABELS, METHOD_LABELS, METHOD_OPTIONS, Money, StateBadge, useLoad } from "../../features/billing/components";
import { emiApi, fromPaise, inr, newKey, toPaise } from "../../features/billing/api";
import { printTaxInvoice } from "../../features/billing/printInvoice";

const B = "/dashboard/billing";

function CancelRequest({ invoice, onDone }) {
  const toast = useToast();
  // The owner's own cancel goes through at once; staff send it to the owner
  const { isOwner } = useBilling();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await emiApi.post(`/invoices/${invoice._id}/cancel-request`, { reason });
      toast.success(res.data?.status === "APPROVED" ? "Bill cancelled" : "Cancellation sent to the owner");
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
      <Button variant="secondary" icon={Ban} onClick={() => setOpen(true)}>
        {isOwner ? "Cancel bill" : "Request cancellation"}
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={`Cancel ${invoice.invoiceNo}?`}
        description={`${isOwner ? "It is cancelled right away." : "The shop owner approves it."} Stock goes back to the shop and the bill's entries are reversed. Not possible once an EMI or NBFC payout has come in.`}
        footer={
          <Button variant="danger" loading={saving} disabled={reason.trim().length < 3} onClick={submit}>
            {isOwner ? "Cancel bill" : "Send for approval"}
          </Button>
        }
      >
        <Textarea label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} />
        {error && <ErrorList error={error} className="mt-3" />}
      </Modal>
    </>
  );
}

const OPEN = ["UNPAID", "PARTIALLY_PAID"];
const PURPOSE_LABELS = { SALE: "At sale", EMI: "EMI", FORECLOSURE: "Foreclosure", DUE: "Later payment" };

function InvoicePdfActions({ invoice }) {
  const toast = useToast();
  const [downloading, setDownloading] = useState(false);

  const download = async () => {
    setDownloading(true);
    try {
      const blob = await emiApi.download(`/invoices/${invoice._id}/pdf`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Invoice-${String(invoice.invoiceNo).replace(/[^\w.-]/g, "_")}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(error.message || "Couldn't download invoice PDF");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <Button variant="secondary" icon={FileDown} loading={downloading} onClick={download}>
        Download PDF
      </Button>
    </>
  );
}

// Money for a pay-later sale, taken after the sale
function CollectDue({ invoice, onDone }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ method: "UPI", amount: "", txnRef: "" });
  const [key, setKey] = useState(newKey());
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const start = () => {
    setForm({ method: "UPI", amount: String(fromPaise(invoice.balanceDue)), txnRef: "" });
    setKey(newKey()); // one receipt per dialog, even if Save is pressed twice
    setError(null);
    setOpen(true);
  };
  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await emiApi.post(`/invoices/${invoice._id}/payments`, { method: form.method, amount: toPaise(form.amount), txnRef: form.txnRef || undefined }, key);
      toast.success(res.data.invoice?.status === "PAID" ? `${res.data.payment.receiptNo}: fully paid` : `${res.data.payment.receiptNo}: ${inr(res.data.invoice?.balanceDue ?? 0)} still due`);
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
      <Button icon={Wallet} onClick={start}>
        Collect payment
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={`Collect for ${invoice.invoiceNo}`}
        description={`${inr(invoice.balanceDue)} due${invoice.dueDate ? ` by ${invoice.dueDate}` : ""}`}
        footer={
          <Button loading={saving} disabled={toPaise(form.amount) <= 0} onClick={submit}>
            Save receipt
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Method" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} options={METHOD_OPTIONS} />
          <Input label="Amount ₹" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^\d.]/g, "") })} />
          {form.method !== "CASH" && <Input label="Reference" placeholder="UPI / card / UTR" className="sm:col-span-2" value={form.txnRef} onChange={(e) => setForm({ ...form, txnRef: e.target.value })} />}
        </div>
        {error && <ErrorList error={error} className="mt-3" />}
      </Modal>
    </>
  );
}

// The bill as a WhatsApp message from the shopkeeper's own WhatsApp (wa.me
// opens the customer's chat with it typed; no business number needed)
const rs = (paise) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format((paise || 0) / 100)}`;
function billMessage(invoice, shopName, owing) {
  const name = invoice.customer?.name;
  return [
    `Namaste${name && !/walk-in/i.test(name) ? ` ${name} ji` : ""} 🙏`,
    `${shopName ? `${shopName}: ` : ""}Bill ${invoice.invoiceNo} (${invoice.date})`,
    ...(invoice.lines || []).slice(0, 15).map((l) => `• ${l.name || "Item"} × ${l.qty ?? 1}${l.unit && l.unit !== "pc" ? ` ${l.unit}` : ""}`),
    `Total: ${rs(invoice.grossTotal)}`,
    owing ? `Baaki: ${rs(invoice.balanceDue)}${invoice.dueDate ? ` (by ${invoice.dueDate})` : ""}` : "Payment mil gaya ✅",
    "Dhanyavaad!",
  ].join("\n");
}
function waLink(phone, text) {
  const digits = String(phone || "").replace(/\D/g, "");
  const to = digits.length === 10 ? `91${digits}` : digits.length > 10 ? digits : "";
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}
function ShareBill({ invoice, shopName, owing }) {
  return (
    <Button variant="secondary" icon={Send} onClick={() => window.open(waLink(invoice.customer?.phone, billMessage(invoice, shopName, owing)), "_blank", "noopener")}>
      {owing ? "Send bill & reminder" : "Send on WhatsApp"}
    </Button>
  );
}

// Some items came back: pick what and how many; the server works out the
// money (off what is still owed first, the rest refunded)
const RETURNABLE = ["PAID", "UNPAID", "PARTIALLY_PAID"];
const left = (l) => Math.round((l.qty - (l.returnedQty || 0)) * 1000) / 1000;
const canReturn = (invoice) => RETURNABLE.includes(invoice.status) && ["NONE", "CREDIT"].includes(invoice.financeType) && invoice.lines.some((l) => left(l) > 0);

function ReturnItems({ invoice, onDone }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState({});
  const [refundMethod, setRefundMethod] = useState("CASH");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [key, setKey] = useState(newKey());
  const items = Object.entries(qty)
    .map(([index, q]) => ({ index: Number(index), qty: Number(q) }))
    .filter((i) => i.qty > 0);
  const itemsKey = JSON.stringify(items);

  useEffect(() => {
    if (!open || !items.length) {
      setPreview(null);
      return undefined;
    }
    let live = true;
    const t = setTimeout(() => {
      emiApi
        .post(`/invoices/${invoice._id}/returns/preview`, { items })
        .then((res) => live && (setPreview(res.data), setError(null)))
        .catch((e) => live && (setPreview(null), setError(e)));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, itemsKey]);

  const start = () => {
    setQty({});
    setReason("");
    setRefundMethod("CASH");
    setPreview(null);
    setError(null);
    setKey(newKey()); // one return per dialog, even if Save is pressed twice
    setOpen(true);
  };
  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await emiApi.post(`/invoices/${invoice._id}/returns`, { items, refundMethod, reason: reason.trim() || undefined, expectedTotal: preview.total }, key);
      const r = res.data.return;
      toast.success(`${r.returnNo}: ${inr(r.total)} returned${r.refund ? `. Give back ${inr(r.refund)}` : ""}`);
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
      <Button variant="secondary" icon={Undo2} onClick={start}>
        Return items
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={`Return from ${invoice.invoiceNo}`}
        description="Items come back into stock. The money comes off what the customer still owes on this bill first; the rest is refunded."
        footer={
          <Button loading={saving} disabled={!preview || !items.length} onClick={submit}>
            Save return
          </Button>
        }
      >
        <ul className="divide-y divide-line rounded-lg border border-line">
          {invoice.lines.map((l, i) => {
            const max = left(l);
            if (max <= 0) return null;
            return (
              <li key={i} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate text-fg">{l.name}</span>
                  <span className="text-caption text-fg-muted">
                    Sold {l.qty}
                    {l.unit && l.unit !== "pc" ? ` ${l.unit}` : ""}
                    {l.returnedQty ? ` · ${l.returnedQty} already back` : ""} · {inr(l.gross)}
                  </span>
                </span>
                {l.imei ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={Number(qty[i]) === 1} onChange={(e) => setQty({ ...qty, [i]: e.target.checked ? 1 : 0 })} />
                    Back
                  </label>
                ) : (
                  <Input
                    aria-label={`Quantity of ${l.name} returned`}
                    inputMode="decimal"
                    placeholder="0"
                    className="w-24"
                    value={qty[i] ?? ""}
                    onChange={(e) => {
                      const v = e.target.value.replace(/[^\d.]/g, "");
                      setQty({ ...qty, [i]: Number(v) > max ? String(max) : v });
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {preview && (
          <dl className="mt-4 grid grid-cols-2 gap-y-1 text-sm">
            <dt className="text-fg-muted">Return value</dt>
            <dd className="text-right font-semibold tabular-nums">{inr(preview.total)}</dd>
            {preview.dueReduced > 0 && (
              <>
                <dt className="text-fg-muted">Off what they owe</dt>
                <dd className="text-right tabular-nums">{inr(preview.dueReduced)}</dd>
              </>
            )}
            {preview.refund > 0 && (
              <>
                <dt className="font-medium text-fg">Give back to customer</dt>
                <dd className="text-right font-semibold tabular-nums">{inr(preview.refund)}</dd>
              </>
            )}
          </dl>
        )}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {preview?.refund > 0 && (
            <Select
              label="Refund by"
              value={refundMethod}
              onChange={(e) => setRefundMethod(e.target.value)}
              options={[
                { value: "CASH", label: "Cash" },
                { value: "UPI", label: "UPI" },
                { value: "BANK", label: "Bank" },
              ]}
            />
          )}
          <Input label="Reason (optional)" placeholder="Damaged, wrong size…" value={reason} onChange={(e) => setReason(e.target.value)} className={preview?.refund > 0 ? "" : "sm:col-span-2"} />
        </div>
        {error && <ErrorList error={error} className="mt-3" />}
      </Modal>
    </>
  );
}

function RemindDue({ invoice }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await emiApi.post(`/invoices/${invoice._id}/remind`, {});
      toast.success("Reminder queued: it goes out on WhatsApp in a few minutes");
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant="secondary" icon={BellRing} loading={busy} onClick={send}>
      Send reminder
    </Button>
  );
}

function Detail() {
  const { id } = useParams();
  const [params] = useSearchParams();
  // With Approvals hidden only the owner cancels bills (staff requests would wait unseen)
  const { can, tenant, isOwner } = useBilling();
  const toast = useToast();
  const { data, loading, error, reload } = useLoad(() => emiApi.get(`/invoices/${id}`), [id]);
  const printed = useRef(false);
  // Bills made before terms were saved print the shop's current terms
  const printBill = (format) => printTaxInvoice({ ...data, terms: tenant?.invoiceTerms, format }) || toast.error("Allow pop-ups to print the bill");

  useEffect(() => {
    if (data && params.get("print") === "1" && !printed.current) {
      printed.current = true;
      printTaxInvoice({ ...data, terms: tenant?.invoiceTerms });
    }
  }, [data, params, tenant]);

  if (loading && !data) return <PageLoader />;
  if (error) return <ErrorState description={error.message} onRetry={reload} />;
  const { invoice, payments, contract, nbfcCase, approvals, store } = data;
  const pendingCancel = approvals.some((a) => a.type === "INVOICE_CANCEL" && a.status === "PENDING");
  const owing = OPEN.includes(invoice.status) && invoice.balanceDue > 0;
  const noGst = invoice.taxMode === "NONE";

  return (
    <>
      <Link to={`${B}/invoices`} className="mb-3 inline-flex items-center gap-1 text-caption text-fg-muted hover:text-fg">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Sale bills
      </Link>
      <PageHeader
        title={`Invoice ${invoice.invoiceNo}`}
        description={`${invoice.date} · ${store?.name || ""} · ${FINANCE_LABELS[invoice.financeType]}${noGst ? " · Without GST" : ""}`}
        actions={
          <>
            <StateBadge status={invoice.overdue ? "OVERDUE" : invoice.status} label={invoice.overdue ? "Overdue" : undefined} />
            {FEATURES.inbox ? owing && can("payment.collect") && <RemindDue invoice={invoice} /> : <ShareBill invoice={invoice} shopName={tenant?.name} owing={owing} />}
            {owing && can("payment.collect") && <CollectDue invoice={invoice} onDone={reload} />}
            {can("invoice.return") && canReturn(invoice) && <ReturnItems invoice={invoice} onDone={reload} />}
            {can("approval.create") && (isOwner || FEATURES.approvals) && invoice.status !== "CANCELLED" && !pendingCancel && <CancelRequest invoice={invoice} onDone={reload} />}
            <InvoicePdfActions invoice={invoice} />
            <Button variant="secondary" icon={Printer} onClick={() => printBill("thermal")} title="3-inch counter printer">
              Print 3-inch
            </Button>
            <Button icon={Printer} onClick={() => printBill("a4")}>
              Print A4
            </Button>
          </>
        }
      />
      {owing && (
        <Alert tone={invoice.overdue ? "danger" : "warning"} className="mb-4" title={`${inr(invoice.balanceDue)} still due`}>
          {invoice.overdue ? `Was due on ${invoice.dueDate}.` : `Due by ${invoice.dueDate}.`} Paid so far: {inr(invoice.amountPaid)} of {inr(invoice.grossTotal)}.
        </Alert>
      )}
      {pendingCancel && (
        <Alert tone="warning" className="mb-4">
          A cancellation request is waiting for approval.
        </Alert>
      )}
      {invoice.status === "CANCELLED" && (
        <Alert tone="danger" className="mb-4" title="Cancelled">
          {invoice.cancelReason}
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader title="Items" description={noGst ? "Bill without GST: no tax charged" : invoice.interState ? "Inter-state: IGST" : "Intra-state: CGST + SGST"} />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-y border-line bg-surface-2/60 text-xs text-fg-muted">
                  <tr>
                    <th className="px-5 py-2 text-left font-medium">Item</th>
                    <th className="px-3 py-2 text-left font-medium">HSN</th>
                    {!noGst && <th className="px-3 py-2 text-right font-medium">Taxable</th>}
                    {!noGst && <th className="px-3 py-2 text-right font-medium">GST</th>}
                    <th className="px-5 py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {invoice.lines.map((l, i) => (
                    <tr key={i} className="border-b border-line">
                      <td className="px-5 py-2.5">
                        <span className="block text-fg">{l.name}{l.qty > 1 ? ` × ${l.qty}` : ""}</span>
                        {l.imei && <span className="block font-mono text-xs text-fg-muted">IMEI {l.imei}</span>}
                        {l.returnedQty > 0 && <span className="block text-xs font-medium text-warning-fg">Returned {l.returnedQty}{l.unit && l.unit !== "pc" ? ` ${l.unit}` : ""}</span>}
                      </td>
                      <td className="px-3 py-2.5 text-fg-muted">{l.hsn || "—"}</td>
                      {!noGst && <td className="px-3 py-2.5 text-right">{inr(l.taxable)}</td>}
                      {!noGst && (
                        <td className="px-3 py-2.5 text-right">
                          {inr(l.cgst + l.sgst + l.igst)} <span className="text-xs text-fg-muted">({l.gstRatePct}%)</span>
                        </td>
                      )}
                      <td className="px-5 py-2.5 text-right font-medium">{inr(l.gross)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <CardBody className="pt-4">
              <dl className="ml-auto grid max-w-xs grid-cols-2 gap-y-1 text-sm">
                {noGst ? (
                  <>
                    <dt className="text-fg-muted">GST</dt>
                    <dd className="text-right text-fg-muted">Not charged</dd>
                  </>
                ) : (
                  <>
                    <dt className="text-fg-muted">Taxable</dt>
                    <dd className="text-right tabular-nums">{inr(invoice.taxable)}</dd>
                  </>
                )}
                {noGst ? null : invoice.igst > 0 ? (
                  <>
                    <dt className="text-fg-muted">IGST</dt>
                    <dd className="text-right tabular-nums">{inr(invoice.igst)}</dd>
                  </>
                ) : (
                  <>
                    <dt className="text-fg-muted">CGST</dt>
                    <dd className="text-right tabular-nums">{inr(invoice.cgst)}</dd>
                    <dt className="text-fg-muted">SGST</dt>
                    <dd className="text-right tabular-nums">{inr(invoice.sgst)}</dd>
                  </>
                )}
                <dt className="border-t border-line pt-1 font-semibold">Total</dt>
                <dd className="border-t border-line pt-1 text-right font-semibold tabular-nums">{inr(invoice.grossTotal)}</dd>
                {invoice.returnedTotal > 0 && (
                  <>
                    <dt className="text-fg-muted">Returned</dt>
                    <dd className="text-right tabular-nums text-fg-muted">− {inr(invoice.returnedTotal)}</dd>
                    <dt className="font-semibold">Net sale</dt>
                    <dd className="text-right font-semibold tabular-nums">{inr(invoice.grossTotal - invoice.returnedTotal)}</dd>
                  </>
                )}
              </dl>
            </CardBody>
          </Card>

          {invoice.returns?.length > 0 && (
            <Card>
              <CardHeader title="Returns" />
              <CardBody className="px-0">
                <ul className="divide-y divide-line">
                  {invoice.returns.map((r) => (
                    <li key={r._id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-fg">{r.returnNo}</span>
                        <span className="block text-caption text-fg-muted">
                          {r.lines.map((l) => `${l.name} × ${l.qty}`).join(", ")} · {formatDateTime(r.createdAt)}
                          {r.createdByName ? ` · ${r.createdByName}` : ""}
                          {r.reason ? ` · ${r.reason}` : ""}
                        </span>
                        <span className="block text-caption text-fg-muted">
                          {r.dueReduced > 0 ? `${inr(r.dueReduced)} off udhaar` : ""}
                          {r.dueReduced > 0 && r.refund > 0 ? " · " : ""}
                          {r.refund > 0 ? `${inr(r.refund)} refunded (${METHOD_LABELS[r.refundMethod] || r.refundMethod})` : ""}
                        </span>
                      </span>
                      <Money value={r.total} className="w-28 text-right font-medium" />
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader title="Payments" />
            <CardBody className="px-0">
              {payments.length === 0 ? (
                <p className="px-5 text-caption text-fg-muted">{invoice.financeType === "CREDIT" ? "Nothing paid yet." : "Nothing received at the counter: fully financed."}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {payments.map((p) => (
                    <li key={p._id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-fg">{p.receiptNo}</span>
                        <span className="block text-caption text-fg-muted">
                          {PURPOSE_LABELS[p.purpose]} · {METHOD_LABELS[p.method]}
                          {p.txnRef ? ` · ${p.txnRef}` : ""} · {formatDateTime(p.createdAt)}
                        </span>
                      </span>
                      <StateBadge status={p.status} />
                      <Money value={p.amount} className="w-28 text-right font-medium" />
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader title="Customer" />
            <CardBody>
              <dl className="divide-y divide-line">
                <DetailRow label="Name">{invoice.customer?.name}</DetailRow>
                <DetailRow label="Mobile">{invoice.customer?.phone || "—"}</DetailRow>
                <DetailRow label="PAN">{invoice.customer?.pan || "—"}</DetailRow>
                <DetailRow label="State code">{invoice.customer?.stateCode || "—"}</DetailRow>
                {invoice.financeType === "CREDIT" && (
                  <>
                    <DetailRow label="Paid">{inr(invoice.amountPaid)}</DetailRow>
                    <DetailRow label="Still due">{inr(invoice.balanceDue)}</DetailRow>
                    <DetailRow label="Due date">{invoice.dueDate}</DetailRow>
                  </>
                )}
              </dl>
            </CardBody>
          </Card>

          {contract && (
            <Card>
              <CardHeader title="Shop EMI" action={<Button as={Link} size="sm" variant="secondary" icon={CalendarClock} to={`${B}/emi/${contract._id}`}>Open</Button>} />
              <CardBody>
                <dl className="divide-y divide-line">
                  <DetailRow label="Contract">{contract.contractNo}</DetailRow>
                  <DetailRow label="EMI">{inr(contract.emiAmount)} × {contract.tenureMonths}</DetailRow>
                  <DetailRow label="Rate">{contract.annualRatePct}% p.a.</DetailRow>
                  <DetailRow label="Principal left">{inr(contract.principal - contract.paidPrincipal)}</DetailRow>
                  <DetailRow label="Status"><StateBadge status={contract.status} /></DetailRow>
                </dl>
              </CardBody>
            </Card>
          )}

          {nbfcCase && (
            <Card>
              <CardHeader title="NBFC finance" />
              <CardBody>
                <dl className="divide-y divide-line">
                  <DetailRow label="Partner">{nbfcCase.partnerName}</DetailRow>
                  <DetailRow label="Loan">{inr(nbfcCase.loanAmount)}</DetailRow>
                  <DetailRow label="Subvention">{inr(nbfcCase.subvention)} + GST {inr(nbfcCase.subventionGst)}</DetailRow>
                  <DetailRow label="Expected payout">{inr(nbfcCase.expectedPayout)}</DetailRow>
                  <DetailRow label="Status"><StateBadge status={nbfcCase.status} /></DetailRow>
                </dl>
              </CardBody>
            </Card>
          )}

          {approvals.length > 0 && (
            <Card>
              <CardHeader title="Approvals" />
              <CardBody>
                <ul className="flex flex-col gap-3 text-sm">
                  {approvals.map((a) => (
                    <li key={a._id}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-fg">{APPROVAL_LABELS[a.type]}</span>
                        <StateBadge status={a.status} />
                      </div>
                      <p className="text-caption text-fg-muted">
                        Asked by {a.requestedByName}
                        {a.decidedByName ? ` · decided by ${a.decidedByName}` : ""}
                        {a.decisionNote ? ` · “${a.decisionNote}”` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

export default function InvoiceDetail() {
  return (
    <BillingGate perm="invoice.read">
      <Detail />
    </BillingGate>
  );
}
