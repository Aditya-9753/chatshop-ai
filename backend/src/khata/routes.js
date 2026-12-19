const express = require("express");
const mongoose = require("mongoose");
const { protect, checkSubscription } = require("../middleware/auth.middleware");
const ResponseHandler = require("../utils/response.handler");
const User = require("../models/User.model");
const khata = require("./khata.service");
const reminders = require("./reminder.service");

// Udhaar khata for the dashboard (owner login). WhatsApp's record_payment /
// send_payment_reminder call the same service functions.
//
//   GET  /api/khata/customers                 who owes how much
//   GET  /api/khata/customers/:id             statement, open bills, payments, reminders
//   POST /api/khata/customers/:id/payments    { amount (paise), method, note? } + Idempotency-Key
//   GET  /api/khata/customers/:id/reminder    preview of today's reminder (nothing sent)
//   POST /api/khata/customers/:id/reminder    { expectedDuePaise } send it (owner's click = approval)
//   GET  /api/khata/pay/:token                public pay page the reminder links to

const router = express.Router();

const handle = (fn) => async (req, res) => {
  try {
    if (req.params.id && !mongoose.isValidObjectId(req.params.id)) return ResponseHandler.badRequest(res, "Invalid customer id");
    return ResponseHandler.success(res, await fn(req));
  } catch (error) {
    const status = error.status || error.statusCode;
    if (status === 404) return ResponseHandler.notFound(res, error.message);
    if (status === 409) return res.status(409).json({ success: false, message: error.message });
    if (status >= 500) {
      console.error("Khata request failed:", error.message);
      return res.status(500).json({ success: false, message: error.message });
    }
    return ResponseHandler.badRequest(res, error.message);
  }
};

// ---------- public pay page ----------

const escape = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function payPage({ title, body }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escape(title)}</title>
<style>body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f5f6f8;margin:0;padding:24px;color:#111827}.card{max-width:380px;margin:40px auto;background:#fff;border-radius:16px;padding:28px;box-shadow:0 2px 12px rgba(0,0,0,.08);text-align:center}h1{font-size:18px;margin:0 0 6px}.amt{font-size:34px;font-weight:700;margin:18px 0}.btn{display:block;background:#15803d;color:#fff;text-decoration:none;padding:14px;border-radius:10px;font-weight:600;font-size:16px}.muted{color:#6b7280;font-size:13px;margin-top:16px;line-height:1.5}.vpa{font-family:monospace;font-size:15px;background:#f3f4f6;padding:6px 10px;border-radius:6px;display:inline-block;margin-top:6px}</style></head><body><div class="card">${body}</div></body></html>`;
}

router.get("/pay/:token", async (req, res) => {
  res.set({
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
  });
  const data = reminders.readPayToken(req.params.token);
  if (!data) return res.status(404).type("html").send(payPage({ title: "Link expired", body: "<h1>This payment link has expired</h1><p class=\"muted\">Please ask the shop for a new one.</p>" }));
  const user = await User.findById(data.u).select("name businessInfo").lean().catch(() => null);
  const shop = reminders.shopOf(user);
  if (!user || !reminders.validVpa(shop.upiId)) {
    return res.status(404).type("html").send(payPage({ title: "Payment", body: `<h1>${escape(shop.name)}</h1><p class="muted">UPI payment isn't available for this shop right now. Please contact the shop.</p>` }));
  }
  const uri = reminders.upiUri({ vpa: shop.upiId, payee: shop.name, amountPaise: data.a, note: `Udhaar ${shop.name}` });
  const amount = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(data.a / 100);
  res.type("html").send(
    payPage({
      title: `Pay ${shop.name}`,
      body: `<h1>${escape(shop.name)}</h1><div class="muted">Udhaar payment</div><div class="amt">₹${escape(amount)}</div><a class="btn" href="${escape(uri)}">Pay with UPI app</a><p class="muted">Button not working? Pay to this UPI ID from any UPI app:<br><span class="vpa">${escape(shop.upiId)}</span></p><p class="muted">The shop will update your khata once the money arrives.</p>`,
    })
  );
});

// ---------- owner ----------

router.use(protect, checkSubscription);

router.get("/customers", handle((req) => khata.balances(req.user._id, { limit: Math.min(Number(req.query.limit) || 100, 200) })));

router.get(
  "/customers/:id",
  handle(async (req) => {
    const statement = await khata.ledger(req.user._id, req.params.id); // also checks the customer is this shop's
    const [dues, payments, sentReminders] = await Promise.all([
      khata.openDues(req.user._id, req.params.id),
      khata.payments(req.user._id, req.params.id),
      reminders.history(req.user._id, req.params.id),
    ]);
    return { ...statement, dues, totalPaise: dues.reduce((s, d) => s + d.duePaise, 0), payments, reminders: sentReminders };
  })
);

router.post(
  "/customers/:id/payments",
  handle((req) => {
    const key = req.get("Idempotency-Key");
    if (!key || key.length > 100) throw new khata.KhataError("Idempotency-Key header required", 400);
    const { amount, method, note } = req.body || {};
    return khata.recordPayment(req.user._id, {
      customerId: req.params.id,
      amountPaise: Number(amount),
      method: method || "CASH",
      note: note ? String(note).slice(0, 200) : undefined,
      idempotencyKey: `dash:${key}`,
      source: "DASHBOARD",
      createdBy: req.user._id,
    });
  })
);

router.get(
  "/customers/:id/reminder",
  handle(async (req) => {
    const plan = await reminders.planReminder(req.user._id, req.params.id);
    return { ok: plan.ok, problem: plan.problem, customer: plan.customer, duePaise: plan.duePaise, mode: plan.mode, text: plan.text, manual: plan.manual, waLink: plan.waLink };
  })
);

router.post(
  "/customers/:id/reminder",
  handle((req) => {
    const expected = Number(req.body?.expectedDuePaise);
    if (!Number.isInteger(expected)) throw new reminders.ReminderError("expectedDuePaise is required (the amount you approved)", 400);
    return reminders.sendReminder(req.user._id, req.params.id, { expectedDuePaise: expected, source: "DASHBOARD", approvedBy: req.user._id });
  })
);

module.exports = router;
