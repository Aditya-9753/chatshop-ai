import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Maximize2, Save, ZoomIn, ZoomOut } from "lucide-react";
import api from "../../services/api.service";
import { API_ENDPOINTS, assetUrl } from "../../config/api.config";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../components/Toast";
import { Button, Card, CardBody, CardHeader, Checkbox, Input, Select, Switch, Textarea } from "../../components/ui";
import { buildCustomInvoiceHtml } from "../orders/customInvoice";

const DEFAULT_DESIGN = {
  logoPath: "",
  qrCodePath: "",
  signaturePath: "",
  layout: "classic",
  headerAlignment: "left",
  tableStyle: "plain",
  sectionSpacing: "normal",
  totalsAlignment: "right",
  sectionsOrder: ["customer", "items", "totals", "notes", "terms", "qrCode", "signature"],
  accentColor: "#2563eb",
  fontFamily: "sans",
  headerText: "",
  footerText: "Thank you for your business.",
  terms: [],
  columns: ["item", "quantity", "price", "amount"],
  showLogo: true,
  showAddress: true,
  showPhone: true,
  showGst: true,
  showCustomer: true,
  showShipping: true,
  showNotes: true,
  showTax: true,
  showPaymentMethod: true,
  showQrCode: false,
  showSignature: false,
};

const LAYOUT_OPTIONS = [
  { value: "classic", label: "Classic", description: "Clean and familiar" },
  { value: "modern", label: "Modern", description: "Bold colour header" },
  { value: "compact", label: "Compact", description: "Tighter spacing" },
  { value: "centered", label: "Centered", description: "Centered shop header" },
  { value: "split", label: "Split", description: "Distinct header panel" },
  { value: "custom", label: "Custom", description: "Arrange your own sections" },
];
const HEADER_ALIGNMENT_OPTIONS = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];
const TABLE_STYLE_OPTIONS = [
  { value: "plain", label: "Plain lines" },
  { value: "striped", label: "Striped rows" },
  { value: "grid", label: "Full grid" },
];
const SPACING_OPTIONS = [
  { value: "compact", label: "Compact" },
  { value: "normal", label: "Normal" },
  { value: "relaxed", label: "Spacious" },
];
const TOTALS_ALIGNMENT_OPTIONS = [
  { value: "right", label: "Right" },
  { value: "left", label: "Left" },
];
const REORDERABLE_SECTIONS = [
  { value: "customer", label: "Customer & delivery details" },
  { value: "items", label: "Product table" },
  { value: "totals", label: "Subtotal, tax & total" },
  { value: "notes", label: "Order notes" },
  { value: "terms", label: "Terms & conditions" },
  { value: "qrCode", label: "Payment QR" },
  { value: "signature", label: "Signature" },
];
const FONT_OPTIONS = [
  { value: "sans", label: "Clean sans-serif" },
  { value: "serif", label: "Traditional serif" },
  { value: "mono", label: "Monospace" },
];
const COLUMN_OPTIONS = [
  { value: "item", label: "Item name", required: true },
  { value: "quantity", label: "Quantity" },
  { value: "price", label: "Unit price" },
  { value: "amount", label: "Line amount", required: true },
];
const SECTION_OPTIONS = [
  ["showAddress", "Business address"],
  ["showPhone", "Business phone"],
  ["showGst", "GSTIN"],
  ["showCustomer", "Customer details"],
  ["showShipping", "Shipping address"],
  ["showNotes", "Order notes"],
  ["showTax", "GST / tax amounts"],
  ["showPaymentMethod", "Payment method"],
];
const ASSETS = [
  { key: "logo", path: "logoPath", label: "Shop logo", field: "logo" },
  { key: "qrCode", path: "qrCodePath", label: "Payment QR image", field: "qrCode" },
  { key: "signature", path: "signaturePath", label: "Signature image", field: "signature" },
];

const normalizeDesign = (value = {}) => ({
  ...DEFAULT_DESIGN,
  ...value,
  columns: Array.isArray(value.columns) ? value.columns : DEFAULT_DESIGN.columns,
  sectionsOrder: Array.isArray(value.sectionsOrder) ? value.sectionsOrder : DEFAULT_DESIGN.sectionsOrder,
  terms: Array.isArray(value.terms) ? value.terms : DEFAULT_DESIGN.terms,
});

function sampleOrder() {
  return {
    orderNumber: "INV-2026-001",
    createdAt: new Date().toISOString(),
    customerId: { name: "Sample customer", phone: "+91 98765 43210" },
    shippingAddress: { name: "Sample customer", address: "12 Example Road", city: "Indore", state: "MP", pincode: "452001" },
    items: [
      { name: "Cotton shirt", quantity: 2, price: 250, total: 500 },
      { name: "Denim trousers", quantity: 1, price: 499, total: 499 },
      { name: "Leather belt", quantity: 1, price: 371, total: 371 },
    ],
    subtotal: 1370,
    discount: 70,
    shipping: 40,
    tax: 246.6,
    taxType: "cgst_sgst",
    taxRate: 18,
    total: 1586.6,
    paymentStatus: "paid",
    paymentMethod: "upi",
    notes: "Sample order note",
  };
}

function LayoutCard({ option, selected, onSelect }) {
  const alignment = option.value === "centered" ? "justify-center" : option.value === "split" ? "justify-between" : "justify-start";
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(option.value)}
      className={`rounded-xl border p-2.5 text-left transition-colors ${
        selected ? "border-accent bg-accent/5 ring-2 ring-accent/20" : "border-line hover:border-line-strong"
      }`}
    >
      <div className={`mb-2 flex h-16 flex-col gap-1 overflow-hidden rounded-md border bg-white p-2 ${option.value === "modern" ? "border-t-4 border-t-accent" : ""} ${option.value === "split" ? "bg-surface-2" : ""}`}>
        <div className={`flex items-center gap-1 ${alignment}`}>
          <span className={`h-2 w-9 rounded-sm ${option.value === "modern" ? "bg-accent" : "bg-surface-3"}`} />
          {option.value !== "centered" && <span className="h-1.5 w-5 rounded-sm bg-surface-3" />}
        </div>
        <span className={`h-1 w-12 rounded-sm bg-surface-3 ${option.value === "centered" ? "mx-auto" : ""}`} />
        <div className={`mt-1 grid flex-1 grid-cols-3 gap-1 ${option.value === "custom" ? "border border-dashed border-accent p-1" : ""}`}>
          {Array.from({ length: 6 }, (_, index) => <span key={index} className="h-1 rounded-sm bg-surface-2" />)}
        </div>
      </div>
      <span className="block text-xs font-semibold text-fg">{option.label}</span>
      <span className="mt-0.5 block text-[11px] leading-4 text-fg-muted">{option.description}</span>
    </button>
  );
}

function AssetField({ asset, design, preview, onChoose, onRemove }) {
  const fileRef = useRef(null);
  const image = preview || (design[asset.path] ? assetUrl(design[asset.path]) : "");

  return (
    <div className="flex items-center gap-3 rounded-lg border border-line p-3">
      <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md bg-surface-2">
        {image ? <img src={image} alt="" className="max-h-full max-w-full object-contain" /> : <ImagePlus className="h-5 w-5 text-fg-muted" />}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-fg">{asset.label}</p>
        <p className="text-xs text-fg-muted">JPG, PNG or WebP · up to 2 MB</p>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(event) => {
          onChoose(asset, event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <Button type="button" variant="secondary" size="sm" onClick={() => fileRef.current?.click()}>
        {image ? "Replace" : "Upload"}
      </Button>
      {image && (
        <Button type="button" variant="danger-ghost" size="sm" onClick={() => onRemove(asset)}>
          Remove
        </Button>
      )}
    </div>
  );
}

export default function InvoiceDesigner({ profile, onProfileChange }) {
  const { updateUser } = useAuth();
  const toast = useToast();
  const persistedDesign = profile.businessInfo?.invoiceSettings?.customDesign;
  const [design, setDesign] = useState(() => normalizeDesign(persistedDesign));
  const [files, setFiles] = useState({});
  const [previews, setPreviews] = useState({});
  const [removeAssets, setRemoveAssets] = useState([]);
  const [saving, setSaving] = useState(false);
  const [zoom, setZoom] = useState(0.55);
  const [fitZoom, setFitZoom] = useState(0.55);
  const previewStageRef = useRef(null);

  useEffect(() => {
    setDesign(normalizeDesign(persistedDesign));
    setFiles({});
    setPreviews({});
    setRemoveAssets([]);
  }, [profile]);

  useEffect(() => {
    const stage = previewStageRef.current;
    if (!stage) return undefined;
    const fit = () => {
      const nextFit = Math.max(0.35, Math.min(1, (stage.clientWidth - 32) / 794));
      setFitZoom(nextFit);
      setZoom(nextFit);
    };
    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(stage);
    window.addEventListener("resize", fit);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  useEffect(() => () => Object.values(previews).forEach((url) => URL.revokeObjectURL(url)), [previews]);

  const updateDesign = (field, value) => setDesign((current) => ({ ...current, [field]: value }));
  const moveSection = (section, direction) =>
    setDesign((current) => {
      const order = [...current.sectionsOrder];
      const index = order.indexOf(section);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= order.length) return current;
      [order[index], order[target]] = [order[target], order[index]];
      return { ...current, sectionsOrder: order };
    });
  const chooseAsset = (asset, file) => {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast.error("Choose a JPG, PNG or WebP image");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error("Invoice images must be under 2 MB");
      return;
    }
    const preview = URL.createObjectURL(file);
    setFiles((current) => ({ ...current, [asset.field]: file }));
    setPreviews((current) => ({ ...current, [asset.key]: preview }));
    setRemoveAssets((current) => current.filter((key) => key !== asset.field));
  };
  const removeAsset = (asset) => {
    setDesign((current) => ({ ...current, [asset.path]: "" }));
    setFiles((current) => {
      const next = { ...current };
      delete next[asset.field];
      return next;
    });
    setPreviews((current) => {
      const next = { ...current };
      delete next[asset.key];
      return next;
    });
    setRemoveAssets((current) => [...new Set([...current, asset.field])]);
  };

  const previewDesign = useMemo(
    () => ({
      ...design,
      logoPath: previews.logo || design.logoPath,
      qrCodePath: previews.qrCode || design.qrCodePath,
      signaturePath: previews.signature || design.signaturePath,
    }),
    [design, previews]
  );
  const previewHtml = useMemo(
    () => buildCustomInvoiceHtml(sampleOrder(), profile, previewDesign),
    [profile, previewDesign]
  );
  const isDirty =
    JSON.stringify(design) !== JSON.stringify(normalizeDesign(persistedDesign)) ||
    Object.keys(files).length > 0 ||
    removeAssets.length > 0;

  const saveDesign = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const data = new FormData();
      const { logoPath, qrCodePath, signaturePath, ...settings } = design;
      data.append("design", JSON.stringify(settings));
      data.append("removeAssets", JSON.stringify(removeAssets));
      Object.entries(files).forEach(([field, file]) => data.append(field, file));
      const response = await api.put(API_ENDPOINTS.USER.INVOICE_DESIGN, data);
      const updatedProfile = { ...profile, businessInfo: response.data };
      onProfileChange(updatedProfile);
      updateUser({ businessInfo: response.data });
      setDesign(normalizeDesign(response.data.invoiceSettings?.customDesign));
      setFiles({});
      setPreviews({});
      setRemoveAssets([]);
      toast.success("Custom invoice design saved");
    } catch (error) {
      toast.error(error.message || "Couldn't save invoice design");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-lg font-semibold text-fg">Customize Invoice Design</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Create a separate custom invoice. Your existing normal invoice and print button remain unchanged.
        </p>
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.9fr)]">
        <form className="flex min-w-0 flex-col gap-5" onSubmit={saveDesign}>
          <Card>
            <CardHeader title="Brand and layout" description="Choose a ready-made style or build your own arrangement." />
            <CardBody className="flex flex-col gap-4">
              {ASSETS.map((asset) => (
                <AssetField
                  key={asset.key}
                  asset={asset}
                  design={design}
                  preview={previews[asset.key]}
                  onChoose={chooseAsset}
                  onRemove={removeAsset}
                />
              ))}
              <div className="grid gap-4 sm:grid-cols-2">
                <Select label="Font" value={design.fontFamily} onChange={(event) => updateDesign("fontFamily", event.target.value)} options={FONT_OPTIONS} />
                <label className="flex flex-col gap-1.5 text-caption font-medium text-fg">
                  Accent colour
                  <input
                    type="color"
                    value={design.accentColor}
                    onChange={(event) => updateDesign("accentColor", event.target.value)}
                    className="h-9 w-full cursor-pointer rounded-lg border border-line bg-surface p-1"
                  />
                </label>
                <Input label="Invoice heading" value={design.headerText} maxLength={120} placeholder="Invoice" onChange={(event) => updateDesign("headerText", event.target.value)} />
              </div>
              <Textarea label="Footer text" rows={2} maxLength={300} value={design.footerText} onChange={(event) => updateDesign("footerText", event.target.value)} />
              <div>
                <p className="mb-2 text-sm font-medium text-fg">Choose an invoice format</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {LAYOUT_OPTIONS.map((option) => (
                    <LayoutCard
                      key={option.value}
                      option={option}
                      selected={design.layout === option.value}
                      onSelect={(value) => updateDesign("layout", value)}
                    />
                  ))}
                </div>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Make the layout your own" description="Arrange invoice sections and adjust their alignment, spacing and table style." />
            <CardBody className="flex flex-col gap-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <Select label="Header alignment" value={design.headerAlignment} onChange={(event) => updateDesign("headerAlignment", event.target.value)} options={HEADER_ALIGNMENT_OPTIONS} />
                <Select label="Product table style" value={design.tableStyle} onChange={(event) => updateDesign("tableStyle", event.target.value)} options={TABLE_STYLE_OPTIONS} />
                <Select label="Section spacing" value={design.sectionSpacing} onChange={(event) => updateDesign("sectionSpacing", event.target.value)} options={SPACING_OPTIONS} />
                <Select label="Totals alignment" value={design.totalsAlignment} onChange={(event) => updateDesign("totalsAlignment", event.target.value)} options={TOTALS_ALIGNMENT_OPTIONS} />
              </div>
              <div>
                <p className="mb-1 text-sm font-medium text-fg">Section order</p>
                <p className="mb-3 text-xs text-fg-muted">Move the sections to choose their order on your custom bill.</p>
                <ol className="flex flex-col gap-2">
                  {design.sectionsOrder.map((section, index) => {
                    const item = REORDERABLE_SECTIONS.find((candidate) => candidate.value === section);
                    if (!item) return null;
                    return (
                      <li key={section} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
                        <span className="min-w-0 flex-1 text-sm text-fg">{item.label}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          icon={ArrowUp}
                          aria-label={`Move ${item.label} up`}
                          disabled={index === 0}
                          onClick={() => moveSection(section, -1)}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          icon={ArrowDown}
                          aria-label={`Move ${item.label} down`}
                          disabled={index === design.sectionsOrder.length - 1}
                          onClick={() => moveSection(section, 1)}
                        />
                      </li>
                    );
                  })}
                </ol>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Sections and product columns" description="Choose which details and columns appear on custom invoices." />
            <CardBody className="flex flex-col gap-5">
              <div className="grid gap-3 sm:grid-cols-2">
                {SECTION_OPTIONS.map(([field, label]) => (
                  <Switch key={field} label={label} checked={design[field]} onCheckedChange={(checked) => updateDesign(field, checked)} />
                ))}
                <Switch label="Show shop logo" checked={design.showLogo} onCheckedChange={(checked) => updateDesign("showLogo", checked)} />
                <Switch label="Show payment QR image" checked={design.showQrCode} onCheckedChange={(checked) => updateDesign("showQrCode", checked)} />
                <Switch label="Show signature image" checked={design.showSignature} onCheckedChange={(checked) => updateDesign("showSignature", checked)} />
              </div>
              <div>
                <p className="mb-2 text-sm font-medium text-fg">Product table columns</p>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {COLUMN_OPTIONS.map((column) => (
                    <Checkbox
                      key={column.value}
                      label={column.label}
                      checked={design.columns.includes(column.value)}
                      disabled={column.required}
                      onCheckedChange={(checked) =>
                        updateDesign(
                          "columns",
                          checked
                            ? [...design.columns, column.value]
                            : design.columns.filter((value) => value !== column.value)
                        )
                      }
                    />
                  ))}
                </div>
                <p className="mt-2 text-xs text-fg-muted">Item and line amount stay visible so every invoice remains clear.</p>
              </div>
              <Textarea
                label="Terms & conditions (one per line)"
                rows={4}
                maxLength={6000}
                value={design.terms.join("\n")}
                onChange={(event) =>
                  updateDesign(
                    "terms",
                    event.target.value.split(/\r?\n/).map((term) => term.trim()).filter(Boolean).slice(0, 20)
                  )
                }
                hint="Up to 20 lines, 300 characters each."
              />
            </CardBody>
          </Card>
          <div className="flex justify-end">
            <Button type="submit" icon={Save} loading={saving} disabled={!isDirty}>Save Design</Button>
          </div>
        </form>

        <Card className="h-fit xl:sticky xl:top-20">
          <CardHeader title="Live preview" description="Updates as you edit. Actual invoice values replace this sample data." />
          <div className="flex items-center justify-between gap-2 border-y border-line px-5 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="rounded-md bg-surface-2 px-2 py-1 text-xs font-medium text-fg-muted">A4</span>
              <span className="text-xs text-fg-muted" aria-live="polite">
                {isDirty ? "Unsaved changes" : "Saved design"}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                icon={ZoomOut}
                aria-label="Zoom out"
                disabled={zoom <= 0.35}
                onClick={() => setZoom((value) => Math.max(0.35, Math.round((value - 0.1) * 100) / 100))}
              />
              <span className="w-10 text-center text-xs tabular-nums text-fg-muted">{Math.round(zoom * 100)}%</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                icon={ZoomIn}
                aria-label="Zoom in"
                disabled={zoom >= 1.25}
                onClick={() => setZoom((value) => Math.min(1.25, Math.round((value + 0.1) * 100) / 100))}
              />
              <Button type="button" variant="secondary" size="sm" icon={Maximize2} onClick={() => setZoom(fitZoom)}>
                Fit
              </Button>
            </div>
          </div>
          <CardBody className="p-3 sm:p-4">
            <div ref={previewStageRef} className="h-[75vh] max-h-[780px] min-h-[420px] overflow-auto rounded-lg bg-surface-2 p-4">
              <div
                className="relative shrink-0"
                style={{
                  width: `${794 * zoom}px`,
                  height: `${1123 * zoom}px`,
                  marginInline: zoom <= fitZoom ? "auto" : 0,
                }}
              >
                <iframe
                  title="Custom invoice A4 preview"
                  srcDoc={previewHtml}
                  sandbox="allow-same-origin"
                  className="absolute left-0 top-0 rounded-sm border-0 bg-white transition-transform duration-150 ease-out"
                  style={{
                    width: "794px",
                    height: "1123px",
                    transform: `scale(${zoom})`,
                    transformOrigin: "top left",
                  }}
                />
              </div>
            </div>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
