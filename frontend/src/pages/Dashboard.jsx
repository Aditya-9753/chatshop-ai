import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Clock, IndianRupee, MessageSquare, Percent, Plus, Receipt, ShoppingCart, UserPlus } from "lucide-react";
import { FEATURES } from "../config/features";
import { useAuth } from "../context/AuthContext";
import analyticsService from "../services/analytics.service";
import { Button, Card, CardBody, CardHeader, ErrorState, PageHeader, Skeleton, StatCard } from "../components/ui";
import { ChannelSplit, ChartCard, seriesStats } from "../components/charts/Charts";
import { ChannelStatus, NeedsAttention, ONBOARDING_KEY, OnboardingChecklist } from "../features/dashboard/Attention";
import { QuickActionsCard, RecentActivity, UpgradeCard } from "../features/dashboard/ShopWidgets";
import { formatCurrency, formatCurrencyCompact, formatDuration, formatNumber, percentChange } from "../utils/format";

const RANGES = [
  { days: 7, label: "7D", long: "last 7 days" },
  { days: 30, label: "30D", long: "last 30 days" },
  { days: 90, label: "90D", long: "last 90 days" },
  { days: 365, label: "1Y", long: "last year" },
];

const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
};

// Headline numbers shown above the revenue chart
const revenueSummary = (data) => {
  const stats = seriesStats(data.series, "revenue");
  return [
    { label: "Total", value: formatCurrency(stats.total), delta: percentChange(data.kpis.revenue.current, data.kpis.revenue.previous), note: "vs previous period" },
    { label: "Daily average", value: formatCurrency(stats.average) },
    { label: "Best day", value: stats.bestDay ? formatCurrency(stats.bestDay.value) : "—", note: stats.bestDay?.date },
  ];
};

function DashboardSkeleton() {
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {[1, 2, 3, 4, 5].map((i) => (
          <StatCard key={i} label=" " loading />
        ))}
      </div>
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Skeleton className="h-[340px] rounded-xl lg:col-span-2" />
        <Skeleton className="h-[340px] rounded-xl" />
      </div>
    </>
  );
}

const Dashboard = () => {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [days, setDays] = useState(7);
  const rangeLabel = RANGES.find((r) => r.days === days)?.long || `last ${days} days`;

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await analyticsService.getOverview(days);
      setData(response.data);
    } catch (err) {
      setError(err.message || "Please try again.");
    }
  }, [days]);

  useEffect(() => {
    load();
  }, [load]);

  const kpi = (key) => data?.kpis[key] || { current: 0, previous: 0 };
  const spark = (key) => data?.series.map((day) => day[key]);
  const shopName = user?.businessInfo?.businessName;

  return (
    <div>
      <PageHeader
        title={`${greeting()}, ${user?.name?.split(" ")[0] || "there"}`}
        description={`Here's how ${shopName || "your shop"} did in the ${rangeLabel}.`}
        actions={
          <>
            <div className="flex items-center rounded-lg border border-white/10 p-0.5">
              {RANGES.map((r) => (
                <button
                  key={r.days}
                  type="button"
                  onClick={() => setDays(r.days)}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${days === r.days ? "bg-indigo-500 text-white" : "opacity-70 hover:opacity-100"}`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            {FEATURES.inbox && (
              <Button as={Link} to="/dashboard/messages" variant="secondary" icon={MessageSquare}>
                Open inbox
              </Button>
            )}
            {FEATURES.inbox && (
              <Button as={Link} to="/dashboard/orders?new=1" variant="secondary" icon={Plus}>
                New order
              </Button>
            )}
            {user?.role !== "admin" && (
              <Button as={Link} to="/dashboard/billing/sale" icon={Receipt}>
                New bill
              </Button>
            )}
          </>
        }
      />

      {error ? (
        <Card>
          <ErrorState title="Couldn't load your dashboard" description={error} onRetry={load} />
        </Card>
      ) : !data ? (
        <DashboardSkeleton />
      ) : (
        <>
          {!data.onboarding[ONBOARDING_KEY] && user?.role !== "admin" && <OnboardingChecklist onboarding={data.onboarding} />}

          <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${FEATURES.inbox ? "xl:grid-cols-5" : "xl:grid-cols-3"}`}>
            <StatCard
              label="Revenue"
              icon={IndianRupee}
              value={formatCurrency(kpi("revenue").current)}
              delta={percentChange(kpi("revenue").current, kpi("revenue").previous)}
              sparkline={spark("revenue")}
            />
            <StatCard
              label="Orders"
              icon={ShoppingCart}
              value={formatNumber(kpi("orders").current)}
              delta={percentChange(kpi("orders").current, kpi("orders").previous)}
              sparkline={spark("orders")}
            />
            <StatCard
              label="New customers"
              icon={UserPlus}
              value={formatNumber(kpi("newCustomers").current)}
              delta={percentChange(kpi("newCustomers").current, kpi("newCustomers").previous)}
              sparkline={spark("newCustomers")}
            />
            {FEATURES.inbox && (
            <StatCard
              label="Median response time"
              icon={Clock}
              value={formatDuration(kpi("responseTimeMinutes").current)}
              delta={
                kpi("responseTimeMinutes").current != null && kpi("responseTimeMinutes").previous
                  ? percentChange(kpi("responseTimeMinutes").current, kpi("responseTimeMinutes").previous)
                  : undefined
              }
              invertDelta
            />
            )}
            {FEATURES.inbox && (
              <StatCard
                label="Conversion rate"
                icon={Percent}
                value={`${data.conversionRate ?? 0}%`}
                deltaNote="Orders per customer, all time"
              />
            )}
          </div>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="flex flex-col gap-6 lg:col-span-2">
              <ChartCard
                title="Revenue per day"
                description={`Paid orders, excluding cancelled, for the ${rangeLabel}`}
                data={data.series}
                series={[{ key: "revenue", label: "Revenue", color: "var(--chart-1)" }]}
                format={(v) => formatCurrency(v)}
                yFormat={formatCurrencyCompact}
                average
                summary={revenueSummary(data)}
              />
              {FEATURES.inbox && (
              <Card>
                <CardHeader title="Messages by channel" description={`${rangeLabel[0].toUpperCase()}${rangeLabel.slice(1)}, both directions`} />
                <CardBody>
                  <ChannelSplit rows={data.channelStats} valueKey="messages" format={formatNumber} />
                </CardBody>
              </Card>
              )}
              <RecentActivity items={(data.recentActivity || []).filter((item) => FEATURES.inbox || item.kind !== "message")} />
            </div>
            <div className="flex flex-col gap-6">
              <QuickActionsCard />
              <NeedsAttention attention={data.attention} />
              {FEATURES.inbox && <ChannelStatus channels={data.channels} />}
              {user?.role !== "admin" && <UpgradeCard plan={user?.subscription?.plan} />}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default Dashboard;
