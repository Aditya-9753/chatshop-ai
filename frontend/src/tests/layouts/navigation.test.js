import { describe, expect, it } from "vitest";
import { BILLING_ITEMS, NAV_GROUPS, NAV_ITEMS, billingItemsFor, resolveNavGroups, tabBarItems } from "../../layouts/navigation";

const everything = () => true;
const ownerItems = billingItemsFor({ staff: false, roles: [], can: everything });
const names = (groups) => groups.flatMap((g) => g.items.map((i) => i.name));

describe("owner menu (launch)", () => {
  const groups = resolveNavGroups(NAV_GROUPS, ownerItems);

  it("uses shop words and places billing pages in the menu", () => {
    expect(names(groups)).toEqual(
      expect.arrayContaining(["Home", "New bill", "Sale bills", "Udhaar khata", "Purchase bills", "Parties", "Items", "Stock", "Reports", "GST & accounts", "Bill settings", "WhatsApp assistant"])
    );
    expect(names(groups)).not.toContain("Products");
    expect(names(groups)).not.toContain("Customers");
  });

  it("hides the inbox and Orders by default (WhatsApp Assistant launch)", () => {
    expect(names(groups)).not.toContain("Messages");
    expect(names(groups)).not.toContain("Orders");
    expect(NAV_ITEMS.map((i) => i.name)).not.toContain("Messages");
  });

  it("keeps the main menu short and folds the rest into More tools", () => {
    const main = groups.filter((g) => !g.foldable && g.label !== "Settings");
    expect(names(main)).toEqual(["Home", "New bill", "Sale bills", "Udhaar khata", "Parties", "Items", "Reports", "Expenses"]);
    const more = groups.find((g) => g.foldable);
    expect(more.label).toBe("More tools");
    expect(more.items.map((i) => i.key)).toEqual(["purchases", "stock", "accounts", "overview", "payments"]);
  });

  it("hides EMI and Approvals for now", () => {
    expect(names(groups)).not.toContain("EMI collections");
    expect(names(groups)).not.toContain("Approvals");
    const settings = groups.find((g) => g.label === "Settings");
    expect(settings.items.map((i) => i.name)).toEqual(["WhatsApp assistant", "Staff", "Bill settings", "Settings"]);
  });

  it("Parties covers customers and suppliers", () => {
    const parties = NAV_ITEMS.find((i) => i.name === "Parties");
    expect(parties.match).toEqual(expect.arrayContaining(["/dashboard/customers", "/dashboard/billing/suppliers"]));
  });

  it("drops billing pages the owner can't open, and empty groups", () => {
    const groupsNoBilling = resolveNavGroups(NAV_GROUPS, []);
    expect(names(groupsNoBilling)).not.toContain("New bill");
    expect(groupsNoBilling.some((g) => g.label === "More tools")).toBe(false);
    expect(groupsNoBilling.every((g) => g.items.length > 0)).toBe(true);
  });

  it("mobile tab bar: Home, New bill, Parties, Udhaar", () => {
    expect(tabBarItems(ownerItems).map((i) => i.name)).toEqual(["Home", "New bill", "Parties", "Udhaar khata"]);
    expect(tabBarItems([]).map((i) => i.name)).toEqual(["Home", "Parties", "Udhaar khata"]);
  });
});

describe("staff menus are unchanged by the owner menu", () => {
  it("a cashier sees only their pages", () => {
    const items = billingItemsFor({ staff: true, roles: [{ role: "CASHIER" }], can: everything });
    expect(items.map((i) => i.key)).toEqual(["home", "sale", "invoices", "stock", "account"]);
  });
  it("every billing item has a name and href", () => {
    for (const item of BILLING_ITEMS) expect(item.name && item.href).toBeTruthy();
  });
});
