import React from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Boxes, HandCoins, IndianRupee, PiggyBank, Truck, Wallet } from "lucide-react";
import { Card, CardBody, CardHeader, StatCard } from "../../components/ui";
import { formatCurrency, formatNumber, formatRelative } from "../../utils/format";

const money = (v) => formatCurrency(v ?? 0);

function MiniList({ rows, empty, render }) {
  if (!rows?.length) return <p className="py-4 text-center text-caption text-fg-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-line/60">
      {rows.map((row, i) => (
        <li key={row.customerId || row.supplierId || row.name || i} className="flex items-center justify-between gap-3 py-2 text-sm">
          {render(row)}
        </li>
      ))}
    </ul>
  );
}

/**
 * The shopkeeper's business view: what was sold (cash + udhaar), the profit
 * on it, who owes the shop, whom the shop owes, and what the stock is worth.
 * Sales and profit are for the chosen period; udhaar, supplier dues and stock
 * are as of today.
 */
export default function BusinessSummary({ data, loading }) {
  const d = data;
  const p = d?.profit;
  const profitKnown = p && p.grossProfit !== null;
  const grossLoss = profitKnown && p.grossProfit < 0;
  const netValue = d?.netProfit;
  const netLoss = profitKnown && netValue !== null && netValue < 0;
  const profitNote = !p
    ? null
    : !profitKnown
      ? "Add cost prices to your items to see profit"
      : p.coveragePct < 100
        ? `Margin ${p.marginPct}% · counts ${p.coveragePct}% of sales (items with a cost price)`
        : `Margin ${p.marginPct}% on sales without GST`;
  const spent = d?.expenses?.total || 0;
  // With expenses recorded, the headline is net profit; gross stays in the note
  const showNet = profitKnown && spent > 0;

  return (
    <section aria-label="Business summary" className="mb-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total sales"
          icon={IndianRupee}
          loading={loading}
          value={money(d?.sales.total)}
          deltaNote={d ? `${formatNumber(d.sales.bills)} bills · received ${money(d.sales.received)}, udhaar ${money(d.sales.onUdhaar)}` : undefined}
        />
        <StatCard
          label={showNet ? (netLoss ? "Net loss" : "Net profit") : (grossLoss ? "Gross loss" : "Gross profit")}
          icon={PiggyBank}
          loading={loading}
          value={showNet ? money(d.netProfit) : profitKnown ? money(p.grossProfit) : "—"}
          deltaNote={showNet ? `Gross ${money(p.grossProfit)} − expenses ${money(spent)}` : profitNote}
        />
        <StatCard
          label="Customers owe you"
          icon={HandCoins}
          loading={loading}
          value={money(d?.udhaar.total)}
          deltaNote={d ? `Udhaar today · ${formatNumber(d.udhaar.customers)} customer${d.udhaar.customers === 1 ? "" : "s"}` : undefined}
        />
        <StatCard
          label="You owe suppliers"
          icon={Truck}
          loading={loading}
          value={money(d?.payable.total)}
          deltaNote={d ? `Today · ${formatNumber(d.payable.count)} supplier${d.payable.count === 1 ? "" : "s"}` : undefined}
        />
      </div>

      {d && (
        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader title="Item profit / loss" description="Profit or loss in this period (sale value without GST − cost)" />
            <CardBody>
              <MiniList
                rows={p.topItems}
                empty="Add cost prices to your items (or enter purchase bills) to see profit per item."
                render={(item) => (
                  <>
                    <span className="min-w-0 truncate text-fg">
                      {item.name} <span className="text-caption text-fg-muted">· {formatNumber(item.quantity)} sold</span>
                    </span>
                    <span className="shrink-0 text-right tabular-nums">
                      <span className={item.profit < 0 ? "text-danger-fg" : "text-fg"}>{money(item.profit)}</span>
                      {item.marginPct !== null && <span className="block text-xs text-fg-muted">{item.marginPct}% margin</span>}
                    </span>
                  </>
                )}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Biggest udhaar"
              description="Who owes you the most, today"
              action={
                <Link to="/dashboard/udhaar" className="text-caption text-accent hover:underline">
                  Udhaar khata
                </Link>
              }
            />
            <CardBody>
              <MiniList
                rows={d.udhaar.top}
                empty="Nobody owes you anything. 🎉"
                render={(c) => (
                  <>
                    <Link to={`/dashboard/udhaar/${c.customerId}`} className="min-w-0 truncate text-fg hover:underline">
                      {c.name}
                      {c.oldest && <span className="text-caption text-fg-muted"> · since {formatRelative(c.oldest)}</span>}
                    </Link>
                    <span className="shrink-0 tabular-nums text-fg">{money(c.due)}</span>
                  </>
                )}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Stock & suppliers" description="As of today" />
            <CardBody className="flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <Boxes className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm text-fg">
                    Stock worth <span className="font-semibold tabular-nums">{money(d.stock.value)}</span> at cost
                  </p>
                  <p className="text-caption text-fg-muted">
                    {formatNumber(d.stock.items)} items
                    {d.stock.withoutCost > 0 && ` · ${formatNumber(d.stock.withoutCost)} without a cost price (not counted)`}
                  </p>
                </div>
              </div>
              {d.stock.lowStock > 0 && (
                <Link to="/dashboard/products" className="flex items-start gap-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-fg hover:opacity-90">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  {formatNumber(d.stock.lowStock)} item{d.stock.lowStock === 1 ? "" : "s"} with {d.stock.lowStockThreshold} or fewer left
                </Link>
              )}
              <div className="flex items-start gap-3">
                <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-fg">Supplier dues</p>
                  <MiniList
                    rows={d.payable.top}
                    empty="You owe no supplier."
                    render={(s) => (
                      <>
                        <Link to={`/dashboard/billing/suppliers/${s.supplierId}`} className="min-w-0 truncate text-fg hover:underline">
                          {s.name}
                        </Link>
                        <span className="shrink-0 tabular-nums text-fg">{money(s.due)}</span>
                      </>
                    )}
                  />
                </div>
              </div>
            </CardBody>
          </Card>
        </div>
      )}
      {d && profitKnown && (
        <p className="mt-2 text-xs text-fg-muted">
          Gross profit = sale value without GST minus the purchase cost of what was sold. Net profit = gross profit minus the{" "}
          <Link to="/dashboard/expenses" className="text-accent hover:underline">
            expenses
          </Link>{" "}
          you record (rent, salary, bijli…){spent > 0 ? `: ${money(spent)} in this period` : "; none recorded in this period"}.
        </p>
      )}
    </section>
  );
}
