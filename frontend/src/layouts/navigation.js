import {
  BarChart3,
  Bot,
  Boxes,
  CheckSquare,
  FileText,
  LayoutDashboard,
  MessageSquare,
  Package,
  Receipt,
  ScrollText,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Truck,
  SlidersHorizontal,
  Users,
  Wallet,
  CalendarClock,
} from "lucide-react";
import { anyGrants } from "../features/billing/permissions";
import { FEATURES } from "../config/features";

const INBOX_ITEM = { name: "Messages", href: "/dashboard/messages", icon: MessageSquare, badge: "unread" };

// Sidebar groups for a shop owner, in the words a dukaan uses (Items,
// Parties, Sale bills...). `{ billing: key }` stands for that billing page,
// shown only when the owner's billing permissions allow it.
// `foldable` groups fold away unless one of their pages is open.
export const NAV_GROUPS = [
  {
    items: [{ name: "Home", href: "/dashboard", icon: LayoutDashboard, end: true }],
  },
  ...(FEATURES.inbox ? [{ label: "Inbox", items: [INBOX_ITEM] }] : []),
  {
    label: "Sales",
    items: [
      { billing: "sale" },
      { billing: "invoices" },
      // Orders come from chats and online channels: shown with the inbox
      ...(FEATURES.inbox ? [{ name: "Orders", href: "/dashboard/orders", icon: ShoppingCart }] : []),
      // Money customers owe: statement, payments, WhatsApp reminders
      { name: "Udhaar khata", short: "Udhaar", href: "/dashboard/udhaar", icon: Wallet },
    ],
  },
  {
    label: "Parties & items",
    items: [
      // Customers and suppliers in one place, with a filter between them
      { name: "Parties", href: "/dashboard/customers", icon: Users, match: ["/dashboard/customers", `/dashboard/billing/suppliers`] },
      { name: "Items", href: "/dashboard/products", icon: Package },
    ],
  },
  {
    label: "Reports",
    items: [
      { name: "Reports", href: "/dashboard/analytics", icon: BarChart3 },
      { name: "Expenses", href: "/dashboard/expenses", icon: Receipt },
    ],
  },
  {
    // Launch focus is the WhatsApp Assistant: everything else is here
    // (purchases and stock also work from WhatsApp)
    label: "More tools",
    foldable: true,
    items: [
      { billing: "purchases" },
      { billing: "stock" },
      { billing: "accounts" },
      { billing: "overview" },
      { billing: "emi" },
      { billing: "payments" },
    ],
  },
  {
    label: "Settings",
    items: [
      // The owner's own assistant (run the shop from WhatsApp), not customer chats
      { name: "WhatsApp assistant", href: "/dashboard/assistant", icon: Bot },
      { billing: "staff" },
      // Approvals (staff requests to cancel a bill, EMI) are hidden for the
      // launch: the owner's own cancel needs no approval (approval.service)
      ...(FEATURES.approvals ? [{ billing: "approvals" }] : []),
      { billing: "settings" },
      { name: "Settings", href: "/dashboard/settings", icon: Settings },
    ],
  },
];

// EMI & billing: counter sales, GST invoices, Shop EMI and accounts.
// `perm` hides an item from roles that cannot use it.
export const BILLING_BASE = "/dashboard/billing";
export const BILLING_ITEMS = [
  { key: "home", name: "My work", short: "Home", href: `${BILLING_BASE}/home`, icon: LayoutDashboard, staffOnly: true },
  { key: "overview", name: "Billing overview", href: BILLING_BASE, icon: Receipt, end: true, perm: "report.store" },
  { key: "sale", name: "New bill", short: "New bill", href: `${BILLING_BASE}/sale`, icon: ShoppingCart, perm: "invoice.create" },
  { key: "invoices", name: "Sale bills", short: "Bills", href: `${BILLING_BASE}/invoices`, icon: FileText, perm: "invoice.read" },
  { key: "emi", name: "EMI collections", short: "EMI", href: `${BILLING_BASE}/emi`, icon: CalendarClock, perm: "emi.read" },
  { key: "stock", name: "Stock", short: "Stock", href: `${BILLING_BASE}/stock`, icon: Boxes, perm: "product.read" },
  { key: "purchases", name: "Purchase bills", short: "Purchases", href: `${BILLING_BASE}/purchases`, icon: ShoppingBag, perm: "purchase.read" },
  { key: "suppliers", name: "Suppliers", href: `${BILLING_BASE}/suppliers`, icon: Truck, perm: "supplier.read" },
  { key: "approvals", name: "Approvals", href: `${BILLING_BASE}/approvals`, icon: CheckSquare, perm: "approval.read" },
  { key: "payments", name: "Payments", href: `${BILLING_BASE}/payments`, icon: Wallet, perm: "payment.read" },
  { key: "accounts", name: "GST & accounts", short: "GST", href: `${BILLING_BASE}/accounts`, icon: ScrollText, perm: "ledger.read" },
  { key: "staff", name: "Staff", href: `${BILLING_BASE}/staff`, icon: Users, perm: "user.read" },
  { key: "settings", name: "Bill settings", href: `${BILLING_BASE}/settings`, icon: SlidersHorizontal, perm: "settings.read" },
  { key: "account", name: "My account", short: "Account", href: `${BILLING_BASE}/settings?tab=account`, icon: Settings, staffOnly: true },
];

// The pages each staff role works in; nothing else shows or opens for them.
// Shop owners see every page their permissions allow.
export const STAFF_PAGES = {
  STORE_ADMIN: ["home", "overview", "sale", "invoices", "emi", "stock", "purchases", "suppliers", "approvals", "payments", "accounts", "staff", "settings"],
  CASHIER: ["home", "sale", "invoices", "emi", "stock", "account"],
  ACCOUNTANT: ["home", "invoices", "purchases", "suppliers", "payments", "accounts", "account"],
  AGENT: ["home", "emi", "account"],
};

// A role the shop owner made up gets the pages its chosen work allows (never
// Staff or settings), plus My work and My account
const customPages = (role) => [
  "home",
  "account",
  ...BILLING_ITEMS.filter((item) => item.perm && !["staff", "settings"].includes(item.key) && anyGrants(role.perms || [], item.perm)).map((item) => item.key),
];

// Pages switched off for this deployment (config/features.js)
const switchedOn = (item) => (item.key !== "emi" || FEATURES.emi) && (item.key !== "approvals" || FEATURES.approvals);

// Billing pages one person can use, from their roles and permissions
export function billingItemsFor({ staff, roles, can }) {
  if (!staff) return BILLING_ITEMS.filter((item) => !item.staffOnly && switchedOn(item) && can(item.perm));
  const keys = new Set(roles.flatMap((r) => (r.role === "CUSTOM" ? customPages(r) : STAFF_PAGES[r.role] || [])));
  // A Store Admin already has My account inside Billing settings
  if (keys.has("settings")) keys.delete("account");
  return BILLING_ITEMS.filter((item) => keys.has(item.key) && switchedOn(item) && (!item.perm || can(item.perm)));
}

// Whether a billing URL belongs to one of these pages (detail pages included)
export function billingPathAllowed(pathname, items) {
  if (pathname === `${BILLING_BASE}/start`) return true;
  return items.some((item) => {
    const path = item.href.split("?")[0];
    return item.end ? pathname === path : pathname === path || pathname.startsWith(`${path}/`);
  });
}

export const BILLING_GROUP = { label: "Billing", items: BILLING_ITEMS };

// An owner's groups with each `{ billing: key }` swapped for the billing page
// they can open (dropped when they can't), and empty groups left out
export function resolveNavGroups(groups, billingItems) {
  const byKey = new Map(billingItems.map((item) => [item.key, item]));
  return groups
    .map((group) => ({ ...group, items: group.items.map((item) => (item.billing ? byKey.get(item.billing) : item)).filter(Boolean) }))
    .filter((group) => group.items.length);
}

// Pages that don't depend on billing permissions (command palette, tab bar)
export const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items).filter((item) => !item.billing);

const navItem = (name) => NAV_ITEMS.find((item) => item.name === name);

// Mobile bottom tab bar for an owner (the rest is under "More"):
// Home, New bill (when billing is open), Parties, Udhaar
export function tabBarItems(billingItems) {
  const sale = billingItems.find((item) => item.key === "sale");
  return [navItem("Home"), sale, navItem("Parties"), navItem("Udhaar khata")].filter(Boolean).slice(0, 4);
}
