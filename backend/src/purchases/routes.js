const express = require("express");
const multer = require("multer");
const { z } = require("zod");
const { need, can } = require("../emi/middleware/rbac");
const { ah, AppError } = require("../emi/utils/helpers");
const service = require("./purchase.service");
const payments = require("./supplierPayment.service");
const files = require("./files");

// Purchase bills and suppliers, inside /api/emi (shop context and roles)
const r = express.Router();
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

// Held in memory only long enough to check and store privately
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: files.MAX_BYTES(), files: 1 },
  fileFilter: (req, file, cb) => cb(null, files.ACCEPTED.includes(file.mimetype)),
});
const oneFile = (req, res, next) =>
  upload.single("file")(req, res, (error) => {
    if (error?.code === "LIMIT_FILE_SIZE") return next(new AppError(413, `File ${Math.round(files.MAX_BYTES() / 1024 / 1024)} MB se badi nahi ho sakti`));
    if (error) return next(new AppError(400, error.message));
    next();
  });

const validate = (schema) => (req, res, next) => {
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    const errors = parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`);
    return next(new AppError(400, errors[0], errors));
  }
  req.body = parsed.data;
  next();
};

const paise = z.number().int().min(0).max(1e12);
const signedPaise = z.number().int().min(-1e12).max(1e12);
const qty = z.number().min(0).max(1e6);
const oid = z.string().regex(/^[a-f0-9]{24}$/i, "ID galat hai");
const lineFields = {
  name: z.string().trim().max(200).optional(),
  qty: qty.nullable().optional(),
  unit: z.string().trim().max(20).nullable().optional(),
  ratePaise: paise.nullable().optional(),
  discountPaise: paise.nullable().optional(),
  taxPct: z.number().min(0).max(40).nullable().optional(),
  taxPaise: paise.nullable().optional(),
  amountPaise: paise.nullable().optional(),
  hsn: z.string().trim().max(10).optional(),
};
const DraftPatch = z
  .object({
    version: z.number().int().optional(),
    supplierId: oid.nullable().optional(),
    supplier: z.object({ name: z.string().trim().min(1).max(120).optional(), phone: z.string().trim().max(20).optional(), gstin: z.string().trim().max(15).optional(), address: z.string().trim().max(300).optional() }).optional(),
    billNo: z.string().trim().max(40).nullable().optional(),
    billDate: z.string().optional(),
    totalPaise: paise.nullable().optional(),
    paidPaise: paise.optional(),
    paymentMethod: z.enum(["CASH", "BANK", "UPI"]).nullable().optional(),
    chargesPaise: paise.optional(),
    billDiscountPaise: paise.optional(),
    roundOffPaise: signedPaise.optional(),
    extraTaxPaise: paise.optional(),
    amountsIncludeTax: z.boolean().optional(),
    gstClaimable: z.boolean().optional(),
    allowDuplicate: z.boolean().optional(),
    lines: z
      .array(
        z.object({
          no: z.number().int().min(1),
          ...lineFields,
          productId: oid.optional(),
          newProduct: z.object({ name: z.string().trim().min(1).max(200).optional(), pricePaise: paise.nullable().optional(), baseUnit: z.string().optional(), gstRatePct: z.union([z.literal(0), z.literal(5), z.literal(12), z.literal(18), z.literal(28)]).optional() }).optional(),
          skip: z.boolean().optional(),
          unmatch: z.boolean().optional(),
        })
      )
      .max(200)
      .optional(),
    addLines: z.array(z.object(lineFields)).max(200).optional(),
    removeLines: z.array(z.number().int().min(1)).max(200).optional(),
  })
  .strict();
const ConfirmIn = z
  .object({
    version: z.number().int().optional(),
    paidPaise: paise.optional(),
    paymentMethod: z.enum(["CASH", "BANK", "UPI"]).optional(),
    allowDuplicate: z.boolean().optional(),
  })
  .strict();
const SupplierIn = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().max(20).optional(),
    gstin: z.string().trim().max(15).optional(),
    address: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

// ---- purchase bills ----

r.get(
  "/purchases",
  need("purchase.read"),
  ah(async (req, res) => ok(res, await service.list(req.emi.tenantId, req.query)))
);

// A photo or PDF of a supplier bill → a draft read by AI
r.post(
  "/purchases/upload",
  need("purchase.create"),
  oneFile,
  ah(async (req, res) => {
    if (!req.file) throw new AppError(400, "Bill ki photo (JPG, PNG, WebP) ya PDF bhejo");
    try {
      ok(res, await service.createFromFile(req, { buffer: req.file.buffer, originalName: req.file.originalname, source: "DASHBOARD" }), 201);
    } catch (error) {
      if (error.code === "DUPLICATE_FILE") {
        return res.status(409).json({ success: false, message: error.message, errors: [error.message], code: error.code, data: { billId: error.billId, purchaseNo: error.purchaseNo, status: error.billStatus } });
      }
      throw error;
    }
  })
);

// Typed in, no photo
r.post(
  "/purchases",
  need("purchase.create"),
  validate(DraftPatch),
  ah(async (req, res) => {
    const { version, ...patch } = req.body;
    ok(res, await service.createManual(req, patch), 201);
  })
);

r.get(
  "/purchases/products",
  need("purchase.create"),
  ah(async (req, res) => ok(res, await service.searchProducts(req.emi.tenantId, String(req.query.q || "").trim())))
);

r.get(
  "/purchases/:id",
  need("purchase.read"),
  ah(async (req, res) => ok(res, await service.view(req.emi.tenantId, req.params.id)))
);

// The original photo / PDF: only through here, never a public URL
r.get(
  "/purchases/:id/file",
  need("purchase.read"),
  ah(async (req, res) => {
    const file = await service.fileOf(req.emi.tenantId, req.params.id);
    res.set({
      "Content-Type": file.mimeType,
      "Content-Disposition": `inline; filename="${file.name.replace(/[^\w.-]/g, "_")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    });
    res.send(file.buffer);
  })
);

r.patch(
  "/purchases/:id",
  need("purchase.create"),
  validate(DraftPatch),
  ah(async (req, res) => {
    const { version, ...patch } = req.body;
    // Letting a likely duplicate through is the owner's / Store Admin's call
    if (patch.allowDuplicate && !can(req, "purchase.reverse")) {
      throw new AppError(403, "Duplicate bill allow karne ke liye owner ya Store Admin chahiye");
    }
    ok(res, await service.updateDraft(req, req.params.id, patch, { version }));
  })
);

r.post(
  "/purchases/:id/confirm",
  need("purchase.create"),
  validate(ConfirmIn),
  ah(async (req, res) => {
    if (req.body.allowDuplicate && !can(req, "purchase.reverse")) throw new AppError(403, "Duplicate bill allow karne ke liye owner ya Store Admin chahiye");
    ok(res, await service.confirm(req, req.params.id, req.body));
  })
);

r.post(
  "/purchases/:id/discard",
  need("purchase.create"),
  ah(async (req, res) => ok(res, await service.discard(req, req.params.id)))
);

r.post(
  "/purchases/:id/reverse",
  need("purchase.reverse"),
  validate(z.object({ reason: z.string().trim().min(3).max(300) }).strict()),
  ah(async (req, res) => ok(res, await service.reverse(req, req.params.id, req.body)))
);

// ---- suppliers ----

r.get(
  "/suppliers",
  need("supplier.read"),
  ah(async (req, res) => ok(res, await service.listSuppliers(req.emi.tenantId, req.query)))
);

r.get(
  "/suppliers/:id",
  need("supplier.read"),
  ah(async (req, res) => ok(res, await service.getSupplier(req.emi.tenantId, req.params.id)))
);

r.post(
  "/suppliers",
  need("supplier.manage"),
  validate(SupplierIn),
  ah(async (req, res) => ok(res, await service.saveSupplier(req, null, req.body), 201))
);

r.patch(
  "/suppliers/:id",
  need("supplier.manage"),
  validate(SupplierIn),
  ah(async (req, res) => ok(res, await service.saveSupplier(req, req.params.id, req.body)))
);

// ---- paying suppliers ----

const SupplierPayIn = z
  .object({
    amount: paise.min(1),
    method: z.enum(["CASH", "UPI", "BANK"]).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    note: z.string().trim().max(300).optional(),
    expectedPayable: paise.optional(),
  })
  .strict();

r.post(
  "/suppliers/:id/payments",
  need("supplier.pay"),
  validate(SupplierPayIn),
  ah(async (req, res) => {
    const key = req.get("Idempotency-Key");
    if (!key) throw new AppError(400, "Idempotency-Key header chahiye");
    const { amount, method, date, note, expectedPayable } = req.body;
    const result = await payments.paySupplier(req, req.params.id, { amountPaise: amount, method, date, note, expectedPayablePaise: expectedPayable }, key);
    ok(res, result, result.duplicate ? 200 : 201);
  })
);

r.post(
  "/suppliers/:id/payments/:paymentId/reverse",
  need("supplier.pay"),
  validate(z.object({ reason: z.string().trim().min(3).max(300) }).strict()),
  ah(async (req, res) => ok(res, await payments.reversePayment(req, req.params.id, req.params.paymentId, req.body)))
);

module.exports = r;
module.exports.schemas = { DraftPatch, ConfirmIn };
