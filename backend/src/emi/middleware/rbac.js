const mongoose = require("mongoose");
const User = require("../../models/User.model");
const { Tenant, Store, CustomRole } = require("../models/platform");
const { AppError } = require("../utils/helpers");

// Role -> permissions. "x.*" grants every x permission, "*.read" every read,
// "*" everything inside the shop (never super.*, which is the Super Admin's).
const PERMISSIONS = {
  OWNER: ["*"],
  STORE_ADMIN: [
    "customer.*",
    "product.*",
    "emi.*",
    "invoice.*",
    "approval.*",
    "payment.*",
    "nbfc.*",
    "report.store",
    "ledger.read",
    "settings.read",
    "settings.store",
    "store.read",
    "user.read",
    "user.manage",
    // Purchase cost and margin; other staff never see them unless a custom
    // role gives the "costs" ability
    "cost.read",
    // Supplier bills: enter, confirm, reverse; suppliers
    "purchase.*",
    "supplier.*",
  ],
  CASHIER: [
    "customer.*",
    "product.read",
    "emi.create",
    "emi.read",
    "emi.followup",
    "invoice.create",
    "invoice.read",
    "approval.create",
    "payment.collect",
    "payment.read",
    "nbfc.*",
    "store.read",
  ],
  // Accounts work only: invoices, payments and settlement, GST and the books
  ACCOUNTANT: ["invoice.read", "customer.read", "payment.read", "payment.reconcile", "report.store", "ledger.read", "store.read", "purchase.read", "supplier.read"],
  AGENT: ["customer.read", "emi.read", "emi.followup", "payment.collect", "store.read"],
  SUPER_ADMIN: ["super.*"],
};

const ROLE_LABELS = {
  OWNER: "Owner",
  STORE_ADMIN: "Store Admin",
  CASHIER: "Cashier",
  ACCOUNTANT: "Accountant",
  AGENT: "Collection agent",
  SUPER_ADMIN: "Super Admin",
  CUSTOM: "Custom role",
};

const grants = (granted, perm) => {
  if (granted === perm) return true;
  if (granted === "*") return !perm.startsWith("super.");
  if (granted.endsWith(".*")) return perm.startsWith(granted.slice(0, -1));
  if (granted.startsWith("*.")) return perm.endsWith(granted.slice(1));
  return false;
};

// The permissions a shop owner can pick for a role of their own. Staff
// administration, stores and settings stay with the owner and Store Admins.
const CUSTOM_ABILITIES = {
  overview: { label: "Billing overview", detail: "Sales, EMI book and overdue for the store", perms: ["report.store"] },
  sale: { label: "New sale", detail: "Invoices and Shop EMI sales at list price; also opens Invoices and EMI", perms: ["invoice.create", "invoice.read", "customer.*", "product.read", "emi.create", "emi.read", "approval.create", "payment.collect"] },
  customers: { label: "View customers", detail: "See customer details", perms: ["customer.read"] },
  customerManage: { label: "Manage customers", detail: "Add and edit customer details", perms: ["customer.create"] },
  customerKyc: { label: "Edit customer KYC", detail: "Update customer KYC and verification status", perms: ["customer.kyc"] },
  invoices: { label: "See invoices", detail: "Open and print invoices", perms: ["invoice.read", "customer.read"] },
  invoiceCreate: { label: "Create invoices", detail: "Create a sale invoice", perms: ["invoice.create", "customer.read", "product.read"] },
  emi: { label: "EMI collections", detail: "Collect EMI and add follow-ups", perms: ["emi.read", "emi.followup", "payment.collect", "customer.read"] },
  emiCreate: { label: "Create EMI", detail: "Start EMI contracts", perms: ["emi.create", "customer.read", "product.read"] },
  emiFollowup: { label: "Add EMI follow-ups", detail: "Record collection calls and next actions", perms: ["emi.read", "emi.followup", "customer.read"] },
  stock: { label: "See stock", detail: "Stock summary and IMEI list", perms: ["product.read"] },
  stockManage: { label: "Receive stock", detail: "Add IMEIs, edit HSN and GST", perms: ["product.read", "product.manage"] },
  approvals: { label: "Approve requests", detail: "High EMI, waivers, foreclosures, cancellations", perms: ["approval.read", "approval.decide"] },
  approvalDecide: { label: "Decide approvals", detail: "Approve or reject requests", perms: ["approval.read", "approval.decide"] },
  payments: { label: "Payments", detail: "See payments and settle card/UPI", perms: ["payment.read", "payment.reconcile"] },
  paymentCollect: { label: "Collect payments", detail: "Record customer payments", perms: ["payment.read", "payment.collect"] },
  paymentReconcile: { label: "Reconcile payments", detail: "Settle recorded card and UPI payments", perms: ["payment.read", "payment.reconcile"] },
  accounts: { label: "Accounts & GST", detail: "GST summary, trial balance, journal", perms: ["ledger.read"] },
  purchases: { label: "Purchase bills", detail: "Scan and enter supplier bills (adds stock); see suppliers. Includes purchase prices", perms: ["purchase.read", "purchase.create", "supplier.read", "supplier.manage", "product.read"] },
  costs: { label: "See purchase cost & margin", detail: "Purchase price, below-cost warnings and profit while billing", perms: ["cost.read"] },
};

const customPerms = (abilities = []) => [
  "store.read",
  ...new Set(abilities.flatMap((a) => CUSTOM_ABILITIES[a]?.perms || [])),
];

// A role entry is a built-in role, or a custom one carrying its own perms
const permsOf = (r) => r.perms || PERMISSIONS[r.role] || [];

const roleCan = (role, perm) => (PERMISSIONS[role] || []).some((g) => grants(g, perm));

const permissionsOf = (roles) => [...new Set(roles.flatMap(permsOf))];

const stateFromGstin = (gstin) => (/^\d{2}[A-Z0-9]{13}$/i.test(gstin || "") ? gstin.slice(0, 2) : null);

// Whether a new shop waits for the Super Admin before billing opens. Off by
// default: a shop can bill as soon as its account exists. The Super Admin can
// still suspend a shop. EMI_REQUIRE_APPROVAL=true brings back the old review.
const approvalRequired = () => process.env.EMI_REQUIRE_APPROVAL === "true";

// First use by a shop owner: create their tenant (ACTIVE, or PENDING when
// approval is required) and a first store. A shop left PENDING from before
// approval was dropped is opened here.
async function bootstrapTenant(owner) {
  const existing = await Tenant.findById(owner._id);
  if (existing) {
    if (existing.status === "PENDING" && !approvalRequired()) {
      await Tenant.updateOne({ _id: existing._id, status: "PENDING" }, { $set: { status: "ACTIVE", decidedAt: new Date() } });
      existing.status = "ACTIVE";
    }
    return existing;
  }
  const info = owner.businessInfo || {};
  const name = info.businessName || `${owner.name.split(" ")[0]}'s shop`;
  const stateCode = stateFromGstin(info.gstNumber) || "23";
  const prefix = (name.replace(/[^A-Za-z0-9]/g, "").slice(0, 3) || "INV").toUpperCase().padEnd(2, "X");
  try {
    const tenant = await Tenant.create({ _id: owner._id, name, legalName: name, gstin: info.gstNumber, stateCode, address: info.address, phone: info.businessPhone || owner.phone, status: approvalRequired() ? "PENDING" : "ACTIVE" });
    await Store.create({ tenantId: owner._id, name: "Main store", stateCode, invoicePrefix: prefix, address: info.address, phone: info.businessPhone || owner.phone });
    return tenant;
  } catch (error) {
    if (error.code === 11000) return bootstrapTenant(owner); // a parallel request created it
    throw error;
  }
}

// A staff member's roles, with each custom role's name and current work
// (a deleted custom role simply drops out)
async function resolveRoles(tenantId, emiRoles) {
  const ids = emiRoles.filter((r) => r.role === "CUSTOM").map((r) => r.customRoleId);
  const custom = ids.length ? await CustomRole.find({ tenantId, _id: { $in: ids }, active: { $ne: false } }).lean() : [];
  const byId = new Map(custom.map((c) => [String(c._id), c]));
  return emiRoles.flatMap((r) => {
    if (r.role !== "CUSTOM") return [{ role: r.role, storeId: r.storeId || null }];
    const c = byId.get(String(r.customRoleId));
    return c ? [{ role: "CUSTOM", storeId: r.storeId || null, customRoleId: c._id, name: c.name, abilities: c.abilities, perms: customPerms(c.abilities) }] : [];
  });
}

/**
 * Works out, for the signed-in user, which shop (tenant) they act for, their
 * roles and which stores they may see. Puts it on req.emi.
 *  - shop owner (role "user"): OWNER of their own shop, every store
 *  - staff (role "staff"): roles given by the owner, per store
 *  - Super Admin: only the /super routes (or "Open as shop" for a shop view)
 */
const emiContext = async (req, res, next) => {
  try {
    const user = req.user;
    if (user.role === "admin") {
      throw new AppError(403, "Super Admin ke liye Super Admin panel hai; dukaan ka panel dekhne ke liye 'Open as shop' use karo");
    }

    let owner = user;
    let roles;
    if (user.role === "staff") {
      if (!user.tenantId || user.staffActive === false) throw new AppError(403, "Aapka staff account band hai");
      if (user.approvalStatus && user.approvalStatus !== "APPROVED") {
        throw new AppError(403, "Aapka account shop owner ke approval ka intezaar kar raha hai", undefined, "STAFF_PENDING");
      }
      owner = await User.findById(user.tenantId).select("name role subscription businessInfo phone");
      if (!owner) throw new AppError(403, "Dukaan nahi mili");
      roles = await resolveRoles(user.tenantId, user.emiRoles || []);
      if (!roles.length) throw new AppError(403, "Aapko abhi koi role nahi diya gaya hai");
    } else {
      roles = [{ role: "OWNER", storeId: null }];
    }

    if (owner.subscription?.status !== "active") {
      throw new AppError(403, "Dukaan ka subscription active nahi hai");
    }

    const tenant = await bootstrapTenant(owner);
    if (tenant.status === "PENDING") {
      throw new AppError(
        403,
        "EMI & Billing ki request Super Admin ko bhej di gayi hai. Approve hote hi ye panel khul jayega.",
        undefined,
        "TENANT_PENDING"
      );
    }
    if (tenant.status === "REJECTED") {
      throw new AppError(403, `EMI & Billing ki request approve nahi hui${tenant.suspendedReason ? `: ${tenant.suspendedReason}` : ""}`, undefined, "TENANT_REJECTED");
    }
    if (tenant.status === "SUSPENDED") {
      throw new AppError(403, `Dukaan suspended hai${tenant.suspendedReason ? `: ${tenant.suspendedReason}` : ""}`, undefined, "TENANT_SUSPENDED");
    }

    const allStores = roles.some((r) => !r.storeId);
    req.emi = {
      tenantId: owner._id,
      tenant,
      roles,
      isOwner: roles.some((r) => r.role === "OWNER"),
      storeIds: allStores ? null : roles.map((r) => new mongoose.Types.ObjectId(String(r.storeId))),
      permissions: permissionsOf(roles),
    };
    next();
  } catch (error) {
    next(error);
  }
};

// Can this request do `perm`, at `storeId` if given?
const can = (req, perm, storeId) =>
  req.emi.roles.some((r) => (!storeId || !r.storeId || String(r.storeId) === String(storeId)) && permsOf(r).some((g) => grants(g, perm)));

// Route guard. With a :storeId in the URL, the role must cover that store.
const need = (perm) => (req, res, next) => {
  // Platform screens: both admin panels may look (super.read); only the
  // Super Admin may change anything (every other super.* permission)
  if (perm.startsWith("super.")) {
    if (req.user?.role === "admin" && (req.adminLevel !== "admin" || perm === "super.read")) return next();
    return next(new AppError(403, "Ye sirf Super Admin kar sakta hai"));
  }
  if (!can(req, perm, req.params.storeId)) {
    return next(new AppError(403, `Aapke role ko "${perm}" ki permission nahi hai`));
  }
  next();
};

// Collection agents only ever see the contracts assigned to them
const agentOnly = (req) => req.emi.roles.every((r) => r.role === "AGENT");

module.exports = { PERMISSIONS, ROLE_LABELS, CUSTOM_ABILITIES, roleCan, can, need, emiContext, agentOnly, bootstrapTenant, permissionsOf, resolveRoles };
