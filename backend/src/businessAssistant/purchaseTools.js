const mongoose = require("mongoose");
const { z } = require("zod");
const purchases = require("../purchases/purchase.service");

// WhatsApp tools for supplier bills. Reading a bill and fixing the draft only
// touch the draft; stock, cost, supplier payable and the books change only
// in confirm_purchase, after the owner taps Confirm on the backend's own
// summary. Same service functions as the dashboard.

const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), "Invalid id");
const rupees = (paise) => (paise == null ? null : Math.round(paise) / 100);
const fmt = (paise) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(rupees(paise) || 0)}`;
const paise = (r) => (r == null ? r : Math.round(Number(r) * 100));
const dashboardUrl = (billId) => `${(process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "")}/dashboard/billing/purchases/${billId}`;
const dateText = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "date ?");
const qtyText = (qty, unit) => `${qty ?? "?"}${unit && unit !== "pc" ? ` ${unit}` : ""}`;

class PurchaseToolError extends Error {}

// What the model sees of a draft: enough to talk about it, ids to act on
function forModel({ bill, evaluation, products }) {
  const lines = evaluation?.lines || bill.lines;
  return {
    billId: String(bill._id),
    status: bill.status,
    readable: bill.extraction?.readable ?? null,
    isPurchaseBill: bill.extraction?.isPurchaseBill ?? null,
    readError: bill.extraction?.error || null,
    supplier: bill.supplier?.name || null,
    supplierIsNew: !bill.supplierId,
    billNo: bill.billNo,
    billDate: bill.billDate,
    total: rupees(evaluation?.totals.payable ?? bill.totalPaise),
    paid: rupees(bill.paidPaise),
    items: lines.slice(0, 40).map((l) => ({
      no: l.no,
      name: l.name,
      qty: l.qty,
      unit: l.unit,
      rate: rupees(l.ratePaise),
      amount: rupees(l.amountPaise),
      match:
        l.status === "MATCHED"
          ? products[String(l.productId)]?.name || "matched"
          : l.status === "NEW"
            ? `new product: ${l.newProduct?.name}`
            : l.status === "SKIP"
              ? "skipped (not stock)"
              : null,
      suggestions: (l.candidates || []).map((c) => ({ productId: String(c.productId), name: c.name })),
    })),
    moreItems: Math.max(0, lines.length - 40),
    problems: (evaluation?.problems || []).map((p) => p.message),
    warnings: (evaluation?.warnings || []).map((w) => w.message),
    readyToConfirm: Boolean(evaluation?.ok),
    note: bill.extraction?.notes || null,
    dashboardUrl: dashboardUrl(bill._id),
  };
}

const MAX_PREVIEW_LINES = 12;

// The confirmation the owner sees: built here from the checked draft, never
// by the model
function previewText({ bill, evaluation, products }) {
  const t = evaluation.totals;
  const out = [`🧾 Purchase bill: ${bill.supplier?.name || "?"}${bill.supplierId ? "" : " (new supplier)"}`, `Bill ${bill.billNo || "no. ?"} · ${dateText(bill.billDate)}`, ""];
  const shown = evaluation.lines.slice(0, evaluation.lines.length > MAX_PREVIEW_LINES ? 10 : MAX_PREVIEW_LINES);
  for (const l of shown) {
    const name = l.status === "NEW" ? `${l.newProduct.name} (new product)` : l.status === "SKIP" ? `${l.name} (not stock)` : products[String(l.productId)]?.name || l.name;
    const pack = l.factor && l.factor !== 1 && l.productUnit ? ` = ${l.baseQty} ${products[String(l.productId)]?.baseUnit || l.newProduct?.baseUnit || "pc"}` : "";
    out.push(`${l.no}. ${name} × ${qtyText(l.qty, l.productUnit || l.unit)}${pack} = ${fmt(l.taxablePaise)}`);
  }
  if (evaluation.lines.length > shown.length) out.push(`…and ${evaluation.lines.length - shown.length} more items (see dashboard)`);
  out.push("");
  const extras = [];
  if (t.charges) extras.push(`Freight/charges ${fmt(t.charges)}`);
  if (t.discount) extras.push(`Discount −${fmt(t.discount)}`);
  if (t.tax) extras.push(`GST ${fmt(t.tax)}${evaluation.gstClaimable ? " (input credit)" : " (added to cost)"}`);
  if (t.roundOff) extras.push(`Round off ${t.roundOff > 0 ? "" : "−"}${fmt(Math.abs(t.roundOff))}`);
  if (extras.length) out.push(extras.join(" · "));
  out.push(`Total ${fmt(t.payable)} · Paid ${fmt(t.paid)}${t.due ? ` · Udhaar to supplier ${fmt(t.due)}` : ""}`);
  for (const w of evaluation.warnings.slice(0, 5)) out.push(`⚠️ ${w.message}`);
  out.push("", "Stock will be added and purchase cost updated. Selling prices don't change.");
  return out.join("\n");
}

const PURCHASE_TOOLS = [
  {
    name: "scan_purchase_bill",
    group: "inventory",
    kind: "read",
    description:
      "Read the supplier bill (purchase bill, kachcha bill, supplier invoice) in the photo or PDF the owner sent in THIS message into a purchase draft. Nothing is added to stock until the owner confirms. Use when the photo/PDF is a bill from a supplier (has supplier name, items with qty, rates, amounts) or the owner says maal aaya / purchase entry / ye bill chadha do. A handwritten stock count list is not a bill: use bulk_update_stock for that.",
    parameters: { type: "object", properties: {} },
    schema: z.object({}),
    run: async (ctx) => {
      if (!ctx.media) throw new PurchaseToolError("There is no photo or PDF in this message. Ask the owner to send the bill photo again.");
      const req = await purchases.ownerReq(ctx.userId);
      try {
        const view = await purchases.createFromFile(req, { buffer: ctx.media.buffer, originalName: ctx.media.name, source: "WHATSAPP" });
        return forModel(view);
      } catch (error) {
        if (error.code === "DUPLICATE_FILE") {
          return { duplicate: true, message: error.message, billId: String(error.billId), status: error.billStatus, dashboardUrl: dashboardUrl(error.billId) };
        }
        throw error;
      }
    },
  },
  {
    name: "edit_purchase_bill",
    group: "inventory",
    kind: "read",
    description:
      "Fix a purchase draft (only the draft; nothing reaches stock until confirm_purchase). Use the owner's answers: match an item to a product (productId from search_products), add it as a new product (newProductName + newProductPrice selling price in rupees per unit + newProductUnit pc/kg/l/…), skip a line that isn't stock (carry bag, transport), or correct qty / unit / rate / amount, supplier name, bill number, bill date (YYYY-MM-DD), total, paid. Rupee amounts as numbers. Never fill a value the owner didn't give.",
    parameters: {
      type: "object",
      properties: {
        billId: { type: "string" },
        supplierName: { type: "string" },
        billNo: { type: "string" },
        billDate: { type: "string", description: "YYYY-MM-DD" },
        total: { type: "number" },
        paid: { type: "number" },
        paymentMethod: { type: "string", enum: ["CASH", "BANK", "UPI"] },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              no: { type: "integer" },
              productId: { type: "string" },
              newProductName: { type: "string" },
              newProductPrice: { type: "number" },
              newProductUnit: { type: "string" },
              skip: { type: "boolean" },
              qty: { type: "number" },
              unit: { type: "string" },
              rate: { type: "number" },
              amount: { type: "number" },
            },
            required: ["no"],
          },
        },
      },
      required: ["billId"],
    },
    schema: z.object({
      billId: objectId,
      supplierName: z.string().trim().min(1).max(120).optional(),
      billNo: z.string().trim().max(40).optional(),
      billDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      total: z.number().min(0).max(1e9).optional(),
      paid: z.number().min(0).max(1e9).optional(),
      paymentMethod: z.enum(["CASH", "BANK", "UPI"]).optional(),
      items: z
        .array(
          z.object({
            no: z.number().int().min(1),
            productId: objectId.optional(),
            newProductName: z.string().trim().min(1).max(200).optional(),
            newProductPrice: z.number().min(0).max(1e7).optional(),
            newProductUnit: z.enum(["pc", "kg", "g", "l", "ml", "m", "dozen", "pack", "box"]).optional(),
            skip: z.boolean().optional(),
            qty: z.number().positive().max(1e6).optional(),
            unit: z.string().trim().max(20).optional(),
            rate: z.number().min(0).max(1e7).optional(),
            amount: z.number().min(0).max(1e9).optional(),
          })
        )
        .max(60)
        .optional(),
    }),
    run: async (ctx, a) => {
      const patch = {};
      if (a.supplierName) patch.supplier = { name: a.supplierName };
      if (a.billNo !== undefined) patch.billNo = a.billNo;
      if (a.billDate) patch.billDate = a.billDate;
      if (a.total !== undefined) patch.totalPaise = paise(a.total);
      if (a.paid !== undefined) patch.paidPaise = paise(a.paid);
      if (a.paymentMethod) patch.paymentMethod = a.paymentMethod;
      if (a.items?.length) {
        patch.lines = a.items.map((i) => ({
          no: i.no,
          ...(i.productId && { productId: i.productId }),
          ...(i.newProductName || i.newProductPrice !== undefined ? { newProduct: { name: i.newProductName, pricePaise: i.newProductPrice === undefined ? null : paise(i.newProductPrice), baseUnit: i.newProductUnit } } : {}),
          ...(i.skip && { skip: true }),
          ...(i.qty !== undefined && { qty: i.qty }),
          ...(i.unit !== undefined && { unit: i.unit }),
          ...(i.rate !== undefined && { ratePaise: paise(i.rate) }),
          ...(i.amount !== undefined && { amountPaise: paise(i.amount) }),
        }));
      }
      const req = await purchases.ownerReq(ctx.userId);
      return forModel(await purchases.updateDraft(req, a.billId, patch));
    },
  },
  {
    name: "confirm_purchase",
    group: "inventory",
    kind: "write",
    description:
      "Ask the owner to confirm a purchase draft that has no problems left (readyToConfirm true). Converzi shows its own summary with Confirm / Edit / Cancel; on confirm the stock is added, purchase cost and the supplier's udhaar are updated. Never call this while the draft still has problems: ask the owner about them first.",
    parameters: { type: "object", properties: { billId: { type: "string" } }, required: ["billId"] },
    schema: z.object({ billId: objectId }),
    prepare: async (ctx, { billId }) => {
      const view = await purchases.view(ctx.userId, billId);
      if (view.bill.status !== "DRAFT") throw new PurchaseToolError(view.bill.status === "CONFIRMED" ? `This bill is already saved as ${view.bill.purchaseNo}.` : "This bill was discarded or reversed.");
      if (!view.evaluation.ok) {
        throw new PurchaseToolError(`Not ready to confirm. Problems: ${view.evaluation.problems.map((p) => p.message).join("; ")}. Ask the owner about these, or send them to the dashboard: ${dashboardUrl(billId)}`);
      }
      return {
        actionType: "confirm_purchase",
        payload: { billId: String(billId), version: view.bill.__v, editUrl: dashboardUrl(billId) },
        summary: previewText(view),
        editUrl: dashboardUrl(billId),
      };
    },
  },
];

const PURCHASE_EXECUTORS = {
  async confirm_purchase(ctx, p) {
    const req = await purchases.ownerReq(ctx.userId);
    const { summary: s } = await purchases.confirm(req, p.billId, { version: p.version });
    const lines = [`✅ Purchase saved: ${s.purchaseNo} · ${s.supplier} · ${fmt(s.total)}`, `Stock added for ${s.items} item${s.items === 1 ? "" : "s"}.`];
    if (s.due > 0) lines.push(`Udhaar to ${s.supplier}: ${fmt(s.due)} on this bill (total due ${fmt(s.supplierPayable)}).`);
    for (const h of s.priceHints.slice(0, 5)) {
      lines.push(`📈 ${h.name}: cost ${fmt(h.oldCostPaise)} → ${fmt(h.newCostPaise)}, selling ${fmt(h.sellingPricePaise)}. Price badalna ho to bolo "${h.name} price <naya rate>".`);
    }
    return { message: lines.join("\n"), before: null, after: s, entityType: "purchase", entityId: p.billId };
  },
};

module.exports = { PURCHASE_TOOLS, PURCHASE_EXECUTORS, PurchaseToolError, forModel, previewText, dashboardUrl };
