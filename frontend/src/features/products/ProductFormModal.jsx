import React, { useEffect, useRef, useState } from "react";
import { ImagePlus, Plus, Trash2, X } from "lucide-react";
import { assetUrl } from "../../config/api.config";
import { Alert, Button, cn, Input, Modal, Select, Switch, Textarea } from "../../components/ui";

const EMPTY = {
  name: "",
  description: "",
  price: "",
  comparePrice: "",
  wholesalePrice: "",
  costPrice: "",
  stock: "",
  baseUnit: "pc",
  units: [],
  category: "",
  sku: "",
  isActive: true,
  hsn: "",
  gstRatePct: "18",
  serialized: false,
};
const BASE_UNITS = [
  { value: "pc", label: "Piece (pc)" },
  { value: "kg", label: "Kilogram (kg)" },
  { value: "g", label: "Gram (g)" },
  { value: "l", label: "Litre (l)" },
  { value: "ml", label: "Millilitre (ml)" },
  { value: "m", label: "Metre (m)" },
  { value: "dozen", label: "Dozen" },
  { value: "pack", label: "Pack" },
  { value: "box", label: "Box" },
];
// Loose goods can be stocked and sold in fractions (2.5 kg)
const DECIMAL_UNITS = ["kg", "g", "l", "ml", "m"];
const paiseToText = (paise) => (Number.isInteger(paise) ? String(paise / 100) : "");
const MAX_IMAGE_MB = 5;

// Drop zone with preview; click or drag an image onto it
function ImageDrop({ preview, onFile, onClear }) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  const take = (file) => {
    if (file && file.type.startsWith("image/")) onFile(file);
  };

  return (
    <div>
      <span className="mb-1.5 block text-caption font-medium text-fg">Image</span>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          take(e.dataTransfer.files?.[0]);
        }}
        className={cn(
          "relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl border border-dashed transition-colors",
          dragging ? "border-accent bg-accent-soft" : "border-line-strong bg-surface-2"
        )}
      >
        {preview ? (
          <>
            <img src={preview} alt="Product preview" className="h-full w-full object-cover" />
            <div className="absolute right-2 top-2 flex gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => inputRef.current?.click()}>
                Replace
              </Button>
              <Button size="icon-sm" variant="secondary" icon={X} onClick={onClear} aria-label="Remove image" />
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex h-full w-full flex-col items-center justify-center gap-2 text-center"
          >
            <ImagePlus className="h-6 w-6 text-fg-muted" aria-hidden="true" />
            <span className="text-sm font-medium text-fg">Drop an image or click to upload</span>
            <span className="text-xs text-fg-muted">PNG, JPG or WebP, up to {MAX_IMAGE_MB} MB</span>
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          take(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

export default function ProductFormModal({ open, onOpenChange, product, categories, onSave }) {
  const [form, setForm] = useState(EMPTY);
  const [image, setImage] = useState(null);
  const [preview, setPreview] = useState(null);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(
      product
        ? {
            ...EMPTY,
            ...product,
            price: String(product.price ?? ""),
            comparePrice: product.comparePrice ? String(product.comparePrice) : "",
            wholesalePrice: paiseToText(product.wholesalePricePaise),
            // The latest purchase cost; the average follows purchases
            costPrice: paiseToText(product.lastCostPaise ?? product.avgCostPaise) || (product.costPrice ? String(product.costPrice) : ""),
            stock: String(product.stock ?? ""),
            baseUnit: product.baseUnit || "pc",
            units: (product.units || []).map((u) => ({ name: u.name, factor: String(u.factor) })),
            description: product.description || "",
            category: product.category || "",
            sku: product.sku || "",
            hsn: product.hsn || "",
            gstRatePct: String(product.gstRatePct ?? 18),
            serialized: Boolean(product.serialized),
          }
        : EMPTY
    );
    setImage(null);
    setPreview(product?.images?.[0] ? assetUrl(product.images[0]) : null);
    setErrors({});
    setError("");
  }, [open, product]);

  useEffect(() => () => preview?.startsWith("blob:") && URL.revokeObjectURL(preview), [preview]);

  const initialCost = product ? paiseToText(product.lastCostPaise ?? product.avgCostPaise) || (product.costPrice ? String(product.costPrice) : "") : "";

  const set = (field) => (e) => {
    setForm({ ...form, [field]: e.target.value });
    setErrors({ ...errors, [field]: undefined });
  };

  const pickImage = (file) => {
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
      setError(`Images must be under ${MAX_IMAGE_MB} MB`);
      return;
    }
    setError("");
    setImage(file);
    setPreview(URL.createObjectURL(file));
  };

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    if (!form.name.trim()) next.name = "Enter a product name";
    if (!(Number(form.price) >= 0) || form.price === "") next.price = "Enter a price";
    if (form.comparePrice && Number(form.comparePrice) < Number(form.price)) next.comparePrice = "MRP can't be below the selling price";
    if (form.wholesalePrice !== "" && !(Number(form.wholesalePrice) > 0)) next.wholesalePrice = "Enter a price above 0";
    if (form.costPrice !== "" && !(Number(form.costPrice) >= 0)) next.costPrice = "Enter the purchase price";
    if (form.stock !== "" && !(Number(form.stock) >= 0)) next.stock = "Stock can't be negative";
    else if (form.stock !== "" && !DECIMAL_UNITS.includes(form.baseUnit) && !Number.isInteger(Number(form.stock))) next.stock = `Whole ${form.baseUnit} only`;
    const packNames = new Set([form.baseUnit]);
    for (const u of form.units) {
      const name = u.name.trim().toLowerCase();
      if (!name || packNames.has(name) || !(Number(u.factor) > 0)) next.units = "Each pack needs its own name and how many it holds";
      packNames.add(name);
    }
    setErrors(next);
    if (Object.keys(next).length) return;

    const data = new FormData();
    data.append("name", form.name.trim());
    data.append("description", form.description.trim());
    data.append("price", form.price);
    if (form.comparePrice) data.append("comparePrice", form.comparePrice);
    data.append("stock", form.stock || "0");
    data.append("baseUnit", form.baseUnit);
    data.append("units", JSON.stringify(form.units.map((u) => ({ name: u.name.trim().toLowerCase(), factor: Number(u.factor) }))));
    // Blank clears the price; the server stores paise. Purchase price only
    // when typed: re-sending it would reset the average cost purchases keep
    data.append("wholesalePrice", form.wholesalePrice);
    if (!product ? form.costPrice !== "" : form.costPrice !== initialCost) data.append("costPrice", form.costPrice);
    data.append("category", form.category.trim());
    data.append("sku", form.sku.trim());
    data.append("isActive", String(form.isActive));
    data.append("hsn", form.hsn.trim());
    data.append("gstRatePct", form.gstRatePct);
    if (!product) data.append("serialized", String(form.serialized));
    if (image) data.append("image", image);

    setSaving(true);
    try {
      await onSave(data);
      onOpenChange(false);
    } catch (err) {
      setError(err.message || "Couldn't save the product");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={product ? "Edit item" : "Add item"}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="product-form" loading={saving}>
            {product ? "Save changes" : "Add item"}
          </Button>
        </>
      }
    >
      <form id="product-form" onSubmit={submit} noValidate className="grid grid-cols-1 gap-5 md:grid-cols-[220px_minmax(0,1fr)]">
        <ImageDrop
          preview={preview}
          onFile={pickImage}
          onClear={() => {
            setImage(null);
            setPreview(null);
          }}
        />
        <div className="flex flex-col gap-4">
          <Input label="Name" required value={form.name} onChange={set("name")} error={errors.name} autoFocus />
          <Textarea label="Description" rows={3} value={form.description} onChange={set("description")} hint="Shown when you send this product in chat" />
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Sold by"
              value={form.baseUnit}
              onChange={set("baseUnit")}
              options={BASE_UNITS}
              disabled={form.serialized}
              hint="Stock and prices are per this unit"
            />
            <Input
              label={`Stock (${form.baseUnit})`}
              type="number"
              min={0}
              step={DECIMAL_UNITS.includes(form.baseUnit) ? "0.001" : "1"}
              value={form.stock}
              onChange={set("stock")}
              error={errors.stock}
              disabled={form.serialized}
              hint={form.serialized ? "Counted by IMEI" : undefined}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Input label={`Selling price ₹/${form.baseUnit}`} type="number" min={0} step="0.01" required value={form.price} onChange={set("price")} error={errors.price} />
            <Input label="Wholesale ₹" type="number" min={0} step="0.01" value={form.wholesalePrice} onChange={set("wholesalePrice")} error={errors.wholesalePrice} hint="For wholesale customers" />
            <Input label="MRP ₹" type="number" min={0} step="0.01" value={form.comparePrice} onChange={set("comparePrice")} error={errors.comparePrice} />
            <Input label="Purchase price ₹" type="number" min={0} step="0.01" value={form.costPrice} onChange={set("costPrice")} error={errors.costPrice} hint="Never shown to customers" />
          </div>
          {product && Number.isInteger(product.avgCostPaise) && product.avgCostPaise !== product.lastCostPaise && (
            <p className="-mt-2 text-caption text-fg-muted">Average purchase cost ₹{product.avgCostPaise / 100} (used for profit)</p>
          )}
          {!form.serialized && (
            <div>
              <span className="mb-1.5 block text-caption font-medium text-fg">Packs (optional)</span>
              <div className="flex flex-col gap-2">
                {form.units.map((u, i) => (
                  <div key={i} className="flex items-end gap-2">
                    <Input
                      aria-label="Pack name"
                      placeholder="carton"
                      value={u.name}
                      onChange={(e) => setForm({ ...form, units: form.units.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })}
                      className="flex-1"
                    />
                    <span className="pb-2 text-caption text-fg-muted">=</span>
                    <Input
                      aria-label={`How many ${form.baseUnit} in the pack`}
                      type="number"
                      min={0}
                      step="0.001"
                      value={u.factor}
                      onChange={(e) => setForm({ ...form, units: form.units.map((x, j) => (j === i ? { ...x, factor: e.target.value } : x)) })}
                      className="w-24"
                    />
                    <span className="pb-2 text-caption text-fg-muted">{form.baseUnit}</span>
                    <Button size="icon-sm" variant="ghost" icon={Trash2} aria-label="Remove pack" onClick={() => setForm({ ...form, units: form.units.filter((_, j) => j !== i) })} />
                  </div>
                ))}
                <Button size="sm" variant="ghost" icon={Plus} className="self-start" onClick={() => setForm({ ...form, units: [...form.units, { name: "", factor: "" }] })}>
                  Add a pack (e.g. 1 carton = 24 {form.baseUnit})
                </Button>
                {errors.units && <p className="text-caption text-danger-fg">{errors.units}</p>}
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label="Category" list="product-categories" value={form.category} onChange={set("category")} />
            <datalist id="product-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <Input label="SKU" value={form.sku} onChange={set("sku")} inputClassName="font-mono" />
          </div>
          {/* Printed on GST invoices in EMI & billing */}
          <div className="grid grid-cols-2 gap-3">
            <Input label="HSN code" value={form.hsn} onChange={set("hsn")} inputClassName="font-mono" hint="e.g. 8517 for mobile phones" />
            <Select
              label="GST rate"
              value={form.gstRatePct}
              onChange={set("gstRatePct")}
              options={[0, 5, 12, 18, 28].map((r) => ({ value: String(r), label: `${r}%` }))}
            />
          </div>
          {!product && (
            <Switch
              label="Sold by IMEI / serial number"
              description="For phones: stock is counted from the IMEIs you receive in EMI & billing → Stock & IMEI."
              checked={form.serialized}
              onCheckedChange={(serialized) => setForm({ ...form, serialized })}
            />
          )}
          <Switch
            label="Available for sale"
            description="Hidden products can't be added to orders or sent in chat."
            checked={form.isActive}
            onCheckedChange={(isActive) => setForm({ ...form, isActive })}
          />
          {error && <Alert tone="danger">{error}</Alert>}
        </div>
      </form>
    </Modal>
  );
}
