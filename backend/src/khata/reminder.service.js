const crypto = require("crypto");
const User = require("../models/User.model");
const channel = require("../services/billDelivery.service");
const khata = require("./khata.service");
const { PaymentReminder } = require("./models");

// Udhaar reminders, sent to the customer from the shop's own WhatsApp number,
// only after the owner approved them (WhatsApp: Confirm on the backend's
// preview; dashboard: the owner's own click + confirm). Each carries a pay
// link: a signed page on Converzi that opens the customer's UPI app with the
// shop's UPI ID and the amount filled in (WhatsApp doesn't make upi:// links
// tappable, an https link it does).
//
// WhatsApp rules: inside the 24-hour window a normal text; outside it the
// approved template WHATSAPP_DUE_TEMPLATE (body: {{1}} customer name, {{2}}
// shop name, {{3}} amount, {{4}} pay link). At most one reminder per
// customer per day.

const LINK_DAYS = 30;
const MAX_BATCH = 25;

class ReminderError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

const VPA = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/;
const validVpa = (vpa) => VPA.test(String(vpa || "").trim());

const rupeesText = (paise) => `₹${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(paise / 100)}`;
const templateRupees = (paise) => `Rs. ${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100)}`;
const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const shortDate = (d) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

const template = () => ({ name: process.env.WHATSAPP_DUE_TEMPLATE || "", language: process.env.WHATSAPP_DUE_TEMPLATE_LANG || "en" });

// ---------- UPI ----------

/** Pure: the UPI deep link (NPCI "upi://pay") for an amount */
function upiUri({ vpa, payee, amountPaise, note }) {
  const params = new URLSearchParams({ pa: vpa, pn: String(payee || "Shop").slice(0, 50), cu: "INR" });
  if (amountPaise > 0) params.set("am", (amountPaise / 100).toFixed(2));
  if (note) params.set("tn", String(note).slice(0, 50));
  return `upi://pay?${params.toString()}`;
}

function linkKey() {
  if (process.env.KHATA_LINK_SECRET) return process.env.KHATA_LINK_SECRET;
  if (!process.env.JWT_SECRET) throw new ReminderError("Pay links need KHATA_LINK_SECRET (or JWT_SECRET) on the server.", 500);
  return crypto.createHmac("sha256", process.env.JWT_SECRET).update("converzi-khata-pay-link").digest("hex");
}
const b64 = (buf) => Buffer.from(buf).toString("base64url");
const sign = (body) => crypto.createHmac("sha256", linkKey()).update(body).digest("base64url");

/** A signed, expiring pay link for this customer and amount */
function payLink(userId, customerId, amountPaise, now = Date.now()) {
  const base = process.env.PUBLIC_BASE_URL;
  if (!base) throw new ReminderError("Pay links need PUBLIC_BASE_URL on the server.", 500);
  const body = b64(JSON.stringify({ u: String(userId), c: String(customerId), a: amountPaise, e: Math.floor(now / 1000) + LINK_DAYS * 86400 }));
  return `${base.replace(/\/$/, "")}/api/khata/pay/${body}.${sign(body)}`;
}

/** The link's contents if it is genuine and not expired, else null */
function readPayToken(token, now = Date.now()) {
  const [body, sig] = String(token || "").split(".");
  if (!body || !sig || body.length > 400) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString());
    if (!(data.e * 1000 > now) || !Number.isInteger(data.a)) return null;
    return data;
  } catch {
    return null;
  }
}

// ---------- reminders ----------

const shopOf = (user) => ({ name: user?.businessInfo?.businessName || user?.name || "Shop", upiId: (user?.businessInfo?.upiId || "").trim() });

function reminderText({ customer, shop, duePaise, bills, oldest, link }) {
  return [
    `Namaste ${customer.name} ji 🙏`,
    `${shop.name} mein aapka ${rupeesText(duePaise)} baaki hai${bills > 1 ? ` (${bills} bill, sabse purana ${shortDate(oldest)})` : oldest ? ` (bill ${shortDate(oldest)})` : ""}.`,
    `UPI se pay karein: ${link}`,
    `UPI ID: ${shop.upiId}`,
    "Payment kar diya ho to is message ko ignore karein. Dhanyavaad!",
  ].join("\n");
}

/**
 * What a reminder to this customer would be (nothing is sent). Returns
 * { ok, problem?, customer, duePaise, mode, to, text }
 */
async function planReminder(userId, customerId, { user, day = istDay() } = {}) {
  const customer = await khata.ownCustomer(userId, customerId);
  const owner = user || (await User.findById(userId).select("name businessInfo whatsappConfig"));
  const shop = shopOf(owner);
  const dues = await khata.openDues(userId, customer._id);
  const duePaise = dues.reduce((s, d) => s + d.duePaise, 0);
  const base = { customer: { id: String(customer._id), name: customer.name }, duePaise };
  if (!duePaise) return { ...base, ok: false, problem: `${customer.name} ka koi udhaar baaki nahi hai.` };
  if (!validVpa(shop.upiId)) return { ...base, ok: false, problem: "Dukaan ka UPI ID set nahi hai. Dashboard → Settings → Profile mein UPI ID daaliye." };
  if (await PaymentReminder.exists({ userId, customerId: customer._id, day })) return { ...base, ok: false, conflict: true, problem: `${customer.name} ko aaj reminder pehle hi bheja ja chuka hai.` };
  const route = await channel.shopChannel(userId, { customer, user: owner, templateName: template().name });
  // The shop's own business number isn't connected (the launch setup): the
  // owner sends it from their own WhatsApp: a wa.me link with the message typed
  if (route.code === "NOT_CONNECTED") return manualReminder(base, { userId, customer, shop, dues, problem: route.problem });
  if (!route.ok) return { ...base, ok: false, problem: route.problem };
  const link = payLink(userId, customer._id, duePaise);
  const oldest = dues[0]?.date;
  return { ...base, ok: true, mode: route.mode, to: route.to, link, bills: dues.length, oldest, text: reminderText({ customer, shop, duePaise, bills: dues.length, oldest, link }), shop };
}

// The customer's number for a wa.me link (country code added to a bare
// Indian mobile number), or ""
function waNumber(customer) {
  const digits = String(customer.phone || (customer.platform === "whatsapp" && customer.platformId) || "").replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  return digits.length >= 11 ? digits : "";
}

// Nothing is sent by Converzi: { ok: false, manual: true, waLink, text }
function manualReminder(base, { userId, customer, shop, dues, problem }) {
  const to = waNumber(customer);
  if (!to) return { ...base, ok: false, problem: `${customer.name} ka phone number saved nahi hai. Number save karke reminder bhejiye.` };
  const link = payLink(userId, customer._id, base.duePaise);
  const oldest = dues[0]?.date;
  const text = reminderText({ customer, shop, duePaise: base.duePaise, bills: dues.length, oldest, link });
  return { ...base, ok: false, manual: true, problem, to, text, waLink: `https://wa.me/${to}?text=${encodeURIComponent(text)}` };
}

/**
 * Send the reminder the owner approved. expectedDuePaise: the amount they
 * saw; if the udhaar changed since, nothing is sent.
 */
async function sendReminder(userId, customerId, { expectedDuePaise, source, approvedBy }) {
  const owner = await User.findById(userId).select("name businessInfo whatsappConfig");
  const day = istDay();
  const plan = await planReminder(userId, customerId, { user: owner, day });
  if (!plan.ok) throw new ReminderError(plan.problem, plan.conflict ? 409 : 422);
  if (expectedDuePaise !== undefined && plan.duePaise !== expectedDuePaise) {
    throw new ReminderError(`${plan.customer.name} ka udhaar abhi badla hai (ab ${rupeesText(plan.duePaise)}). Please dobara dekhiye.`, 409);
  }

  // Claim today's slot first: a second send (double tap, two people) stops here
  let claim;
  try {
    claim = await PaymentReminder.create({ userId, customerId: plan.customer.id, day, amountPaise: plan.duePaise, source, approvedBy, withUpiLink: true });
  } catch (error) {
    if (error.code === 11000) throw new ReminderError(`${plan.customer.name} ko aaj reminder pehle hi bheja ja chuka hai.`, 409);
    throw error;
  }

  try {
    const config = owner.whatsappConfig;
    let response;
    let content;
    if (plan.mode === "SESSION") {
      response = await channel.postMessage(config, { to: plan.to, type: "text", text: { body: plan.text, preview_url: true } });
      content = { text: plan.text };
    } else {
      const t = template();
      const params = [plan.customer.name, plan.shop.name, templateRupees(plan.duePaise), plan.link].map((p) => String(p).slice(0, 300));
      response = await channel.postMessage(config, {
        to: plan.to,
        type: "template",
        template: { name: t.name, language: { code: t.language }, components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] },
      });
      content = { text: plan.text, template: { name: t.name, language: t.language, params } };
    }
    const customer = await khata.ownCustomer(userId, plan.customer.id);
    const message = await channel.recordOutgoing(userId, customer, { type: plan.mode === "SESSION" ? "text" : "template", content, platformMessageId: response?.messages?.[0]?.id });
    await PaymentReminder.updateOne({ _id: claim._id }, { $set: { status: "SENT", mode: plan.mode, messageId: message._id } });
    return { sent: true, mode: plan.mode, customer: plan.customer, duePaise: plan.duePaise, reminderId: String(claim._id) };
  } catch (error) {
    // Not sent: free today's slot so the owner can try again
    await PaymentReminder.deleteOne({ _id: claim._id, status: "SENDING" }).catch(() => {});
    throw error;
  }
}

/**
 * Reminders for several customers at once: the given ones, or everyone whose
 * oldest unpaid bill is at least minDays old. Up to 25. Returns
 * { ready: [plan], skipped: [{ name, problem }] }
 */
async function planReminders(userId, { customerIds, minDays = 0 } = {}) {
  let ids = customerIds;
  if (!ids) {
    const b = await khata.balances(userId, { limit: 200 });
    const cutoff = Date.now() - minDays * 86400000;
    ids = b.customers.filter((c) => !minDays || new Date(c.oldest).getTime() <= cutoff).map((c) => c.customerId);
  }
  const user = await User.findById(userId).select("name businessInfo whatsappConfig");
  const ready = [];
  const skipped = [];
  for (const id of ids.slice(0, MAX_BATCH)) {
    const plan = await planReminder(userId, id, { user }).catch((error) => ({ ok: false, customer: { id, name: "?" }, problem: error.message }));
    if (plan.ok) ready.push(plan);
    else skipped.push({ customerId: plan.customer.id, name: plan.customer.name, problem: plan.problem, ...(plan.manual && { manual: true, duePaise: plan.duePaise, waLink: plan.waLink }) });
  }
  return { ready, skipped, more: Math.max(0, ids.length - MAX_BATCH) };
}

async function history(userId, customerId, limit = 10) {
  return PaymentReminder.find({ userId, customerId, status: "SENT" }).sort({ createdAt: -1 }).limit(limit).lean();
}

module.exports = { upiUri, validVpa, payLink, readPayToken, planReminder, sendReminder, planReminders, history, reminderText, ReminderError, shopOf, istDay, MAX_BATCH };
