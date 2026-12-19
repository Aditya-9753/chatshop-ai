const crypto = require("crypto");
const path = require("path");
const mongoose = require("mongoose");
const PDFDocument = require("pdfkit");
const { Invoice } = require("../models/sales");
const { Store, Tenant } = require("../models/platform");
const { AppError } = require("../utils/helpers");

// Noto Sans comes in per-script subsets: Latin letters and digits are in
// one file, Devanagari letters and ₹ in another. Each piece of text is
// drawn in runs, each run in the file that has its glyphs (see scriptRuns).
const FONT_DIR = path.resolve(__dirname, "../../../node_modules/@fontsource/noto-sans-devanagari/files");
const FONTS = {
  latin: path.join(FONT_DIR, "noto-sans-devanagari-latin-400-normal.woff"),
  latinBold: path.join(FONT_DIR, "noto-sans-devanagari-latin-700-normal.woff"),
  deva: path.join(FONT_DIR, "noto-sans-devanagari-devanagari-400-normal.woff"),
  devaBold: path.join(FONT_DIR, "noto-sans-devanagari-devanagari-700-normal.woff"),
};
// Kept for callers that pick a font before writing; every write re-picks per run
const DEVANAGARI_FONT = FONTS.deva;

// Devanagari block, Vedic extensions, joiners and the rupee sign
const DEVA_CHAR = /[\u0900-\u097F\u1CD0-\u1CFF\uA8E0-\uA8FF\u200C\u200D\u20B9]/;

// "₹1,200 रमेश" -> [["deva","₹"],["latin","1,200 "],["deva","रमेश"]]
function scriptRuns(text) {
  const runs = [];
  for (const ch of String(text)) {
    const script = DEVA_CHAR.test(ch) ? "deva" : "latin";
    const last = runs[runs.length - 1];
    // Spaces stay with the run they're in
    if (last && (last[0] === script || ch === " ")) last[1] += ch;
    else runs.push([script, ch]);
  }
  return runs;
}

// doc.text that switches font per script run; opts.bold picks the 700 weight
function withScriptFonts(doc) {
  const raw = doc.text.bind(doc);
  doc.text = (text, x, y, opts) => {
    if (typeof x === "object" && x !== null) [opts, x, y] = [x, undefined, undefined];
    const { bold, ...rest } = opts || {};
    const runs = scriptRuns(text ?? "");
    if (!runs.length) runs.push(["latin", ""]);
    const fontOf = (script) => FONTS[bold ? `${script}Bold` : script];
    // PDFKit can't right-align or centre a line made of several fonts: when
    // it fits on one line, measure the runs and place each one ourselves
    if (runs.length > 1 && x !== undefined && rest.width && (rest.align === "right" || rest.align === "center")) {
      const widths = runs.map(([script, part]) => doc.font(fontOf(script)).widthOfString(part));
      const total = widths.reduce((a, w) => a + w, 0);
      if (total <= rest.width) {
        const top = y ?? doc.y;
        let left = x + (rest.align === "right" ? rest.width - total : (rest.width - total) / 2);
        runs.forEach(([script, part], i) => {
          doc.font(fontOf(script));
          raw(part, left, top, { lineBreak: false });
          left += widths[i];
        });
        doc.x = x;
        doc.y = top + doc.currentLineHeight(true);
        return doc;
      }
    }
    runs.forEach(([script, part], i) => {
      doc.font(fontOf(script));
      const more = i < runs.length - 1;
      if (i === 0) raw(part, x, y, { ...rest, continued: more || rest.continued });
      else raw(part, { continued: more || rest.continued });
    });
    return doc;
  };
  return doc;
}

const GRIDFS_BUCKET = "whatsappInvoicePdfs";
let gridFsIndexPromise;

function gridFs() {
  const db = mongoose.connection.db;
  if (!db) throw new Error("MongoDB must be connected to store invoice PDFs");
  if (!gridFsIndexPromise) {
    gridFsIndexPromise = db
      .collection(`${GRIDFS_BUCKET}.files`)
      .createIndex(
        { "metadata.deleteAfter": 1 },
        { name: "whatsapp_invoice_pdf_delete_after" },
      );
  }
  const bucket = new mongoose.mongo.GridFSBucket(db, { bucketName: GRIDFS_BUCKET });
  return { bucket, indexReady: gridFsIndexPromise };
}

function money(paise) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
  }).format((Number(paise) || 0) / 100);
}

async function loadInvoice(tenantId, invoiceId) {
  const invoice = await Invoice.findOne({ tenantId, _id: invoiceId }).lean();
  if (!invoice) throw new AppError(404, "Invoice nahi mila");
  const store = await Store.findOne({ tenantId, _id: invoice.storeId }).lean();
  if (!store) throw new AppError(404, "Invoice store nahi mila");
  // Bills made before the shop saved terms print its current terms
  const tenant = invoice.seller?.terms ? null : await Tenant.findById(tenantId).select("invoiceTerms").lean();
  const terms = invoice.seller?.terms ?? tenant?.invoiceTerms ?? "";
  return { invoice, store, terms };
}

function renderInvoicePdf({ invoice, store, terms = "" }) {
  const noGst = invoice.taxMode === "NONE";
  const termLines = String(terms || "").split("\n").map((t) => t.trim()).filter(Boolean);
  return new Promise((resolve, reject) => {
    const doc = withScriptFonts(new PDFDocument({ size: "A4", margin: 42, bufferPages: true }));
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));

    doc.font(DEVANAGARI_FONT).fontSize(18).fillColor("#111827");
    doc.fillColor("#312e81").text(noGst ? "INVOICE" : "TAX INVOICE", { align: "right", bold: true });
    doc.moveDown(0.5);
    doc.font(DEVANAGARI_FONT).fontSize(14).fillColor("#111827").text(invoice.seller?.legalName || invoice.seller?.name || store.name || "", { bold: true });
    doc.font(DEVANAGARI_FONT).fontSize(9).fillColor("#374151");
    doc.text(invoice.seller?.storeName || store.name || "");
    doc.text(invoice.seller?.address || store.address || "");
    if (invoice.seller?.phone || store.phone) doc.text(`Phone: ${invoice.seller?.phone || store.phone}`);
    if (invoice.seller?.gstin) doc.text(`GSTIN: ${invoice.seller.gstin}`);
    doc.moveDown(0.8);

    const top = doc.y;
    doc.font(DEVANAGARI_FONT).fontSize(10).fillColor("#111827").text("Invoice details", 42, top);
    doc.font(DEVANAGARI_FONT).fontSize(9).fillColor("#374151");
    doc.text(`Number: ${invoice.invoiceNo}`, 42, top + 16);
    doc.text(`Date: ${invoice.date || ""}`, 42, top + 30);
    doc.text(`Status: ${invoice.status || ""}`, 42, top + 44);
    doc.font(DEVANAGARI_FONT).fillColor("#111827").text("Bill to", 320, top);
    doc.font(DEVANAGARI_FONT).fontSize(9).fillColor("#374151");
    doc.text(invoice.customer?.name || "", 320, top + 16, { width: 230 });
    doc.text(invoice.customer?.phone || "", 320, top + 30, { width: 230 });
    doc.text(invoice.customer?.address || "", 320, top + 44, { width: 230 });
    if (invoice.customer?.gstin) doc.text(`GSTIN: ${invoice.customer.gstin}`, 320, top + 58);
    doc.y = Math.max(top + 78, doc.y + 8);

    const columns = { item: 42, hsn: 290, qty: 350, taxable: 390, gst: 455, total: 510 };
    const drawTableHeader = () => {
      const y = doc.y;
      doc.rect(42, y, 511, 20).fill("#f3f4f6");
      doc.fillColor("#111827").font(DEVANAGARI_FONT).fontSize(8);
      doc.text("Item", columns.item + 4, y + 6, { width: 230 });
      doc.text("HSN", columns.hsn, y + 6, { width: 50 });
      doc.text("Qty", columns.qty, y + 6, { width: 30, align: "right" });
      doc.text("Taxable", columns.taxable, y + 6, { width: 60, align: "right" });
      doc.text("GST", columns.gst, y + 6, { width: 45, align: "right" });
      doc.text("Total", columns.total, y + 6, { width: 40, align: "right" });
      doc.y = y + 24;
    };
    drawTableHeader();

    for (const line of invoice.lines || []) {
      if (doc.y > 720) {
        doc.addPage();
        drawTableHeader();
      }
      const y = doc.y;
      doc.font(DEVANAGARI_FONT).fontSize(8).fillColor("#111827");
      // The unit sold goes with the name ("Sugar · kg"): the qty column is narrow
      const unit = line.unit && line.unit !== "pc" ? ` · ${line.unit}` : "";
      doc.text(`${String(line.name || "").slice(0, 60)}${unit}`, columns.item + 4, y, { width: 230 });
      doc.text(String(line.hsn || ""), columns.hsn, y, { width: 50 });
      doc.text(String(line.qty || 0), columns.qty, y, { width: 30, align: "right" });
      doc.text(money(line.taxable), columns.taxable, y, { width: 60, align: "right" });
      doc.text(money((line.cgst || 0) + (line.sgst || 0) + (line.igst || 0)), columns.gst, y, { width: 45, align: "right" });
      doc.text(money(line.gross), columns.total, y, { width: 40, align: "right" });
      doc.moveTo(42, y + 16).lineTo(553, y + 16).strokeColor("#e5e7eb").stroke();
      doc.y = y + 21;
    }

    if (doc.y > 680) doc.addPage();
    doc.moveDown(0.5);
    const totalX = 330;
    const totalY = doc.y;
    // Only the taxes this bill has (none on a bill without GST)
    const rows = noGst
      ? []
      : [
          ["Taxable", invoice.taxable],
          ...(invoice.igst ? [["IGST", invoice.igst]] : [["CGST", invoice.cgst], ["SGST", invoice.sgst]]),
        ];
    if (invoice.discount) rows.push(["Discount (included)", invoice.discount]);
    doc.font(DEVANAGARI_FONT).fontSize(9).fillColor("#374151");
    let y = totalY;
    for (const [label, value] of rows) {
      doc.text(label, totalX, y);
      doc.text(money(value), 455, y, { width: 95, align: "right" });
      y += 15;
    }
    doc.rect(totalX - 6, y + 2, 559 - totalX, 22).fill("#312e81");
    doc.font(DEVANAGARI_FONT).fontSize(11).fillColor("#ffffff");
    doc.text("Grand total", totalX, y + 6, { bold: true });
    doc.text(money(invoice.grossTotal), 440, y + 6, { width: 110, align: "right", bold: true });
    y += 32;
    doc.font(DEVANAGARI_FONT).fontSize(9).fillColor("#374151");
    doc.text(`Paid: ${money(invoice.amountPaid ?? invoice.paidAtSale)}`, totalX, y);
    if (invoice.balanceDue > 0) {
      doc.fillColor("#b91c1c").text(`Balance due: ${money(invoice.balanceDue)}`, totalX, y + 15);
      y += 15;
    }
    doc.y = y + 28;

    // Terms (left) and signature (right), kept together on one page
    const termsHeight = termLines.length ? 18 + termLines.length * 13 : 12;
    if (doc.y + Math.max(termsHeight, 60) > 790) doc.addPage();
    const footY = doc.y;
    doc.moveTo(42, footY - 8).lineTo(553, footY - 8).strokeColor("#e5e7eb").stroke();
    if (termLines.length) {
      doc.font(DEVANAGARI_FONT).fontSize(8).fillColor("#6b7280").text("TERMS & CONDITIONS", 42, footY, { width: 300 });
      doc.fontSize(8).fillColor("#374151");
      termLines.forEach((t, i) => doc.text(`${i + 1}. ${t}`, 42, footY + 14 + i * 13, { width: 300 }));
    } else {
      doc.font(DEVANAGARI_FONT).fontSize(8).fillColor("#6b7280").text("This is a computer generated invoice.", 42, footY, { width: 300 });
    }
    const shop = invoice.seller?.legalName || invoice.seller?.name || store.name || "";
    doc.font(DEVANAGARI_FONT).fontSize(9).fillColor("#111827").text(`For ${shop}`, 360, footY, { width: 193, align: "right" });
    doc.moveTo(400, footY + 44).lineTo(553, footY + 44).strokeColor("#9ca3af").stroke();
    doc.fontSize(8).fillColor("#6b7280").text("Authorised signatory", 360, footY + 48, { width: 193, align: "right" });
    doc.y = Math.max(doc.y, footY + 70);
    doc.fontSize(8).fillColor("#6b7280").text("Thank you for shopping with us!", 42, doc.y, { width: 511, align: "center" });
    doc.end();
  });
}

function signingSecret() {
  const secret = process.env.WHATSAPP_BILL_URL_SECRET || process.env.META_APP_SECRET;
  if (!secret) throw new Error("WHATSAPP_BILL_URL_SECRET must be configured");
  return secret;
}

function signature(invoiceId, expiresAt) {
  return crypto
    .createHmac("sha256", signingSecret())
    .update(`${invoiceId}.${expiresAt}`)
    .digest("hex");
}

function createSignedUrl(invoiceId, lifetimeMs = 10 * 60 * 1000) {
  const base = process.env.PUBLIC_BASE_URL;
  if (!base) throw new Error("PUBLIC_BASE_URL is required for WhatsApp bill delivery");
  const expiresAt = Math.floor((Date.now() + lifetimeMs) / 1000);
  const signed = signature(String(invoiceId), expiresAt);
  return `${base.replace(/\/$/, "")}/api/emi/public/invoices/${invoiceId}/pdf?expires=${expiresAt}&sig=${signed}`;
}

function assertDeliveryConfig() {
  if (!process.env.PUBLIC_BASE_URL) {
    throw new Error("PUBLIC_BASE_URL is required for WhatsApp bill delivery");
  }
  signingSecret();
}

function billSignature(jobId, expiresAt) {
  return crypto
    .createHmac("sha256", signingSecret())
    .update(`whatsapp-bill.${jobId}.${expiresAt}`)
    .digest("hex");
}

function createBillSignedUrl(jobId, lifetimeMs = 10 * 60 * 1000) {
  const base = process.env.PUBLIC_BASE_URL;
  if (!base) throw new Error("PUBLIC_BASE_URL is required for WhatsApp bill delivery");
  const expiresAt = Math.floor((Date.now() + lifetimeMs) / 1000);
  const signed = billSignature(String(jobId), expiresAt);
  return `${base.replace(/\/$/, "")}/api/emi/public/whatsapp-bills/${jobId}/pdf?expires=${expiresAt}&sig=${signed}`;
}

function verifyBillSignedUrl(jobId, expiresAt, givenSignature) {
  if (!/^\d+$/.test(String(expiresAt || "")) || !/^[a-f\d]{64}$/i.test(String(givenSignature || ""))) {
    return false;
  }
  const expiry = Number(expiresAt);
  const now = Math.floor(Date.now() / 1000);
  if (expiry <= now || expiry > now + 15 * 60) return false;
  const expected = Buffer.from(billSignature(String(jobId), expiry));
  const actual = Buffer.from(givenSignature);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

async function storeBillPdf({ jobId, tenantId, invoiceId, buffer }) {
  const { bucket, indexReady } = gridFs();
  await indexReady;
  const upload = bucket.openUploadStream(`invoice-${invoiceId}.pdf`, {
    contentType: "application/pdf",
    metadata: {
      jobId: String(jobId),
      tenantId: String(tenantId),
      invoiceId: String(invoiceId),
      deleteAfter: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
  return new Promise((resolve, reject) => {
    upload.once("error", reject);
    upload.once("finish", () => resolve(upload.id));
    upload.end(buffer);
  });
}

async function loadStoredBillPdf({ fileId, tenantId, jobId }) {
  if (!mongoose.Types.ObjectId.isValid(String(fileId || ""))) {
    throw new AppError(404, "Invoice PDF nahi mila");
  }
  const { bucket, indexReady } = gridFs();
  await indexReady;
  const file = await mongoose.connection.db
    .collection(`${GRIDFS_BUCKET}.files`)
    .findOne({
      _id: new mongoose.Types.ObjectId(fileId),
      "metadata.tenantId": String(tenantId),
      "metadata.jobId": String(jobId),
    });
  if (!file) throw new AppError(404, "Invoice PDF nahi mila");
  return new Promise((resolve, reject) => {
    const chunks = [];
    const stream = bucket.openDownloadStream(file._id);
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.once("error", reject);
    stream.once("end", () => resolve(Buffer.concat(chunks)));
  });
}

async function deleteExpiredBillPdfs(limit = 100) {
  const { bucket, indexReady } = gridFs();
  await indexReady;
  const files = await mongoose.connection.db
    .collection(`${GRIDFS_BUCKET}.files`)
    .find({ "metadata.deleteAfter": { $lte: new Date() } })
    .sort({ "metadata.deleteAfter": 1 })
    .limit(limit)
    .project({ _id: 1 })
    .toArray();
  for (const file of files) await bucket.delete(file._id);
  return files.length;
}

function verifySignedUrl(invoiceId, expiresAt, givenSignature) {
  if (!/^\d+$/.test(String(expiresAt || "")) || !/^[a-f\d]{64}$/i.test(String(givenSignature || ""))) {
    return false;
  }
  const expiry = Number(expiresAt);
  const now = Math.floor(Date.now() / 1000);
  if (expiry <= now || expiry > now + 15 * 60) return false;
  const expected = Buffer.from(signature(String(invoiceId), expiry));
  const actual = Buffer.from(givenSignature);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

module.exports = {
  loadInvoice,
  renderInvoicePdf,
  createSignedUrl,
  assertDeliveryConfig,
  createBillSignedUrl,
  verifyBillSignedUrl,
  storeBillPdf,
  loadStoredBillPdf,
  deleteExpiredBillPdfs,
  verifySignedUrl,
};
