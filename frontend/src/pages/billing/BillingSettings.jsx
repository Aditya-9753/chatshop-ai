import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FEATURES } from "../../config/features";
import { Bell, KeyRound, Pencil, Plus, Store as StoreIcon } from "lucide-react";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  DataTable,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  Tabs,
  Textarea,
} from "../../components/ui";
import { useToast } from "../../components/Toast";
import { useAuth } from "../../context/AuthContext";
import api from "../../services/api.service";
import { formatDateTime } from "../../utils/format";
import { useBilling } from "../../features/billing/BillingContext";
import { BillingGate, ErrorList, StateBadge, useLoad } from "../../features/billing/components";
import { emiApi, fromPaise, inr, toPaise } from "../../features/billing/api";

function useSaver() {
  const toast = useToast();
  const [state, setState] = useState({ saving: false, error: null });
  const run = async (fn, message) => {
    setState({ saving: true, error: null });
    try {
      const res = await fn();
      toast.success(message);
      setState({ saving: false, error: null });
      return res;
    } catch (error) {
      setState({ saving: false, error });
      return null;
    }
  };
  return { ...state, run };
}

// ---------- Shop details (printed on invoices) ----------

// Common terms a dukaan prints; tapping one adds it to the list
const SUGGESTED_TERMS = [
  "Goods once sold will not be taken back or exchanged.",
  "Exchange within 7 days with bill and original packing.",
  "Warranty as per manufacturer terms only.",
  "Interest @18% p.a. on payments not made by the due date.",
  "Subject to local jurisdiction.",
];
const TERMS_MAX = 1000;

function ShopTab() {
  const { tenant, can, reload } = useBilling();
  const [form, setForm] = useState({
    name: tenant.name || "",
    legalName: tenant.legalName || "",
    gstin: tenant.gstin || "",
    stateCode: tenant.stateCode || "",
    address: tenant.address || "",
    phone: tenant.phone || "",
    invoiceTerms: tenant.invoiceTerms || "",
  });
  const saver = useSaver();
  const editable = can("settings.tenant");
  const termLines = form.invoiceTerms.split("\n").map((t) => t.trim()).filter(Boolean);
  const addTerm = (term) => setForm((f) => ({ ...f, invoiceTerms: [...f.invoiceTerms.split("\n").map((t) => t.trim()).filter(Boolean), term].join("\n") }));
  return (
    <Card>
      <CardHeader title="Shop details" description="Printed at the top of every bill" />
      <CardBody className="grid gap-3 sm:grid-cols-2">
        <Input label="Shop name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} disabled={!editable} />
        <Input label="Legal name" value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} disabled={!editable} />
        <Input label="GSTIN" value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} maxLength={15} disabled={!editable} />
        <Input label="GST state code" value={form.stateCode} onChange={(e) => setForm({ ...form, stateCode: e.target.value.replace(/\D/g, "") })} maxLength={2} disabled={!editable} />
        <Textarea label="Address" rows={2} className="sm:col-span-2" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} disabled={!editable} />
        <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} disabled={!editable} />

        <div className="sm:col-span-2 mt-2 border-t border-line pt-4">
          <Textarea
            label="Terms & conditions"
            hint={`Printed at the bottom of every bill, one point per line. New bills use these; old bills keep theirs. ${form.invoiceTerms.length}/${TERMS_MAX}`}
            rows={4}
            maxLength={TERMS_MAX}
            placeholder={"Goods once sold will not be taken back.\nSubject to local jurisdiction."}
            value={form.invoiceTerms}
            onChange={(e) => setForm({ ...form, invoiceTerms: e.target.value })}
            disabled={!editable}
          />
          {editable && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {SUGGESTED_TERMS.filter((t) => !termLines.includes(t)).map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => addTerm(term)}
                  className="rounded-full border border-line px-2.5 py-1 text-xs text-fg-muted hover:border-line-strong hover:text-fg transition-colors"
                >
                  + {term}
                </button>
              ))}
            </div>
          )}
        </div>

        {saver.error && <ErrorList error={saver.error} className="sm:col-span-2" />}
        {editable && (
          <div className="sm:col-span-2">
            <Button loading={saver.saving} onClick={async () => (await saver.run(() => emiApi.put("/tenant", { ...form, gstin: form.gstin || "" }), "Shop details saved")) && reload()}>
              Save
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

// ---------- Stores ----------

function StoreModal({ store, onClose, onDone }) {
  const [form, setForm] = useState(store ? { name: store.name, stateCode: store.stateCode, invoicePrefix: store.invoicePrefix, address: store.address || "", phone: store.phone || "", gstin: store.gstin || "", active: store.active !== false } : { name: "", stateCode: "", invoicePrefix: "", address: "", phone: "", gstin: "", active: true });
  const saver = useSaver();
  const submit = async () => {
    const body = store ? { name: form.name, stateCode: form.stateCode, address: form.address, phone: form.phone, gstin: form.gstin, active: form.active } : form;
    const res = await saver.run(() => (store ? emiApi.patch(`/stores/${store._id}`, body) : emiApi.post("/stores", body)), store ? "Store saved" : "Store added");
    if (res) {
      onClose();
      onDone();
    }
  };
  return (
    <Modal open onOpenChange={(open) => !open && onClose()} title={store ? `Edit ${store.name}` : "Add store"} description="Each store has its own invoice and receipt series." footer={<Button loading={saver.saving} onClick={submit}>{store ? "Save" : "Add store"}</Button>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Store name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="sm:col-span-2" />
        <Input label="Invoice prefix" required hint={store ? "Cannot change after the first invoice" : "2–6 letters, e.g. BPL"} value={form.invoicePrefix} disabled={Boolean(store)} maxLength={6} onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} />
        <Input label="GST state code" required maxLength={2} value={form.stateCode} onChange={(e) => setForm({ ...form, stateCode: e.target.value.replace(/\D/g, "") })} />
        <Input label="GSTIN (if different)" maxLength={15} value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} />
        <Input label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        <Textarea label="Address" rows={2} className="sm:col-span-2" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        {store && <Switch checked={form.active} onCheckedChange={(v) => setForm({ ...form, active: v })} label="Store is open" description="Closed stores cannot bill." />}
        {saver.error && <ErrorList error={saver.error} className="sm:col-span-2" />}
      </div>
    </Modal>
  );
}

function StoresTab() {
  const { allStores, can, reload } = useBilling();
  const [editing, setEditing] = useState(null);
  return (
    <Card>
      <CardHeader title="Stores" description="Branches of this shop" action={can("store.manage") && <Button size="sm" icon={Plus} onClick={() => setEditing("new")}>Add store</Button>} />
      <ul className="divide-y divide-line border-t border-line">
        {allStores.map((s) => (
          <li key={s._id} className="flex items-center gap-3 px-5 py-3">
            <StoreIcon className="h-4 w-4 text-fg-subtle" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-fg">{s.name}</span>
              <span className="block text-caption text-fg-muted">
                Prefix {s.invoicePrefix} · state {s.stateCode}
                {s.address ? ` · ${s.address}` : ""}
              </span>
            </span>
            {s.active === false && <Badge tone="neutral">Closed</Badge>}
            {can("store.manage") && <Button size="icon-sm" variant="ghost" icon={Pencil} aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)} />}
          </li>
        ))}
      </ul>
      {editing && <StoreModal store={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={reload} />}
    </Card>
  );
}

// ---------- EMI rules ----------

function RulesTab() {
  const { can, allStores } = useBilling();
  const [scope, setScope] = useState("TENANT"); // or a store id
  const storeId = scope === "TENANT" ? null : scope;
  const { data, loading, error, reload } = useLoad(() => emiApi.get("/settings/effective", { storeId: storeId || undefined }), [storeId]);
  const [form, setForm] = useState(null);
  const saver = useSaver();
  const editable = scope === "TENANT" ? can("settings.tenant") : can("settings.store");

  useEffect(() => {
    if (!data) return;
    const e = data.effective;
    setForm({
      defaultRatePct: String(e.emi.defaultRatePct),
      allowedTenures: e.emi.allowedTenures,
      maxPrincipal: String(fromPaise(e.emi.maxPrincipal)),
      approvalAbove: String(fromPaise(e.emi.approvalAbove)),
      minDownPaymentPct: String(e.emi.minDownPaymentPct),
      graceDays: String(e.lateFee.graceDays),
      lateType: e.lateFee.type,
      flat: String(fromPaise(e.lateFee.flat)),
      pct: String(e.lateFee.pct),
      cap: String(fromPaise(e.lateFee.cap)),
      credit: String(e.mdrPct.credit),
      debit: String(e.mdrPct.debit),
      upi: String(e.mdrPct.upi),
      remindersEnabled: e.reminders.enabled,
      daysBefore: String(e.reminders.daysBefore),
      channel: e.reminders.channel,
      creditEnabled: e.credit?.enabled !== false,
      creditDueDays: String(e.credit?.defaultDueDays ?? 15),
      creditMaxDays: String(e.credit?.maxDueDays ?? 90),
    });
  }, [data]);

  if (error) return <ErrorList error={error} />;
  if (loading || !form) return <Skeleton className="h-96 w-full" />;
  const p = data.platform;
  const num = (v) => Number(v);
  const save = async () => {
    const patch = {
      emi: { defaultRatePct: num(form.defaultRatePct), allowedTenures: [...form.allowedTenures].sort((a, b) => a - b), maxPrincipal: toPaise(form.maxPrincipal), approvalAbove: toPaise(form.approvalAbove), minDownPaymentPct: num(form.minDownPaymentPct) },
      lateFee: { graceDays: num(form.graceDays), type: form.lateType, flat: toPaise(form.flat), pct: num(form.pct), cap: toPaise(form.cap) },
      mdrPct: { credit: num(form.credit), debit: num(form.debit), upi: num(form.upi) },
      reminders: { enabled: form.remindersEnabled, daysBefore: num(form.daysBefore), channel: form.channel },
      credit: { enabled: form.creditEnabled, defaultDueDays: num(form.creditDueDays), maxDueDays: num(form.creditMaxDays) },
    };
    const res = await saver.run(() => (storeId ? emiApi.put(`/settings/store/${storeId}`, patch) : emiApi.put("/settings/tenant", patch)), "Rules saved");
    if (res) reload();
  };
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value.replace(/[^\d.]/g, "") });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Select
          label="Rules for"
          className="w-64"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          options={[{ value: "TENANT", label: "Whole shop" }, ...allStores.map((s) => ({ value: s._id, label: `${s.name} only` }))]}
        />
        {storeId && editable && Object.keys(data.storeOverride || {}).length > 0 && (
          <Button variant="ghost" onClick={async () => (await saver.run(() => emiApi.del(`/settings/store/${storeId}`), "Store now follows the shop's rules")) && reload()}>
            Use shop rules for this store
          </Button>
        )}
      </div>
{FEATURES.emi && (
      <Alert tone="info">
        Set by the platform (Super Admin): rate {p.emi.minRatePct}%–{p.emi.maxRatePct}%, tenures {p.emi.allowedTenures.join(", ")} months, EMI up to {inr(p.emi.maxPrincipal, { whole: true })}, cash below {inr(p.cashLimitPerTxn, { whole: true })} per sale, KYC above {inr(p.kycRequiredAbove, { whole: true })}, foreclosure charge {p.emi.foreclosureChargePct}%, interest GST {p.gst.interestMode.replace(/_/g, " ").toLowerCase()}.
      </Alert>
)}

      <div className="grid gap-4 lg:grid-cols-2">
{FEATURES.emi && (
        <Card>
          <CardHeader title="Shop EMI" />
          <CardBody className="grid gap-3 sm:grid-cols-2">
            <Input label="Default rate (% p.a.)" value={form.defaultRatePct} onChange={set("defaultRatePct")} disabled={!editable} />
            <Input label="Min down payment (%)" value={form.minDownPaymentPct} onChange={set("minDownPaymentPct")} disabled={!editable} />
            <Input label="Max EMI amount (₹)" value={form.maxPrincipal} onChange={set("maxPrincipal")} disabled={!editable} />
            <Input label="Needs approval above (₹)" value={form.approvalAbove} onChange={set("approvalAbove")} disabled={!editable} />
            <div className="sm:col-span-2">
              <p className="mb-1.5 text-caption font-medium text-fg">Tenures offered</p>
              <div className="flex flex-wrap gap-4">
                {p.emi.allowedTenures.map((t) => (
                  <Checkbox
                    key={t}
                    label={`${t} months`}
                    disabled={!editable}
                    checked={form.allowedTenures.includes(t)}
                    onCheckedChange={(v) => setForm({ ...form, allowedTenures: v ? [...form.allowedTenures, t] : form.allowedTenures.filter((x) => x !== t) })}
                  />
                ))}
              </div>
            </div>
          </CardBody>
        </Card>
)}

{FEATURES.emi && (
        <Card>
          <CardHeader title="Late fee" description="Charged once per installment after the grace days" />
          <CardBody className="grid gap-3 sm:grid-cols-2">
            <Input label="Grace days" value={form.graceDays} onChange={set("graceDays")} disabled={!editable} />
            <Select label="Type" value={form.lateType} onChange={(e) => setForm({ ...form, lateType: e.target.value })} options={[{ value: "FLAT", label: "Flat amount" }, { value: "PERCENT", label: "% of overdue" }]} disabled={!editable} />
            {form.lateType === "FLAT" ? (
              <Input label="Flat fee (₹)" value={form.flat} onChange={set("flat")} disabled={!editable} />
            ) : (
              <Input label="Fee (%)" value={form.pct} onChange={set("pct")} disabled={!editable} />
            )}
            <Input label="Cap (₹)" value={form.cap} onChange={set("cap")} disabled={!editable} />
          </CardBody>
        </Card>
)}

        <Card>
          <CardHeader title="Card & UPI fees (MDR)" description="What the gateway keeps; 18% GST is added on the fee" />
          <CardBody className="grid gap-3 sm:grid-cols-3">
            <Input label="Credit card %" value={form.credit} onChange={set("credit")} disabled={!editable} />
            <Input label="Debit card %" value={form.debit} onChange={set("debit")} disabled={!editable} />
            <Input label="UPI %" value={form.upi} onChange={set("upi")} disabled={!editable} />
          </CardBody>
        </Card>

{FEATURES.emi && (
        <Card>
          <CardHeader title="Reminders" description="Sent from your WhatsApp; they show in the inbox" />
          <CardBody className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Switch checked={form.remindersEnabled} onCheckedChange={(v) => setForm({ ...form, remindersEnabled: v })} label="Send EMI reminders" disabled={!editable} />
            </div>
            <Input label="Days before due" value={form.daysBefore} onChange={set("daysBefore")} disabled={!editable} />
            <Select label="Channel" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} options={[{ value: "WHATSAPP", label: "WhatsApp" }, { value: "SMS", label: "SMS (no provider yet)" }]} disabled={!editable} />
          </CardBody>
        </Card>
)}

        <Card>
          <CardHeader title="Pay later (udhaar)" description="Sell now, collect the rest by a due date" />
          <CardBody className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Switch checked={form.creditEnabled} onCheckedChange={(v) => setForm({ ...form, creditEnabled: v })} label="Allow pay-later sales" disabled={!editable} />
            </div>
            <Input label="Default due in (days)" value={form.creditDueDays} onChange={set("creditDueDays")} disabled={!editable || !form.creditEnabled} />
            <Input label="Longest allowed (days)" value={form.creditMaxDays} onChange={set("creditMaxDays")} disabled={!editable || !form.creditEnabled} />
          </CardBody>
        </Card>
      </div>

      {saver.error && <ErrorList error={saver.error} />}
      {editable && (
        <div>
          <Button loading={saver.saving} onClick={save}>
            Save rules
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------- Reminder log ----------

function RemindersTab() {
  const { data, loading, error, reload } = useLoad(() => emiApi.get("/notifications"), []);
  const columns = [
    { key: "createdAt", header: "Queued", cell: (r) => formatDateTime(r.createdAt) },
    { key: "customer", header: "Customer", sortValue: (r) => r.customer?.name, cell: (r) => r.customer?.name },
    { key: "template", header: "Message", cell: (r) => r.template.replace(/_/g, " ").toLowerCase() },
    { key: "status", header: "Status", cell: (r) => (
      <span>
        <StateBadge status={r.status} />
        {r.error && <span className="mt-0.5 block text-xs text-fg-muted">{r.error}</span>}
      </span>
    ) },
  ];
  return <DataTable columns={columns} rows={data || []} loading={loading && !data} error={error?.message} onRetry={reload} empty={{ icon: Bell, title: "No reminders yet", description: "The daily job queues reminders before due dates and when EMIs go overdue." }} pageSize={20} />;
}

// ---------- My account (staff) ----------

function AccountTab() {
  const { user } = useAuth();
  const { roles, tenant } = useBilling();
  const [form, setForm] = useState({ currentPassword: "", newPassword: "" });
  const saver = useSaver();
  return (
    <Card className="max-w-lg">
      <CardHeader title={user?.name} description={`${user?.email} · ${roles.map((r) => r.label).join(", ")} at ${tenant?.name}`} />
      <CardBody className="flex flex-col gap-3">
        <Input label="Current password" type="password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} />
        <Input label="New password" type="password" hint="At least 8 characters" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} />
        {saver.error && <ErrorList error={saver.error} />}
        <Button icon={KeyRound} className="self-start" loading={saver.saving} disabled={form.newPassword.length < 8 || !form.currentPassword} onClick={async () => (await saver.run(() => api.put("/users/password", form), "Password changed")) && setForm({ currentPassword: "", newPassword: "" })}>
          Change password
        </Button>
      </CardBody>
    </Card>
  );
}

function Page() {
  const { can } = useBilling();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = [
    can("settings.read") && { value: "shop", label: "Shop" },
    can("settings.read") && { value: "stores", label: "Stores" },
    can("settings.read") && { value: "rules", label: FEATURES.emi ? "EMI rules" : "Payment rules" },
    FEATURES.emi && can("settings.read") && { value: "reminders", label: "Reminders" },
    user?.role === "staff" && { value: "account", label: "My account" },
  ].filter(Boolean);
  const tab = tabs.find((t) => t.value === params.get("tab"))?.value || tabs[0]?.value;

  return (
    <>
      {tabs.length > 1 ? (
        <>
          <PageHeader title="Bill settings" description={FEATURES.emi ? "Shop details and terms printed on every bill, stores and EMI rules" : "Shop details and terms printed on every bill, stores and payment rules"} />
          <Tabs className="mb-5" tabs={tabs} value={tab} onChange={(v) => setParams({ tab: v }, { replace: true })} label="Settings sections" />
        </>
      ) : (
        <PageHeader title="My account" description="Your sign-in and password" />
      )}
      {tab === "shop" && <ShopTab />}
      {tab === "stores" && <StoresTab />}
      {tab === "rules" && <RulesTab />}
      {tab === "reminders" && <RemindersTab />}
      {tab === "account" && <AccountTab />}
    </>
  );
}

// Staff without settings access still reach "My account" here
export default function BillingSettings() {
  return (
    <BillingGate>
      <Page />
    </BillingGate>
  );
}
