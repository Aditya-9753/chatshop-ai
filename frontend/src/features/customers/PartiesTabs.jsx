import React from "react";
import { useNavigate } from "react-router-dom";
import { Truck, Users } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { Tabs } from "../../components/ui";

const TABS = [
  { value: "customers", label: "Customers", icon: Users, href: "/dashboard/customers" },
  { value: "suppliers", label: "Suppliers", icon: Truck, href: "/dashboard/billing/suppliers" },
];

/**
 * Parties = everyone the shop deals with: customers it sells to and
 * suppliers it buys from. The two lists live on their own pages; this filter
 * switches between them. Staff only reach billing pages, so they don't get it.
 */
export default function PartiesTabs({ value }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  if (user?.role === "staff") return null;
  return (
    <Tabs
      variant="pill"
      className="mb-4"
      label="Party type"
      tabs={TABS}
      value={value}
      onChange={(next) => navigate(TABS.find((t) => t.value === next).href)}
    />
  );
}
