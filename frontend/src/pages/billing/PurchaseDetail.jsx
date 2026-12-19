import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Check, ExternalLink, Plus, RotateCcw, Save, Search, Trash2, Undo2 } from "lucide-react";
import { Alert, Badge, Button, Card, CardBody, CardHeader, Checkbox, ErrorState, Input, Modal, PageHeader, PageLoader, Select, Textarea, cn } from "../../components/ui";
import { useToast } from "../../components/Toast";
import { formatDateTime } from "../../utils/format";
import { useBilling } from "../../features/billing/BillingContext";
import { BillingGate, ErrorList, Money, Stat, useLoad } from "../../features/billing/components";
import { emiApi, fromPaise, inr } from "../../features/billing/api";
import { PURCHASE_STATUS, SOURCE_LABELS } from "./Purchases";

const B = "/dashboard/billing";
const BASE_UNITS = ["pc", "kg", "g", "l", "ml", "m", "dozen", "pack", "box"];
const VIA = { MAP: "remembered for this supplier", BARCODE: "by barcode", NAME: "same name", OWNER: "chosen" };

// Rupees typed in a box ↔ paise; blank stays null (never 0 by accident)
const rupeesText = (paise) => (paise == null ? "" : String(fromPaise(paise)));
const toPaiseOrNull = (text) => {
  const t = String(text ?? "").replace(/,/g, "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
const numOrNull = (text) => {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

// The original photo / PDF, fetched with the signed-in session (never a public link)
function BillFile({ bill }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!bill.file?.key) return undefined;
    let objectUrl;
    let live = true;
    emiApi
      .download(`/purchases/${bill._id}/file`)
      .then((blob) => {
        if (!live) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [bill._id, bill.file?.key]);

  if (!bill.file?.key) return <p className="text-sm text-fg-muted">Typed in by hand: no photo.</p>;
  if (failed) return <p className="text-sm text-danger-fg">Couldn't load the photo.</p>;
  if (!url) return <div className="h-64 animate-pulse rounded-lg bg-surface-2" />;
  const pdf = bill.file.mimeType === "application/pdf";
  return (
    <div>
      {pdf ? (
        <iframe title="Supplier bill" src={url} className="h-[32rem] w-full rounded-lg border border-line" />
      ) : (
        <a href={url} target="_blank" rel="noreferrer">
          <img src={url} alt="Supplier bill" className="max-h-[36rem] w-full rounded-lg border border-line object-contain" />
        </a>
      )}
      <a href={url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs text-accent">
        <ExternalLink className="h-3 w-3" aria-hidden="true" /> Open full size
      </a>
    </div>
  );
}

// Pick the product for a bill line, add it as new, or mark it not-stock
function MatchModal({ line, products, onApply, onClose }) {
  const [q, setQ] = useState(line?.name || "");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [newName, setNewName] = useState(line?.name || "");
  const [newPrice, setNewPrice] = useState("");
  const [newUnit, setNewUnit] = useState(BASE_UNITS.includes(line?.unit) ? line.unit : "pc");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!line) return undefined;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await emiApi.get("/purchases/products", { q: q.trim() || undefined });
        setResults(res.data || []);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q, line]);

  if (!line) return null;
  const apply = async (change) => {
    setBusy(true);
    try {
      await onApply({ no: line.no, ...change });
      onClose();
    } finally {
      setBusy(false);
    }
  };
  const priceOk = newPrice.trim() !== "" && Number(newPrice) >= 0;
  const suggestions = line.candidates || [];
  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title={`Item ${line.no}: ${line.name || "?"}`} description="Which of your products is this? Once confirmed, Converzi remembers it for this supplier." size="lg">
      {suggestions.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 text-xs font-medium text-fg-muted">Looks like</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((c) => (
              <Button key={c.productId} variant="secondary" size="sm" disabled={busy} onClick={() => apply({ productId: c.productId })}>
                {c.name}
              </Button>
            ))}
          </div>
        </div>
      )}
      <Input label="Search your products" value={q} onChange={(e) => setQ(e.target.value)} icon={Search} />
      <ul className="mt-2 max-h-56 divide-y divide-line overflow-auto rounded-lg border border-line">
        {searching && !results.length && <li className="px-3 py-2 text-sm text-fg-muted">Searching…</li>}
        {!searching && !results.length && <li className="px-3 py-2 text-sm text-fg-muted">No product with that name.</li>}
        {results.map((p) => (
          <li key={p._id}>
            <button type="button" disabled={busy} onClick={() => apply({ productId: p._id })} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2">
              <span className="min-w-0 truncate text-fg">{p.name}</span>
              <span className="shrink-0 text-xs text-fg-muted">
                {p.baseUnit}
                {p.units?.length ? ` · ${p.units.map((u) => `${u.name} ${u.factor}`).join(", ")}` : ""} · stock {p.stock ?? 0}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-5 rounded-lg border border-line p-3">
        <p className="mb-2 text-sm font-medium text-fg">Or add it as a new product</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="Name" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <Input label="Selling price (₹ per unit)" inputMode="decimal" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} required />
          <Select label="Sold by" value={newUnit} onChange={(e) => setNewUnit(e.target.value)} options={BASE_UNITS.map((u) => ({ value: u, label: u }))} />
        </div>
        <Button className="mt-3" size="sm" icon={Plus} disabled={busy || !newName.trim() || !priceOk} onClick={() => apply({ newProduct: { name: newName.trim(), pricePaise: Math.round(Number(newPrice) * 100), baseUnit: newUnit } })}>
          Add as new product
        </Button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => apply({ skip: true })}>
          Not stock (carry bags, transport…): count as expense
        </Button>
        {["MATCHED", "NEW", "SKIP"].includes(line.status) && (
          <Button variant="ghost" size="sm" icon={Undo2} disabled={busy} onClick={() => apply({ unmatch: true })}>
            Clear choice
          </Button>
        )}
      </div>
    </Modal>
  );
}

function MatchCell({ line, products, onOpen, disabled }) {
  const product = line.productId ? products[line.productId] : null;
  let body;
  if (line.status === "MATCHED") {
    body = (
      <span>
        <span className="text-fg">{product?.name || "Product"}</span>
        <span className="block text-xs text-fg-muted">{VIA[line.via] || ""}</span>
      </span>
    );
  } else if (line.status === "NEW") {
    body = (
      <span>
        <Badge tone="accent">New</Badge> <span className="text-fg">{line.newProduct?.name}</span>
        <span className="block text-xs text-fg-muted">{line.newProduct?.pricePaise != null ? `sells at ${inr(line.newProduct.pricePaise)}/${line.newProduct.baseUnit || "pc"}` : "selling price needed"}</span>
      </span>
    );
  } else if (line.status === "SKIP") body = <Badge>Not stock</Badge>;
  else body = <Badge tone="warning">{line.status === "SUGGESTED" ? "Check match" : "Match item"}</Badge>;
  return (
    <button type="button" disabled={disabled} onClick={onOpen} className="w-full rounded-md px-1 py-0.5 text-left text-sm hover:bg-surface-2 disabled:cursor-default disabled:hover:bg-transparent">
      {body}
    </button>
  );
}

// Editable copy of a draft: the bill's fields and lines as typed text
const formOf = (bill) => ({
  supplierName: bill.supplier?.name || "",
  billNo: bill.billNo || "",
  billDate: bill.billDate || "",
  total: rupeesText(bill.totalPaise),
  paid: rupeesText(bill.paidPaise),
  paymentMethod: bill.paymentMethod || "",
  charges: rupeesText(bill.chargesPaise),
  discount: rupeesText(bill.billDiscountPaise),
  roundOff: rupeesText(bill.roundOffPaise),
  amountsIncludeTax: Boolean(bill.amountsIncludeTax),
  gstClaimable: bill.gstClaimable === true ? "yes" : bill.gstClaimable === false ? "no" : "",
  lines: bill.lines.map((l) => ({ no: l.no, name: l.name || "", qty: l.qty ?? "", unit: l.unit || "", rate: rupeesText(l.ratePaise), amount: rupeesText(l.amountPaise), taxPct: l.taxPct ?? "" })),
});

// What changed between the saved draft and the form, as a PATCH body
function diff(bill, form) {
  const patch = {};
  const base = formOf(bill);
  if (form.supplierName.trim() !== base.supplierName) patch.supplier = { name: form.supplierName.trim() };
  if (form.billNo !== base.billNo) patch.billNo = form.billNo.trim() || null;
  if (form.billDate !== base.billDate && form.billDate) patch.billDate = form.billDate;
  if (form.total !== base.total) patch.totalPaise = toPaiseOrNull(form.total);
  if (form.paid !== base.paid) patch.paidPaise = toPaiseOrNull(form.paid) ?? 0;
  if (form.paymentMethod !== base.paymentMethod) patch.paymentMethod = form.paymentMethod || null;
  if (form.charges !== base.charges) patch.chargesPaise = toPaiseOrNull(form.charges) ?? 0;
  if (form.discount !== base.discount) patch.billDiscountPaise = toPaiseOrNull(form.discount) ?? 0;
  if (form.roundOff !== base.roundOff) patch.roundOffPaise = toPaiseOrNull(form.roundOff) ?? 0;
  if (form.amountsIncludeTax !== base.amountsIncludeTax) patch.amountsIncludeTax = form.amountsIncludeTax;
  if (form.gstClaimable !== base.gstClaimable) patch.gstClaimable = form.gstClaimable === "" ? undefined : form.gstClaimable === "yes";
  const lines = [];
  form.lines.forEach((l) => {
    const was = base.lines.find((b) => b.no === l.no);
    if (!was) return;
    const change = {};
    if (l.name !== was.name) change.name = l.name;
    if (String(l.qty) !== String(was.qty)) change.qty = numOrNull(l.qty);
    if (l.unit !== was.unit) change.unit = l.unit.trim() || null;
    if (l.rate !== was.rate) change.ratePaise = toPaiseOrNull(l.rate);
    if (l.amount !== was.amount) change.amountPaise = toPaiseOrNull(l.amount);
    if (String(l.taxPct) !== String(was.taxPct)) change.taxPct = numOrNull(l.taxPct);
    if (Object.keys(change).length) lines.push({ no: l.no, ...change });
  });
  if (lines.length) patch.lines = lines;
  if (patch.gstClaimable === undefined) delete patch.gstClaimable;
  const bad = Object.values(patch).some((v) => Number.isNaN(v)) || lines.some((l) => Object.values(l).some((v) => Number.isNaN(v)));
  return { patch, bad };
}

function DraftEditor({ view, setView }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { can } = useBilling();
  const { bill, evaluation, products } = view;
  const [form, setForm] = useState(() => formOf(bill));
  const [matching, setMatching] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const suppliers = useLoad(() => emiApi.get("/suppliers"), []);
  useEffect(() => setForm(formOf(bill)), [bill]);

  const { patch, bad } = useMemo(() => diff(bill, form), [bill, form]);
  const dirty = Object.keys(patch).length > 0;
  const editable = can("purchase.create");
  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const setLine = (no, field) => (e) => setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.no === no ? { ...l, [field]: e.target.value } : l)) }));

  // Every change goes with the unsaved edits and the version this screen saw
  const send = async (extra = {}, label = "save") => {
    if (bad) {
      toast.error("Some numbers aren't valid");
      return null;
    }
    setBusy(label);
    setError(null);
    try {
      const body = { ...patch, ...extra, version: bill.__v };
      if (extra.lines && patch.lines) {
        const byNo = new Map(patch.lines.map((l) => [l.no, l]));
        for (const l of extra.lines) byNo.set(l.no, { ...(byNo.get(l.no) || {}), ...l });
        body.lines = [...byNo.values()];
      }
      const res = await emiApi.patch(`/purchases/${bill._id}`, body);
      setView(res.data);
      return res.data;
    } catch (e) {
      setError(e);
      if (e.code === "STALE") toast.error(e.message);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const confirm = async () => {
    setBusy("confirm");
    setError(null);
    try {
      const res = await emiApi.post(`/purchases/${bill._id}/confirm`, { version: bill.__v, ...(allowDuplicate && { allowDuplicate: true }) });
      toast.success(`Saved as ${res.data.summary.purchaseNo}: stock added`);
      setView({ bill: res.data.bill, evaluation: null, products, justConfirmed: res.data.summary });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const discard = async () => {
    setBusy("discard");
    try {
      await emiApi.post(`/purchases/${bill._id}/discard`, {});
      toast.success("Draft discarded");
      navigate(`${B}/purchases`);
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };

  const t = evaluation.totals;
  const evalLine = (no) => evaluation.lines.find((l) => l.no === no) || {};
  const possibleDuplicate = evaluation.problems.some((p) => p.code === "POSSIBLE_DUPLICATE");
  const onlyDuplicateLeft = possibleDuplicate && evaluation.problems.every((p) => p.code === "POSSIBLE_DUPLICATE");
  const canConfirm = editable && !dirty && (evaluation.ok || (onlyDuplicateLeft && allowDuplicate));

  return (
    <div className="space-y-5">
      {bill.extraction?.error && (
        <Alert tone="warning" title="The bill couldn't be read automatically">
          Type the items in below. ({bill.extraction.error})
        </Alert>
      )}
      {bill.extraction?.readable === false && <Alert tone="warning">The photo is hard to read. Check every line against the paper, or take a clearer photo.</Alert>}
      {bill.extraction?.isPurchaseBill === false && <Alert tone="warning">This doesn't look like a supplier bill.</Alert>}
      {bill.extraction?.notes && <Alert tone="info">{bill.extraction.notes}</Alert>}

      <Card>
        <CardHeader title="Bill" description="As printed on the supplier's bill. Upload date is kept separately." />
        <CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <Input label="Supplier" value={form.supplierName} onChange={set("supplierName")} disabled={!editable} hint={bill.supplierId ? "Saved supplier" : form.supplierName ? "New supplier: added when you confirm" : undefined} />
            {editable && (suppliers.data || []).length > 0 && (
              <Select
                className="mt-2"
                aria-label="Use a saved supplier"
                value={bill.supplierId || ""}
                onChange={(e) => e.target.value && send({ supplierId: e.target.value }, "supplier")}
                options={[{ value: "", label: "…or pick a saved supplier" }, ...suppliers.data.map((s) => ({ value: s._id, label: s.name }))]}
              />
            )}
          </div>
          <Input label="Bill no." value={form.billNo} onChange={set("billNo")} disabled={!editable} />
          <Input label="Bill date" type="date" value={form.billDate} onChange={set("billDate")} disabled={!editable} />
          <Input label="Freight / charges (₹)" inputMode="decimal" value={form.charges} onChange={set("charges")} disabled={!editable} />
          <Input label="Bill discount (₹)" inputMode="decimal" value={form.discount} onChange={set("discount")} disabled={!editable} />
          <Input label="Round off (₹)" inputMode="decimal" value={form.roundOff} onChange={set("roundOff")} disabled={!editable} />
          <Input label="Bill total (₹)" inputMode="decimal" value={form.total} onChange={set("total")} disabled={!editable} hint="As printed" />
          <Input label="Paid now (₹)" inputMode="decimal" value={form.paid} onChange={set("paid")} disabled={!editable} />
          <Select label="Paid by" value={form.paymentMethod} onChange={set("paymentMethod")} disabled={!editable} options={[{ value: "", label: "—" }, { value: "CASH", label: "Cash" }, { value: "UPI", label: "UPI" }, { value: "BANK", label: "Bank" }]} />
          <Select
            label="GST on this bill"
            value={form.gstClaimable}
            onChange={set("gstClaimable")}
            disabled={!editable}
            options={[
              { value: "", label: `Automatic (${evaluation.gstClaimable ? "claim input credit" : "add to cost"})` },
              { value: "yes", label: "Claim as input credit" },
              { value: "no", label: "Add to item cost" },
            ]}
          />
          <div className="flex items-end pb-2">
            <Checkbox label="Rates already include GST" checked={form.amountsIncludeTax} onCheckedChange={(v) => setForm((f) => ({ ...f, amountsIncludeTax: v === true }))} disabled={!editable} />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title={`Items (${bill.lines.length})`}
          description="Check each line against the bill. Empty means it couldn't be read: fill it in, Converzi never guesses."
          action={
            editable && (
              <Button variant="secondary" size="sm" icon={Plus} loading={busy === "add"} onClick={() => send({ addLines: [{ name: "" }] }, "add")}>
                Add line
              </Button>
            )
          }
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm">
            <thead className="border-b border-line text-left text-xs text-fg-muted">
              <tr>
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">On the bill</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2">Unit</th>
                <th className="px-3 py-2 text-right">Rate ₹</th>
                <th className="px-3 py-2 text-right">Amount ₹</th>
                <th className="px-3 py-2 text-right">GST %</th>
                <th className="px-3 py-2">Your product</th>
                <th className="px-3 py-2 text-right">Cost / unit</th>
                <th className="px-1 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {form.lines.map((l) => {
                const line = bill.lines.find((x) => x.no === l.no) || {};
                const e = evalLine(l.no);
                const problem = (e.problems || []).length > 0;
                const unclear = new Set(line.unclear || []);
                const cell = (field) => cn("w-full rounded-md border bg-surface px-2 py-1 text-sm", unclear.has(field) ? "border-warning" : "border-line");
                return (
                  <tr key={l.no} className={cn(problem && "bg-danger-soft/40")}>
                    <td className="px-3 py-2 text-fg-muted">{l.no}</td>
                    <td className="px-3 py-2">
                      <input aria-label={`Item ${l.no} name`} className={cell("name")} value={l.name} onChange={setLine(l.no, "name")} disabled={!editable} />
                    </td>
                    <td className="px-3 py-2">
                      <input aria-label={`Item ${l.no} quantity`} inputMode="decimal" className={cn(cell("qty"), "w-20 text-right")} value={l.qty} onChange={setLine(l.no, "qty")} disabled={!editable} />
                    </td>
                    <td className="px-3 py-2">
                      <input aria-label={`Item ${l.no} unit`} className={cn(cell("unit"), "w-20")} value={l.unit} onChange={setLine(l.no, "unit")} disabled={!editable} placeholder={e.productUnit || "pc"} />
                      {e.factor && e.factor !== 1 && <span className="block text-xs text-fg-muted">= {e.baseQty} {products[line.productId]?.baseUnit || line.newProduct?.baseUnit}</span>}
                    </td>
                    <td className="px-3 py-2">
                      <input aria-label={`Item ${l.no} rate`} inputMode="decimal" className={cn(cell("rate"), "w-24 text-right")} value={l.rate} onChange={setLine(l.no, "rate")} disabled={!editable} />
                    </td>
                    <td className="px-3 py-2">
                      <input aria-label={`Item ${l.no} amount`} inputMode="decimal" className={cn(cell("amount"), "w-28 text-right")} value={l.amount} onChange={setLine(l.no, "amount")} disabled={!editable} />
                    </td>
                    <td className="px-3 py-2">
                      <input aria-label={`Item ${l.no} GST percent`} inputMode="decimal" className={cn(cell("taxPct"), "w-14 text-right")} value={l.taxPct} onChange={setLine(l.no, "taxPct")} disabled={!editable} />
                    </td>
                    <td className="px-3 py-2 min-w-48">
                      <MatchCell line={line} products={products} disabled={!editable} onOpen={() => setMatching(line)} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{e.unitCostPaise != null ? inr(e.unitCostPaise) : "—"}</td>
                    <td className="px-1 py-2">
                      {editable && (
                        <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Remove item ${l.no}`} onClick={() => send({ removeLines: [l.no] }, "remove")} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <CardBody>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8">
            <Stat label="Items value">{inr(t.taxable)}</Stat>
            <Stat label={evaluation.gstClaimable ? "GST (input credit)" : "GST (in cost)"}>{inr(t.tax)}</Stat>
            <Stat label="Charges">{inr(t.charges)}</Stat>
            <Stat label="Discount">{inr(t.discount)}</Stat>
            <Stat label="Round off">{inr(t.roundOff)}</Stat>
            <Stat label="Total">{inr(t.payable)}</Stat>
            <Stat label="Paid">{inr(t.paid)}</Stat>
            <Stat label="Owed to supplier">{inr(t.due)}</Stat>
          </dl>
        </CardBody>
      </Card>

      {evaluation.problems.length > 0 && (
        <Alert tone="danger" title="Fix these before confirming">
          <ul className="list-disc space-y-0.5 pl-4">
            {evaluation.problems.map((p, i) => (
              <li key={i}>{p.message}</li>
            ))}
          </ul>
          {bill.duplicateOf?.length > 0 && (
            <p className="mt-2">
              {bill.duplicateOf.map((d) => (
                <Link key={String(d.billId)} className="mr-3 underline" to={`${B}/purchases/${d.billId}`}>
                  Open {d.purchaseNo || "the other bill"}
                </Link>
              ))}
            </p>
          )}
        </Alert>
      )}
      {evaluation.warnings.length > 0 && (
        <Alert tone="warning" title="Please check">
          <ul className="list-disc space-y-0.5 pl-4">
            {evaluation.warnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        </Alert>
      )}
      <ErrorList error={error} />

      {editable && (
        <div className="flex flex-wrap items-center gap-3">
          <Button icon={Save} variant="secondary" disabled={!dirty} loading={busy === "save"} onClick={() => send({}, "save")}>
            Save changes
          </Button>
          {onlyDuplicateLeft && can("purchase.reverse") && <Checkbox label="It's a different bill: save anyway" checked={allowDuplicate} onCheckedChange={(v) => setAllowDuplicate(v === true)} />}
          <Button icon={Check} disabled={!canConfirm} loading={busy === "confirm"} onClick={confirm}>
            Confirm: add stock
          </Button>
          {dirty && <span className="text-xs text-fg-muted">Save your changes first</span>}
          <Button variant="ghost" className="ml-auto" icon={Trash2} loading={busy === "discard"} onClick={discard}>
            Discard draft
          </Button>
        </div>
      )}

      {matching && <MatchModal line={matching} products={products} onClose={() => setMatching(null)} onApply={(change) => send({ lines: [change] }, "match")} />}
    </div>
  );
}

function ReverseButton({ bill, onDone }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await emiApi.post(`/purchases/${bill._id}/reverse`, { reason });
      toast.success(`${bill.purchaseNo} reversed`);
      setOpen(false);
      onDone(res.data.bill);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Button variant="secondary" icon={RotateCcw} onClick={() => setOpen(true)}>
        Reverse
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={`Reverse ${bill.purchaseNo}?`}
        description="Its stock comes back out, purchase cost and the supplier's balance go back, and reversal entries are posted. Not possible once some of this stock has been sold (use a purchase return then)."
        footer={
          <Button variant="danger" loading={saving} disabled={reason.trim().length < 3} onClick={submit}>
            Reverse bill
          </Button>
        }
      >
        <Textarea label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} />
        {error && <ErrorList error={error} className="mt-3" />}
      </Modal>
    </>
  );
}

function ConfirmedView({ view, setView }) {
  const { can } = useBilling();
  const { bill, products } = view;
  const owed = (bill.totalPaise || 0) - (bill.paidPaise || 0);
  return (
    <div className="space-y-5">
      {bill.status === "REVERSED" && (
        <Alert tone="danger" title="Reversed">
          {formatDateTime(bill.reversedAt)}: {bill.reverseReason}
        </Alert>
      )}
      {bill.priceHints?.length > 0 && bill.status === "CONFIRMED" && (
        <Alert tone="info" title="Purchase cost went up">
          <ul className="list-disc space-y-0.5 pl-4">
            {bill.priceHints.map((h) => (
              <li key={String(h.productId)}>
                {h.name}: cost {inr(h.oldCostPaise)} → {inr(h.newCostPaise)}, you sell at {inr(h.sellingPricePaise)}
              </li>
            ))}
          </ul>
          <p className="mt-1">
            Selling prices were not changed.{" "}
            <Link className="underline" to="/dashboard/products">
              Update prices in Products
            </Link>
          </p>
        </Alert>
      )}
      <Card>
        <CardBody>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Supplier">
              {bill.supplierId ? (
                <Link className="text-accent" to={`${B}/suppliers/${bill.supplierId}`}>
                  {bill.supplier?.name}
                </Link>
              ) : (
                bill.supplier?.name
              )}
            </Stat>
            <Stat label="Bill no. / date">
              {bill.billNo || "—"} · {bill.billDate}
            </Stat>
            <Stat label="Total">
              <Money value={bill.totalPaise} />
            </Stat>
            <Stat label="Owed on this bill">
              <Money value={owed} />
            </Stat>
            <Stat label="Into stock (at cost)">
              <Money value={bill.inventoryPaise} />
            </Stat>
            <Stat label="GST input credit">
              <Money value={bill.inputGstPaise} />
            </Stat>
            <Stat label="Expenses (not stock)">
              <Money value={bill.expensePaise} />
            </Stat>
            <Stat label="Saved">{formatDateTime(bill.confirmedAt)}</Stat>
          </dl>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Items" description="Cost includes the freight share; GST is left out when claimed as input credit" />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="border-b border-line text-left text-xs text-fg-muted">
              <tr>
                <th className="px-3 py-2">Product</th>
                <th className="px-3 py-2 text-right">Qty</th>
                <th className="px-3 py-2 text-right">Cost</th>
                <th className="px-3 py-2 text-right">Cost / unit</th>
                <th className="px-3 py-2 text-right">Average cost now</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {bill.lines.map((l) => (
                <tr key={l.no}>
                  <td className="px-3 py-2">
                    {l.status === "SKIP" ? <span className="text-fg-muted">{l.name} (not stock)</span> : products[String(l.productId)]?.name || l.newProduct?.name || l.name}
                    <span className="block text-xs text-fg-muted">on bill: {l.name}</span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    {l.qty} {l.productUnit || l.unit || ""}
                    {l.factor && l.factor !== 1 ? <span className="block text-xs text-fg-muted">= {l.baseQty}</span> : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.costPaise != null ? inr(l.costPaise) : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.unitCostPaise != null ? inr(l.unitCostPaise) : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{l.newAvgCostPaise != null ? inr(l.newAvgCostPaise) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      {bill.status === "CONFIRMED" && can("purchase.reverse") && <ReverseButton bill={bill} onDone={(b) => setView({ ...view, bill: b })} />}
    </div>
  );
}

function Detail() {
  const { id } = useParams();
  const { data, loading, error, reload } = useLoad(() => emiApi.get(`/purchases/${id}`), [id]);
  const [view, setView] = useState(null);
  useEffect(() => setView(data), [data]);

  if (loading && !view) return <PageLoader />;
  if (error && !view) return <ErrorState title="Couldn't open this bill" description={error.message} onRetry={reload} />;
  if (!view) return null;
  const { bill } = view;
  const [tone, label] = PURCHASE_STATUS[bill.status] || ["neutral", bill.status];

  return (
    <>
      <Link to={`${B}/purchases`} className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Purchases
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {bill.purchaseNo || "Purchase draft"} <Badge tone={tone}>{label}</Badge>
          </span>
        }
        description={`${SOURCE_LABELS[bill.source]} · uploaded ${formatDateTime(bill.createdAt)}${bill.extraction?.model ? ` · read by ${bill.extraction.model}` : ""}`}
      />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <Card className="self-start">
          <CardHeader title="Original bill" />
          <CardBody>
            <BillFile bill={bill} />
          </CardBody>
        </Card>
        <div className="min-w-0">{bill.status === "DRAFT" ? <DraftEditor view={view} setView={setView} /> : <ConfirmedView view={view} setView={setView} />}</div>
      </div>
    </>
  );
}

export default function PurchaseDetail() {
  return (
    <BillingGate perm="purchase.read">
      <Detail />
    </BillingGate>
  );
}
