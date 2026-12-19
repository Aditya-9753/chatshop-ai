const mongoose = require("mongoose");
const Product = require("../models/Product.model");
const User = require("../models/User.model");
const sharedCache = require("../utils/sharedCache");
const { Tenant } = require("../emi/models/platform");
const { JournalEntry } = require("../emi/models/finance");
const { AppError, withTxn, nextSeq, pad, saveJournals, audit, today } = require("../emi/utils/helpers");
const { ACC, dr, cr, journal, reverse: reverseJournal } = require("../emi/domain/ledger");
const { assertWithinLimit } = require("../billing/subscriptions");
const stock = require("../inventory/stock.service");
const { BASE_UNITS } = require("../inventory/units");
const { Supplier, SupplierItemMap, PurchaseBill } = require("./models");
const files = require("./files");
const { extract } = require("./extract");
const D = require("./domain");

// Purchase bills: a supplier's bill (photo, PDF or typed in) becomes a DRAFT;
// the owner checks it, matches items to products, and confirms. Confirming
// adds the stock (stock movements), updates purchase cost (weighted average
// and last cost), the supplier's payable, and the books, all in one
// transaction. A confirmed bill can be reversed as long as its stock is
// still there. Dashboard and WhatsApp call these same functions.

const PAYMENT_ACCOUNT = { CASH: ACC.CASH, BANK: ACC.BANK, UPI: ACC.BANK };
const isOid = (v) => mongoose.Types.ObjectId.isValid(String(v || "")) && String(v).length === 24;
const digits = (s) => String(s || "").replace(/\D/g, "").slice(-10);

// The owner acting on their own shop (WhatsApp has no HTTP request)
async function ownerReq(userId) {
  const user = await User.findById(userId).select("name email role");
  if (!user) throw new AppError(404, "Account nahi mila");
  return { user, emi: { tenantId: user._id, isOwner: true } };
}

async function shopGstin(tenantId) {
  const tenant = await Tenant.findById(tenantId).select("gstin").lean();
  if (tenant?.gstin) return tenant.gstin;
  const user = await User.findById(tenantId).select("businessInfo.gstNumber").lean();
  return user?.businessInfo?.gstNumber || null;
}

const validDate = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ""))) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  // A bill dated more than a day ahead was misread
  if (s > today(Date.now() + 24 * 3600 * 1000)) return null;
  return s;
};

// ---------- reading the AI's output into a draft ----------

function fromExtraction(data) {
  const unclear = new Set(data.unclear || []);
  const lines = data.items.map((item, i) => ({
    no: i + 1,
    raw: item,
    name: String(item.name || item.nameLatin || "").trim().slice(0, 200),
    nameLatin: item.nameLatin || null,
    qty: item.qty != null && item.qty >= 0 ? Math.round(item.qty * 1000) / 1000 : null,
    unit: D.normalizeUnit(item.unit),
    ratePaise: D.toPaise(item.rate),
    discountPaise: D.toPaise(item.discount),
    taxPct: item.taxPct != null && item.taxPct >= 0 && item.taxPct <= 40 ? item.taxPct : null,
    taxPaise: D.toPaise(item.taxAmount),
    amountPaise: D.toPaise(item.amount),
    hsn: item.hsn || undefined,
    barcode: item.barcode || undefined,
    unclear: [...new Set([...(item.unclear || []), ...(item.name ? [] : ["name"])])],
  }));

  // GST printed only as a bill total
  const taxTotal = D.toPaise(data.taxTotal);
  const lineTax = lines.reduce((a, l) => a + (l.taxPaise || 0), 0);
  const inclusive = data.amountsIncludeTax === true;
  let extraTaxPaise = 0;
  if (taxTotal && !lineTax) {
    if (inclusive) {
      // Inside the amounts: spread it over the lines by value
      const shares = D.allocate(taxTotal, lines.map((l) => l.amountPaise || 0));
      lines.forEach((l, i) => {
        l.taxPaise = shares[i];
      });
    } else extraTaxPaise = taxTotal;
  }

  const charges = (data.charges || []).filter((c) => c.amount != null).map((c) => ({ label: String(c.label).slice(0, 60), amountPaise: D.toPaise(c.amount) }));
  const billDate = validDate(data.billDate);
  if (data.billDate && !billDate) unclear.add("billDate");
  const gstin = String(data.supplier?.gstin || "").toUpperCase().replace(/\s/g, "");
  return {
    supplier: {
      name: data.supplier?.name ? String(data.supplier.name).trim().slice(0, 120) : undefined,
      phone: data.supplier?.phone || undefined,
      gstin: D.gstinOk(gstin) ? gstin : undefined,
      address: data.supplier?.address || undefined,
    },
    billNo: data.billNo ? String(data.billNo).trim().slice(0, 40) : null,
    billDate,
    lines,
    charges,
    chargesPaise: charges.reduce((a, c) => a + (c.amountPaise || 0), 0),
    billDiscountPaise: Math.abs(D.toPaise(data.billDiscount) || 0),
    roundOffPaise: D.toPaise(data.roundOff) || 0,
    extraTaxPaise,
    amountsIncludeTax: inclusive,
    totalPaise: D.toPaise(data.total),
    paidPaise: Math.max(0, D.toPaise(data.paid) || 0),
    unclear: [...unclear, ...(gstin && !D.gstinOk(gstin) ? ["supplier.gstin"] : [])],
  };
}

// ---------- matching ----------

async function matchSupplier(tenantId, supplier = {}) {
  if (supplier.gstin) {
    const s = await Supplier.findOne({ tenantId, gstin: supplier.gstin, active: { $ne: false } });
    if (s) return s;
  }
  const phone = digits(supplier.phone);
  if (phone.length === 10) {
    const s = await Supplier.findOne({ tenantId, phone: new RegExp(`${phone}$`), active: { $ne: false } });
    if (s) return s;
  }
  const key = D.nameKey(supplier.name);
  if (key) return Supplier.findOne({ tenantId, nameKey: key, active: { $ne: false } });
  return null;
}

const PRODUCT_FIELDS = "name sku baseUnit units price avgCostPaise lastCostPaise costPrice stock gstRatePct serialized isActive";

const tokens = (key) => new Set(key.split(" ").filter((t) => t.length > 1));
function similarity(a, b) {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common += 1;
  return common / Math.max(ta.size, tb.size);
}

/**
 * Match bill lines to this shop's products: the supplier's remembered item
 * names first, then barcode / SKU, then an exact name. Close names become
 * suggestions for the owner, never a match on their own.
 */
async function matchLines(tenantId, supplierId, lines) {
  const products = await Product.find({ userId: tenantId, isActive: { $ne: false } }).select(PRODUCT_FIELDS).lean();
  const byKey = new Map();
  const bySku = new Map();
  for (const p of products) {
    const k = D.nameKey(p.name);
    byKey.set(k, byKey.has(k) ? null : p); // two products with one name: not exact
    if (p.sku) bySku.set(String(p.sku).trim().toUpperCase(), p);
  }
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const maps = supplierId ? await SupplierItemMap.find({ tenantId, supplierId }).lean() : [];
  const mapByKey = new Map(maps.map((m) => [m.nameKey, m]));

  return lines.map((line) => {
    if (["MATCHED", "NEW", "SKIP"].includes(line.status) && line.via === "OWNER") return line;
    const keys = [D.nameKey(line.name), D.nameKey(line.nameLatin)].filter(Boolean);
    const out = { ...line, status: "UNMATCHED", via: null, productId: null, candidates: [] };
    const mapped = keys.map((k) => mapByKey.get(k)).find((m) => m && byId.has(String(m.productId)));
    if (mapped) {
      return { ...out, status: "MATCHED", via: "MAP", productId: mapped.productId, unit: line.unit || mapped.unit || null };
    }
    const code = String(line.barcode || "").trim().toUpperCase();
    if (code && bySku.has(code)) return { ...out, status: "MATCHED", via: "BARCODE", productId: bySku.get(code)._id };
    const exact = keys.map((k) => byKey.get(k)).find(Boolean);
    if (exact) return { ...out, status: "MATCHED", via: "NAME", productId: exact._id };
    const scored = products
      .map((p) => ({ p, score: Math.max(...keys.map((k) => similarity(k, D.nameKey(p.name)))) }))
      .filter((x) => x.score >= 0.5)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    if (scored.length) return { ...out, status: "SUGGESTED", candidates: scored.map((x) => ({ productId: x.p._id, name: x.p.name })) };
    return out;
  });
}

// ---------- duplicates ----------

async function findDuplicates(tenantId, bill) {
  const found = [];
  const not = { _id: { $ne: bill._id } };
  if (bill.file?.sha256) {
    const same = await PurchaseBill.findOne({ tenantId, ...not, "file.sha256": bill.file.sha256, status: { $in: ["DRAFT", "CONFIRMED"] } }).select("purchaseNo status").lean();
    if (same) found.push({ billId: same._id, purchaseNo: same.purchaseNo || "a draft", reason: "FILE" });
  }
  const key = D.billNoKey(bill.billNo);
  if (key && bill.supplierId) {
    const same = await PurchaseBill.findOne({ tenantId, ...not, supplierId: bill.supplierId, billNoKey: key, status: "CONFIRMED" }).select("purchaseNo").lean();
    if (same) found.push({ billId: same._id, purchaseNo: same.purchaseNo, reason: "BILL_NO" });
  }
  if (bill.billDate && bill.totalPaise != null) {
    const same = await PurchaseBill.findOne({ tenantId, ...not, billDate: bill.billDate, totalPaise: bill.totalPaise, status: "CONFIRMED" }).select("purchaseNo").lean();
    if (same && !found.some((f) => String(f.billId) === String(same._id))) found.push({ billId: same._id, purchaseNo: same.purchaseNo, reason: "DATE_TOTAL" });
  }
  return found;
}

// ---------- views ----------

async function productsFor(tenantId, lines) {
  const ids = [...new Set(lines.filter((l) => l.productId).map((l) => String(l.productId)))];
  const list = ids.length ? await Product.find({ userId: tenantId, _id: { $in: ids } }).select(PRODUCT_FIELDS).lean() : [];
  return new Map(list.map((p) => [String(p._id), p]));
}

/** A bill with its check: { bill, evaluation, products } */
async function view(tenantId, billOrId) {
  const bill = billOrId?._id ? billOrId : await PurchaseBill.findOne({ tenantId, _id: billOrId }).lean();
  if (!bill) throw new AppError(404, "Purchase bill nahi mila");
  const plain = bill.toObject ? bill.toObject() : bill;
  if (plain.status !== "DRAFT") return { bill: plain, evaluation: null, products: Object.fromEntries(await productsFor(tenantId, plain.lines)) };
  const products = await productsFor(tenantId, plain.lines);
  const evaluation = D.evaluate(plain, { products, tenantGstin: await shopGstin(tenantId) });
  return { bill: plain, evaluation, products: Object.fromEntries(products) };
}

// ---------- drafts ----------

/**
 * A new draft from a photo or PDF. A file already uploaded (and not
 * discarded) is refused, pointing at the bill it belongs to. If the AI
 * can't read it, the draft is still saved, empty, for typing in by hand.
 */
async function createFromFile(req, { buffer, originalName, source = "DASHBOARD" }) {
  const tenantId = req.emi.tenantId;
  const mimeType = files.check(buffer);
  const hash = files.sha256(buffer);
  const existing = await PurchaseBill.findOne({ tenantId, "file.sha256": hash, status: { $in: ["DRAFT", "CONFIRMED"] } }).select("purchaseNo status").lean();
  if (existing) {
    const error = new AppError(409, existing.status === "CONFIRMED" ? `Ye bill pehle hi ${existing.purchaseNo} me entry ho chuka hai` : "Ye bill pehle se draft me hai", undefined, "DUPLICATE_FILE");
    error.billId = existing._id;
    error.purchaseNo = existing.purchaseNo;
    error.billStatus = existing.status;
    throw error;
  }
  const file = await files.save(tenantId, buffer, originalName);

  let fields = { lines: [] };
  let extraction;
  try {
    const result = await extract(buffer, mimeType);
    fields = fromExtraction(result.data);
    extraction = {
      provider: result.provider,
      model: result.model,
      ms: result.ms,
      raw: result.raw,
      readable: result.data.readable,
      isPurchaseBill: result.data.isPurchaseBill,
      notes: result.data.notes || undefined,
      unclear: fields.unclear,
    };
  } catch (error) {
    if (!error.code && !(error.status >= 400)) console.error("Purchase bill extraction failed:", error.message);
    extraction = { error: `${error.code ? `${error.code}: ` : ""}${error.message}`.slice(0, 300) };
  }
  delete fields.unclear;

  const supplier = await matchSupplier(tenantId, fields.supplier);
  const lines = await matchLines(tenantId, supplier?._id, fields.lines || []);
  const bill = new PurchaseBill({
    tenantId,
    source,
    file,
    extraction,
    ...fields,
    supplier: supplier ? { name: supplier.name, phone: supplier.phone, gstin: supplier.gstin, address: supplier.address } : fields.supplier,
    supplierId: supplier?._id || null,
    billNoKey: D.billNoKey(fields.billNo),
    lines,
    createdBy: req.user._id,
  });
  bill.duplicateOf = await findDuplicates(tenantId, bill);
  await bill.save();
  return view(tenantId, bill.toObject());
}

async function createManual(req, body = {}) {
  const tenantId = req.emi.tenantId;
  const bill = await PurchaseBill.create({ tenantId, source: "MANUAL", lines: [], billDate: today(), createdBy: req.user._id });
  if (Object.keys(body).length) return updateDraft(req, bill._id, body);
  return view(tenantId, bill.toObject());
}

async function loadDraft(tenantId, id) {
  if (!isOid(id)) throw new AppError(400, "Purchase bill ID galat hai");
  const bill = await PurchaseBill.findOne({ tenantId, _id: id });
  if (!bill) throw new AppError(404, "Purchase bill nahi mila");
  if (bill.status !== "DRAFT") throw new AppError(409, `Ye bill ${bill.status === "CONFIRMED" ? "confirm ho chuka hai" : bill.status === "REVERSED" ? "reverse ho chuka hai" : "hata diya gaya hai"}; badla nahi ja sakta`);
  return bill;
}

const LINE_FIELDS = ["name", "qty", "unit", "ratePaise", "discountPaise", "taxPct", "taxPaise", "amountPaise", "hsn"];

/**
 * Change a draft. patch (already validated by routes/schemas or the tool):
 *   bill fields (supplierId | supplier, billNo, billDate, totalPaise, paidPaise,
 *   paymentMethod, chargesPaise, billDiscountPaise, roundOffPaise,
 *   extraTaxPaise, amountsIncludeTax, gstClaimable, allowDuplicate),
 *   lines: [{ no, ...LINE_FIELDS, productId? | newProduct? | skip? | unmatch? }],
 *   addLines: [{ ...LINE_FIELDS }], removeLines: [no]
 * version: the __v the editor saw; a stale one is refused.
 */
async function updateDraft(req, id, patch, { version } = {}) {
  const tenantId = req.emi.tenantId;
  const bill = await loadDraft(tenantId, id);
  if (version !== undefined && version !== bill.__v) throw new AppError(409, "Bill kisi aur ne badal diya; page refresh karke dobara try karo", undefined, "STALE");

  for (const field of ["billNo", "totalPaise", "paidPaise", "paymentMethod", "chargesPaise", "billDiscountPaise", "roundOffPaise", "extraTaxPaise", "amountsIncludeTax", "gstClaimable", "allowDuplicate"]) {
    if (patch[field] !== undefined) bill[field] = patch[field];
  }
  if (patch.billDate !== undefined) {
    const date = validDate(patch.billDate);
    if (!date) throw new AppError(422, "Bill date galat hai (YYYY-MM-DD, aaj ya pehle ki)");
    bill.billDate = date;
  }
  if (patch.billNo !== undefined) bill.billNoKey = D.billNoKey(patch.billNo);
  if (patch.chargesPaise !== undefined) bill.charges = [];

  let supplierChanged = false;
  if (patch.supplierId !== undefined) {
    if (patch.supplierId === null) bill.supplierId = null;
    else {
      const supplier = await Supplier.findOne({ tenantId, _id: patch.supplierId });
      if (!supplier) throw new AppError(404, "Supplier nahi mila");
      bill.supplierId = supplier._id;
      bill.supplier = { name: supplier.name, phone: supplier.phone, gstin: supplier.gstin, address: supplier.address };
    }
    supplierChanged = true;
  }
  if (patch.supplier) {
    const s = patch.supplier;
    const gstin = s.gstin ? String(s.gstin).toUpperCase().replace(/\s/g, "") : s.gstin;
    if (gstin && !D.gstinOk(gstin)) throw new AppError(422, "GSTIN galat hai");
    bill.supplier = { ...(bill.supplier?.toObject?.() || bill.supplier || {}), ...s, ...(gstin !== undefined && { gstin: gstin || undefined }) };
    if (patch.supplierId === undefined) {
      // A typed supplier: use the saved one if it is the same, else a new one on confirm
      const known = await matchSupplier(tenantId, bill.supplier);
      bill.supplierId = known?._id || null;
    }
    supplierChanged = true;
  }

  const lines = bill.lines.map((l) => l.toObject());
  if (patch.removeLines?.length) {
    const drop = new Set(patch.removeLines);
    lines.splice(0, lines.length, ...lines.filter((l) => !drop.has(l.no)));
  }
  for (const add of patch.addLines || []) {
    const no = Math.max(0, ...lines.map((l) => l.no)) + 1;
    lines.push({ no, status: "UNMATCHED", ...pick(add, LINE_FIELDS), unit: D.normalizeUnit(add.unit) });
  }
  const productIds = (patch.lines || []).filter((l) => l.productId).map((l) => l.productId);
  const chosen = productIds.length ? await Product.find({ userId: tenantId, _id: { $in: productIds } }).select("name baseUnit").lean() : [];
  for (const change of patch.lines || []) {
    const line = lines.find((l) => l.no === change.no);
    if (!line) throw new AppError(404, `Item ${change.no} is bill me nahi hai`);
    Object.assign(line, pick(change, LINE_FIELDS));
    if (change.unit !== undefined) line.unit = D.normalizeUnit(change.unit);
    if (change.productId) {
      if (!chosen.some((p) => String(p._id) === String(change.productId))) throw new AppError(404, "Product nahi mila");
      Object.assign(line, { status: "MATCHED", via: "OWNER", productId: change.productId, candidates: [], newProduct: undefined });
    } else if (change.newProduct) {
      const baseUnit = change.newProduct.baseUnit || line.unit || "pc";
      if (!BASE_UNITS.includes(baseUnit)) throw new AppError(422, `Unit ${baseUnit} nahi chalegi (${BASE_UNITS.join(", ")})`);
      Object.assign(line, { status: "NEW", via: "OWNER", productId: null, candidates: [], newProduct: { name: change.newProduct.name || line.name, pricePaise: change.newProduct.pricePaise ?? null, baseUnit, gstRatePct: change.newProduct.gstRatePct } });
    } else if (change.skip) {
      Object.assign(line, { status: "SKIP", via: "OWNER", productId: null, newProduct: undefined });
    } else if (change.unmatch) {
      Object.assign(line, { status: "UNMATCHED", via: null, productId: null, newProduct: undefined });
    }
  }
  if (supplierChanged || patch.addLines?.length) {
    // The supplier's remembered names apply to lines the owner hasn't decided
    bill.lines = await matchLines(tenantId, bill.supplierId, lines);
  } else bill.lines = lines;

  bill.duplicateOf = await findDuplicates(tenantId, bill);
  await bill.save();
  return view(tenantId, bill.toObject());
}

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));

async function discard(req, id) {
  const tenantId = req.emi.tenantId;
  const bill = await loadDraft(tenantId, id);
  bill.status = "DISCARDED";
  await bill.save();
  await audit(req, "purchase.discard", { entity: "PurchaseBill", entityId: bill._id });
  return { _id: bill._id, status: bill.status };
}

// ---------- confirm ----------

/**
 * Confirm a draft: stock in, cost, supplier payable and journals together.
 * opts: { version (the __v that was previewed), paidPaise?, paymentMethod?, allowDuplicate? }
 * Returns { bill, summary }.
 */
async function confirm(req, id, opts = {}) {
  const tenantId = req.emi.tenantId;
  const draft = await loadDraft(tenantId, id);
  if (opts.version !== undefined && opts.version !== draft.__v) {
    throw new AppError(409, "Preview ke baad bill badal gaya; naya preview dekh kar confirm karo", undefined, "STALE");
  }
  const changes = {};
  if (opts.paidPaise !== undefined) changes.paidPaise = opts.paidPaise;
  if (opts.paymentMethod !== undefined) changes.paymentMethod = opts.paymentMethod;
  if (opts.allowDuplicate !== undefined) changes.allowDuplicate = opts.allowDuplicate;
  if (Object.keys(changes).length) {
    Object.assign(draft, changes);
    await draft.save();
  }
  draft.duplicateOf = await findDuplicates(tenantId, draft);
  const { evaluation } = await view(tenantId, draft.toObject());
  if (!evaluation.ok) {
    throw new AppError(422, evaluation.problems[0].message, evaluation.problems.map((p) => p.message), "NOT_READY");
  }
  if (evaluation.totals.paid > 0 && !draft.paymentMethod) draft.paymentMethod = "CASH";
  const newProducts = evaluation.lines.filter((l) => l.status === "NEW").length;
  for (let i = 0; i < newProducts; i += 1) await assertWithinLimit(tenantId, "products");

  let created = [];
  try {
    const result = await withTxn((session) => saveConfirm(req, draft, evaluation, session));
    created = result.createdProducts;
    return result.out;
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.billNoKey) {
      throw new AppError(409, "Is supplier ka ye bill number pehle hi entry ho chuka hai", undefined, "DUPLICATE");
    }
    throw error;
  } finally {
    if (created.length) await sharedCache.deletePrefix(`whatsapp-catalog:${tenantId}:`).catch(() => {});
  }
}

async function saveConfirm(req, draft, evaluation, session) {
  const tenantId = req.emi.tenantId;
  const userId = req.user._id;
  const undo = [];
  const t = evaluation.totals;
  const createdProducts = [];

  try {
    // Supplier: the one matched, else a new one from the bill
    let supplier = draft.supplierId ? await Supplier.findOne({ tenantId, _id: draft.supplierId }).session(session) : null;
    if (!supplier) {
      const s = draft.supplier || {};
      [supplier] = await Supplier.create([{ tenantId, name: s.name, nameKey: D.nameKey(s.name), phone: s.phone, gstin: s.gstin, address: s.address, createdBy: userId }], { session });
      const supplierId = supplier._id;
      undo.push(() => Supplier.deleteOne({ tenantId, _id: supplierId }));
    }

    const purchaseNo = `PB-${pad(await nextSeq(tenantId, "PURCHASE", session))}`;
    const now = new Date();

    // Claim the draft first: a second confirm (double tap, two screens) stops here
    const claimed = await PurchaseBill.findOneAndUpdate(
      { tenantId, _id: draft._id, status: "DRAFT", __v: draft.__v },
      {
        $set: {
          status: "CONFIRMED",
          purchaseNo,
          supplierId: supplier._id,
          supplier: { name: supplier.name, phone: supplier.phone, gstin: supplier.gstin, address: supplier.address },
          confirmedAt: now,
          confirmedBy: userId,
          gstClaimable: evaluation.gstClaimable,
          computedTotalPaise: t.computed,
          roundOffPaise: t.roundOff,
          taxPaise: t.tax,
          inventoryPaise: t.inventory,
          expensePaise: t.expense,
          inputGstPaise: t.inputGst,
          paidPaise: t.paid,
          paymentMethod: t.paid > 0 ? draft.paymentMethod || "CASH" : null,
          totalPaise: t.payable,
        },
        $inc: { __v: 1 },
      },
      { new: true, session }
    );
    if (!claimed) throw new AppError(409, "Ye bill abhi kisi aur ne confirm ya badal diya", undefined, "STALE");
    undo.push(() => PurchaseBill.updateOne({ tenantId, _id: draft._id }, { $set: { status: "DRAFT", purchaseNo: null, confirmedAt: null }, $inc: { __v: 1 } }));

    // New products the owner asked for: created empty, the purchase adds the stock
    const lines = [];
    for (const l of evaluation.lines) {
      const line = { ...l };
      delete line.problems;
      delete line.warnings;
      if (line.status === "NEW") {
        const [product] = await Product.create(
          [
            {
              userId: tenantId,
              name: line.newProduct.name,
              price: line.newProduct.pricePaise / 100,
              baseUnit: line.newProduct.baseUnit || "pc",
              gstRatePct: line.newProduct.gstRatePct ?? (line.taxPct != null && [0, 5, 12, 18, 28].includes(line.taxPct) ? line.taxPct : undefined),
              hsn: line.hsn,
              stock: 0,
              isActive: true,
            },
          ],
          { session }
        );
        createdProducts.push(product._id);
        undo.push(() => Product.deleteOne({ _id: product._id, userId: tenantId }));
        line.productId = product._id;
      }
      lines.push(line);
    }

    // Stock in and cost, one line at a time (two lines of one product add up)
    const hints = [];
    for (const line of lines) {
      if (line.status === "SKIP" || !(line.baseQty > 0)) continue;
      const product = await Product.findOne({ _id: line.productId, userId: tenantId }).select("name price avgCostPaise lastCostPaise costPrice").session(session).lean();
      const moved = await stock.move(
        tenantId,
        {
          productId: line.productId,
          baseQty: line.baseQty,
          type: "PURCHASE",
          sourceType: "PurchaseBill",
          sourceId: draft._id,
          qty: line.qty,
          unit: line.productUnit,
          unitCostPaise: line.unitCostPaise,
          note: `${purchaseNo} · ${supplier.name}`,
          createdBy: userId,
          guard: "none",
        },
        session
      );
      undo.push(() => stock.undo(tenantId, moved));

      const avgBefore = product.avgCostPaise ?? product.lastCostPaise ?? null;
      const avg = D.weightedAverage({ stockBefore: moved.before, avgBefore, addQty: line.baseQty, addCost: line.costPaise });
      Object.assign(line, {
        prevAvgCostPaise: product.avgCostPaise ?? null,
        prevLastCostPaise: product.lastCostPaise ?? null,
        newAvgCostPaise: avg,
        sellingPricePaise: Math.round((product.price || 0) * 100),
      });
      const before = { avgCostPaise: product.avgCostPaise ?? null, lastCostPaise: product.lastCostPaise ?? null, costPrice: product.costPrice };
      await Product.updateOne({ _id: line.productId, userId: tenantId }, { $set: { avgCostPaise: avg, lastCostPaise: line.unitCostPaise, costPrice: avg / 100 } }, { session });
      undo.push(() => Product.updateOne({ _id: line.productId, userId: tenantId }, { $set: before }));

      // Cost went up: suggest (never set) a new selling price
      const old = product.lastCostPaise ?? product.avgCostPaise;
      if (old != null && line.unitCostPaise > old && line.status !== "NEW") {
        hints.push({ productId: line.productId, name: product.name, oldCostPaise: old, newCostPaise: line.unitCostPaise, sellingPricePaise: Math.round((product.price || 0) * 100) });
      }
    }

    // What the shop owes this supplier
    await Supplier.updateOne(
      { tenantId, _id: supplier._id },
      { $inc: { payablePaise: t.payable - t.paid, totalPurchasedPaise: t.payable, billCount: 1 }, $set: { lastPurchaseAt: now } },
      { session }
    );
    undo.push(() => Supplier.updateOne({ tenantId, _id: supplier._id }, { $inc: { payablePaise: -(t.payable - t.paid), totalPurchasedPaise: -t.payable, billCount: -1 } }));

    // Remember the supplier's names for our products
    for (const line of lines) {
      if (!line.productId || line.status === "SKIP") continue;
      const key = D.nameKey(line.name);
      if (!key) continue;
      await SupplierItemMap.updateOne(
        { tenantId, supplierId: supplier._id, nameKey: key },
        { $set: { name: line.name, productId: line.productId, unit: line.productUnit }, $inc: { timesUsed: 1 } },
        { upsert: true, session }
      );
    }

    // Books: Dr stock (+ expenses, input GST) / Cr supplier payable; then any payment
    const journals = [
      journal("PURCHASE_POSTED", [dr(ACC.INVENTORY, t.inventory), dr(ACC.EXPENSES, t.expense), dr(ACC.INPUT_GST, t.inputGst), cr(ACC.SUPPLIER_PAYABLE, t.payable)]),
    ];
    if (t.paid > 0) journals.push(journal("PURCHASE_PAID", [dr(ACC.SUPPLIER_PAYABLE, t.paid), cr(PAYMENT_ACCOUNT[draft.paymentMethod || "CASH"], t.paid)]));
    await saveJournals(journals, { tenantId, refType: "PurchaseBill", refId: draft._id, date: draft.billDate || today(), createdBy: userId }, session);
    // (journals can't be deleted; without a transaction a failure after this
    // point leaves them, and reverse() of a failed confirm is not possible —
    // nothing below can fail for a business reason)

    await PurchaseBill.updateOne({ tenantId, _id: draft._id }, { $set: { lines, priceHints: hints } }, { session });
    await audit(req, "purchase.confirm", { entity: "PurchaseBill", entityId: draft._id, after: { purchaseNo, supplier: supplier.name, total: t.payable, paid: t.paid, lines: lines.length } }, session);

    const bill = await PurchaseBill.findOne({ tenantId, _id: draft._id }).session(session).lean();
    return { out: { bill, summary: { purchaseNo, supplier: supplier.name, supplierId: supplier._id, total: t.payable, paid: t.paid, due: t.payable - t.paid, supplierPayable: (supplier.payablePaise || 0) + t.payable - t.paid, items: lines.filter((l) => l.status !== "SKIP").length, priceHints: hints } }, createdProducts };
  } catch (error) {
    if (!session) {
      for (const step of undo.reverse()) {
        try {
          await step();
        } catch (undoError) {
          console.error("Purchase confirm: undo step failed:", undoError.message);
        }
      }
    }
    throw error;
  }
}

// ---------- reverse ----------

/**
 * Undo a confirmed purchase: its stock goes back out (refused if some of it
 * has been sold since: that needs a purchase return), cost is taken back
 * out of the average, the supplier payable and the journals are reversed.
 */
async function reverse(req, id, { reason } = {}) {
  const tenantId = req.emi.tenantId;
  if (!isOid(id)) throw new AppError(400, "Purchase bill ID galat hai");
  const bill = await PurchaseBill.findOne({ tenantId, _id: id }).lean();
  if (!bill) throw new AppError(404, "Purchase bill nahi mila");
  if (bill.status !== "CONFIRMED") throw new AppError(409, "Sirf confirm hua bill reverse ho sakta hai");
  if (!String(reason || "").trim()) throw new AppError(422, "Reverse karne ki wajah likho");
  return withTxn((session) => saveReverse(req, bill, String(reason).trim().slice(0, 300), session));
}

async function saveReverse(req, bill, reason, session) {
  const tenantId = req.emi.tenantId;
  const userId = req.user._id;
  const undo = [];
  try {
    const claimed = await PurchaseBill.findOneAndUpdate(
      { tenantId, _id: bill._id, status: "CONFIRMED" },
      { $set: { status: "REVERSED", reversedAt: new Date(), reversedBy: userId, reverseReason: reason }, $inc: { __v: 1 } },
      { new: true, session }
    );
    if (!claimed) throw new AppError(409, "Ye bill abhi kisi aur ne badal diya");
    undo.push(() => PurchaseBill.updateOne({ tenantId, _id: bill._id }, { $set: { status: "CONFIRMED", reversedAt: null, reverseReason: null } }));

    // Newest first, so two lines of one product unwind in order
    for (const line of [...bill.lines].reverse()) {
      if (line.status === "SKIP" || !(line.baseQty > 0) || !line.productId) continue;
      const product = await Product.findOne({ _id: line.productId, userId: tenantId }).select("name avgCostPaise lastCostPaise costPrice").session(session).lean();
      let moved;
      try {
        moved = await stock.move(
          tenantId,
          { productId: line.productId, baseQty: -line.baseQty, type: "PURCHASE_CANCEL", sourceType: "PurchaseBill", sourceId: bill._id, qty: line.qty, unit: line.productUnit, unitCostPaise: line.unitCostPaise, note: `${bill.purchaseNo} reversed`, createdBy: userId, guard: "available" },
          session
        );
      } catch (error) {
        if (error instanceof stock.StockError && error.status === 409) {
          throw new AppError(409, `${product?.name || "Item"}: is bill ka kuch maal bik chuka hai, isliye poora bill reverse nahi ho sakta. ${error.message}`);
        }
        throw error;
      }
      undo.push(() => stock.undo(tenantId, moved));
      const before = { avgCostPaise: product.avgCostPaise ?? null, lastCostPaise: product.lastCostPaise ?? null, costPrice: product.costPrice };
      // Nothing bought since: put back exactly what it was; else take this
      // purchase out of the average
      const untouched = product.avgCostPaise === line.newAvgCostPaise;
      const avg = untouched ? line.prevAvgCostPaise ?? null : D.removeFromAverage({ stockNow: moved.before, avgNow: product.avgCostPaise, removeQty: line.baseQty, removeCost: line.costPaise });
      const set = { avgCostPaise: avg, costPrice: avg == null ? product.costPrice : avg / 100 };
      if (product.lastCostPaise === line.unitCostPaise) set.lastCostPaise = line.prevLastCostPaise ?? null;
      await Product.updateOne({ _id: line.productId, userId: tenantId }, { $set: set }, { session });
      undo.push(() => Product.updateOne({ _id: line.productId, userId: tenantId }, { $set: before }));
    }

    const owed = (bill.totalPaise || 0) - (bill.paidPaise || 0);
    await Supplier.updateOne({ tenantId, _id: bill.supplierId }, { $inc: { payablePaise: -owed, totalPurchasedPaise: -(bill.totalPaise || 0), billCount: -1 } }, { session });
    undo.push(() => Supplier.updateOne({ tenantId, _id: bill.supplierId }, { $inc: { payablePaise: owed, totalPurchasedPaise: bill.totalPaise || 0, billCount: 1 } }));

    const posted = await JournalEntry.find({ tenantId, refType: "PurchaseBill", refId: bill._id }).session(session).lean();
    const reversals = posted.filter((j) => !j.event.endsWith("_REVERSED")).map((j) => reverseJournal(j));
    await saveJournals(reversals, { tenantId, refType: "PurchaseBill", refId: bill._id, date: today(), createdBy: userId }, session);
    await audit(req, "purchase.reverse", { entity: "PurchaseBill", entityId: bill._id, reason, before: { status: "CONFIRMED", total: bill.totalPaise } }, session);
    return { bill: await PurchaseBill.findOne({ tenantId, _id: bill._id }).session(session).lean() };
  } catch (error) {
    if (!session) {
      for (const step of undo.reverse()) {
        try {
          await step();
        } catch (undoError) {
          console.error("Purchase reverse: undo step failed:", undoError.message);
        }
      }
    }
    throw error;
  }
}

// ---------- lists ----------

const LIST_FIELDS = "purchaseNo status source supplierId supplier billNo billDate totalPaise paidPaise createdAt confirmedAt lines.no lines.status duplicateOf extraction.error";

async function list(tenantId, { supplierId, from, to, status, q, limit } = {}) {
  const filter = { tenantId };
  if (supplierId && isOid(supplierId)) filter.supplierId = supplierId;
  if (status) filter.status = status;
  else filter.status = { $ne: "DISCARDED" };
  if (from || to) filter.billDate = { ...(from && { $gte: from }), ...(to && { $lte: to }) };
  if (q) {
    const rx = new RegExp(String(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ purchaseNo: rx }, { billNo: rx }, { "supplier.name": rx }];
  }
  const rows = await PurchaseBill.find(filter).select(LIST_FIELDS).sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 100, 500)).lean();
  return rows.map(({ lines, ...r }) => ({ ...r, itemCount: lines.length, unmatched: lines.filter((l) => l.status === "UNMATCHED" || l.status === "SUGGESTED").length }));
}

async function listSuppliers(tenantId, { q } = {}) {
  const filter = { tenantId, active: { $ne: false } };
  if (q) filter.nameKey = new RegExp(D.nameKey(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return Supplier.find(filter).sort({ payablePaise: -1, name: 1 }).limit(500).lean();
}

async function getSupplier(tenantId, id) {
  if (!isOid(id)) throw new AppError(400, "Supplier ID galat hai");
  const supplier = await Supplier.findOne({ tenantId, _id: id }).lean();
  if (!supplier) throw new AppError(404, "Supplier nahi mila");
  const bills = await list(tenantId, { supplierId: id, limit: 200 });
  const items = await SupplierItemMap.find({ tenantId, supplierId: id }).sort({ timesUsed: -1 }).limit(200).lean();
  const names = new Map((await Product.find({ userId: tenantId, _id: { $in: items.map((i) => i.productId) } }).select("name").lean()).map((p) => [String(p._id), p.name]));
  const payments = await require("./supplierPayment.service").listPayments(tenantId, id);
  return { supplier, bills, payments, items: items.map((i) => ({ ...i, productName: names.get(String(i.productId)) })) };
}

async function saveSupplier(req, id, body) {
  const tenantId = req.emi.tenantId;
  const fields = pick(body, ["name", "phone", "gstin", "address", "notes"]);
  if (fields.gstin) {
    fields.gstin = String(fields.gstin).toUpperCase().replace(/\s/g, "");
    if (!D.gstinOk(fields.gstin)) throw new AppError(422, "GSTIN galat hai");
  }
  if (fields.name !== undefined) fields.nameKey = D.nameKey(fields.name);
  if (!id) {
    if (!fields.name) throw new AppError(422, "Supplier ka naam chahiye");
    const supplier = await Supplier.create({ tenantId, ...fields, createdBy: req.user._id });
    await audit(req, "supplier.create", { entity: "Supplier", entityId: supplier._id, after: fields });
    return supplier.toObject();
  }
  if (!isOid(id)) throw new AppError(400, "Supplier ID galat hai");
  const before = await Supplier.findOneAndUpdate({ tenantId, _id: id }, { $set: fields }, { new: false }).lean();
  if (!before) throw new AppError(404, "Supplier nahi mila");
  await audit(req, "supplier.update", { entity: "Supplier", entityId: id, before: pick(before, Object.keys(fields)), after: fields });
  return Supplier.findOne({ tenantId, _id: id }).lean();
}

async function fileOf(tenantId, id) {
  if (!isOid(id)) throw new AppError(400, "Purchase bill ID galat hai");
  const bill = await PurchaseBill.findOne({ tenantId, _id: id }).select("file purchaseNo").lean();
  if (!bill?.file?.key) throw new AppError(404, "Is bill ki photo nahi hai");
  return { buffer: await files.read(bill.file.key), mimeType: bill.file.mimeType, name: `${bill.purchaseNo || "purchase-bill"}${bill.file.key.slice(bill.file.key.lastIndexOf("."))}` };
}

// Products for matching a line, with units and cost
async function searchProducts(tenantId, q) {
  const filter = { userId: tenantId, isActive: { $ne: false } };
  if (q) filter.name = new RegExp(String(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  return Product.find(filter).select(PRODUCT_FIELDS).sort({ name: 1 }).limit(30).lean();
}

module.exports = {
  ownerReq,
  createFromFile,
  createManual,
  updateDraft,
  discard,
  confirm,
  reverse,
  view,
  list,
  listSuppliers,
  getSupplier,
  saveSupplier,
  fileOf,
  searchProducts,
  fromExtraction,
  matchLines,
};
