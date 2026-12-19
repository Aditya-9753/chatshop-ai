import React, { useEffect, useMemo, useState } from "react";
import { FEATURES } from "../../config/features";
import { Link } from "react-router-dom";
import { Ban, MessageSquare, MessageSquareText, MoreHorizontal, Pencil, NotebookPen, Plus, ShoppingCart, Trash2 } from "lucide-react";
import * as messageService from "../../services/message.service";
import orderService from "../../services/order.service";
import customerService from "../../services/customer.service";
import productService from "../../services/product.service";
import {
  Avatar,
  Badge,
  Button,
  ChannelBadge,
  ConfirmDialog,
  DropdownMenu,
  DropdownTrigger,
  DropdownContent,
  DropdownItem,
  Drawer,
  Input,
  SectionLabel,
  Select,
  Skeleton,
  StatusPill,
} from "../../components/ui";
import { Notes, Tags } from "../inbox/CustomerPanel";
import { formatCurrency, formatDate, formatDateTime } from "../../utils/format";

// Messages and orders merged into one newest-first timeline
function Timeline({ customerId }) {
  const [items, setItems] = useState(null);

  useEffect(() => {
    setItems(null);
    Promise.all([
      FEATURES.inbox ? messageService.getMessages({ customerId, limit: 30 }).catch(() => ({ data: [] })) : { data: [] },
      orderService.getOrders({ customerId, limit: 30 }).catch(() => ({ data: [] })),
    ]).then(([messages, orders]) => {
      const events = [
        ...(messages.data || []).map((m) => ({ kind: "message", at: m.createdAt, data: m })),
        ...(orders.data || []).map((o) => ({ kind: "order", at: o.createdAt, data: o })),
      ].sort((a, b) => new Date(b.at) - new Date(a.at));
      setItems(events.slice(0, 25));
    });
  }, [customerId]);

  if (!items) {
    return (
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );
  }
  if (items.length === 0) return <p className="text-caption text-fg-muted">{FEATURES.inbox ? "No messages or orders yet." : "No bills yet."}</p>;

  return (
    <ol className="relative ml-2 border-l border-line">
      {items.map((item) => (
        <li key={`${item.kind}-${item.data._id}`} className="mb-4 ml-4">
          <span className="absolute -left-[9px] mt-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full border border-line bg-surface">
            {item.kind === "order" ? (
              <ShoppingCart className="h-2.5 w-2.5 text-accent" aria-hidden="true" />
            ) : (
              <MessageSquareText className="h-2.5 w-2.5 text-fg-muted" aria-hidden="true" />
            )}
          </span>
          {item.kind === "order" ? (
            <Link
              to={
                FEATURES.inbox
                  ? `/dashboard/orders?id=${item.data._id}`
                  : item.data.invoiceId
                    ? `/dashboard/billing/invoices/${item.data.invoiceId}`
                    : `/dashboard/billing/invoices?bill=${item.data._id}`
              }
              className="group block"
            >
              <p className="flex flex-wrap items-center gap-2 text-sm text-fg">
                {FEATURES.inbox ? "Order" : "Bill"} <span className="font-mono text-caption group-hover:underline">{item.data.orderNumber}</span>
                <span className="tabular-nums">{formatCurrency(item.data.total)}</span>
                {FEATURES.inbox ? (
                  <StatusPill status={item.data.status} />
                ) : (
                  <StatusPill
                    status={item.data.status === "cancelled" ? "cancelled" : item.data.paymentStatus === "paid" ? "paid" : "pending"}
                    label={item.data.status === "cancelled" ? "Cancelled" : item.data.paymentStatus === "paid" ? "Paid" : "Udhaar"}
                  />
                )}
              </p>
              <p className="text-xs text-fg-muted">{formatDateTime(item.at)}</p>
            </Link>
          ) : (
            <div>
              <p className="line-clamp-2 text-sm text-fg">
                <span className="text-fg-muted">{item.data.direction === "incoming" ? "Customer: " : "You: "}</span>
                {item.data.content?.text || item.data.content?.caption || `[${item.data.type}]`}
              </p>
              <p className="text-xs text-fg-muted">{formatDateTime(item.at)}</p>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

// Prices agreed with this customer. They win over the price list (retail /
// wholesale) on new bills; billing's "remember this price" also adds here.
function CustomerPrices({ customer }) {
  const [prices, setPrices] = useState(null);
  const [products, setProducts] = useState([]);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ productId: "", unit: "", price: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = () =>
    customerService
      .getPrices(customer._id)
      .then((res) => setPrices(res.data || []))
      .catch(() => setPrices([]));

  useEffect(() => {
    setPrices(null);
    setAdding(false);
    load();
  }, [customer._id]); // eslint-disable-line react-hooks/exhaustive-deps

  const startAdding = async () => {
    setAdding(true);
    setError("");
    if (!products.length) {
      const res = await productService.getProducts({ limit: 200, isActive: "true" }).catch(() => null);
      setProducts(res?.data?.products || []);
    }
  };

  const product = products.find((p) => p._id === form.productId);
  const units = product ? [product.baseUnit || "pc", ...(product.units || []).map((u) => u.name)] : [];

  const save = async (event) => {
    event.preventDefault();
    const price = Math.round(Number(form.price) * 100);
    if (!product || !(price > 0)) {
      setError("Pick a product and enter a price");
      return;
    }
    setSaving(true);
    try {
      await customerService.savePrice(customer._id, { productId: product._id, unit: form.unit || units[0], price });
      setForm({ productId: "", unit: "", price: "" });
      setAdding(false);
      await load();
    } catch (err) {
      setError(err.message || "Couldn't save the price");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <SectionLabel>
          Prices{customer.priceType === "wholesale" && <Badge tone="accent" className="ml-2">Wholesale</Badge>}
        </SectionLabel>
        {!adding && (
          <Button size="sm" variant="ghost" icon={Plus} onClick={startAdding}>
            Set a price
          </Button>
        )}
      </div>
      {prices === null ? (
        <Skeleton className="h-8 w-full" />
      ) : prices.length === 0 && !adding ? (
        <p className="text-caption text-fg-muted">
          {customer.priceType === "wholesale" ? "Bills use each product's wholesale price." : "Bills use your default prices."} Set a price to fix one product's rate for {customer.name}.
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {prices.map((p) => (
            <li key={p._id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate text-fg">{p.productName}</span>
              <span className="tabular-nums text-fg">
                {formatCurrency(p.pricePaise / 100)}
                <span className="text-fg-muted">/{p.unit}</span>
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                icon={Trash2}
                aria-label={`Remove the price for ${p.productName}`}
                onClick={async () => {
                  await customerService.deletePrice(customer._id, p._id).catch(() => {});
                  load();
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <form onSubmit={save} className="mt-3 flex flex-col gap-2 rounded-lg border border-line p-3">
          <Select
            label="Product"
            value={form.productId}
            onChange={(e) => setForm({ productId: e.target.value, unit: "", price: "" })}
            options={[{ value: "", label: products.length ? "Choose a product" : "Loading…" }, ...products.map((p) => ({ value: p._id, label: p.name }))]}
          />
          <div className="grid grid-cols-2 gap-2">
            <Select label="Per" value={form.unit || units[0] || ""} onChange={(e) => setForm({ ...form, unit: e.target.value })} options={units.map((u) => ({ value: u, label: u }))} disabled={!product} />
            <Input label="Price ₹" type="number" min={0} step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
          </div>
          {product && <p className="text-caption text-fg-muted">Default {formatCurrency(product.price)}/{product.baseUnit || "pc"}</p>}
          {error && <p className="text-caption text-danger-fg">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={() => setAdding(false)}>
              Cancel
            </Button>
            <Button size="sm" type="submit" loading={saving}>
              Save price
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

export default function CustomerDrawer({ customer, open, onOpenChange, onChange, onEdit, onBlock, onDelete }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const since = useMemo(() => customer && formatDate(customer.createdAt), [customer]);
  if (!customer) return null;

  return (
    <>
      <Drawer
        open={open}
        onOpenChange={onOpenChange}
        title={customer.name}
        description={`Customer since ${since}`}
        footer={
          <>
            <DropdownMenu>
              <DropdownTrigger asChild>
                <Button variant="ghost" icon={MoreHorizontal} className="mr-auto">
                  More
                </Button>
              </DropdownTrigger>
              <DropdownContent align="start">
                <DropdownItem icon={Pencil} onSelect={() => onEdit(customer)}>
                  Edit details
                </DropdownItem>
                <DropdownItem icon={Ban} onSelect={() => onBlock(customer)}>
                  {customer.isBlocked ? "Unblock" : "Block"}
                </DropdownItem>
                <DropdownItem icon={Trash2} danger onSelect={() => setConfirmDelete(true)}>
                  Delete customer
                </DropdownItem>
              </DropdownContent>
            </DropdownMenu>
            {FEATURES.inbox ? (
              <>
                <Button as={Link} to={`/dashboard/orders?new=1&customer=${customer._id}`} variant="secondary" icon={Plus}>
                  New order
                </Button>
                <Button as={Link} to={`/dashboard/messages?customer=${customer._id}`} icon={MessageSquare}>
                  Message
                </Button>
              </>
            ) : (
              <>
                <Button as={Link} to={`/dashboard/udhaar/${customer._id}`} variant="secondary" icon={NotebookPen}>
                  Udhaar khata
                </Button>
                <Button as={Link} to="/dashboard/billing/sale" icon={Plus}>
                  New bill
                </Button>
              </>
            )}
          </>
        }
      >
        <div className="flex flex-col gap-6">
          <div className="flex items-center gap-4">
            <Avatar name={customer.name} size="lg" platform={customer.platform} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {FEATURES.inbox && <ChannelBadge platform={customer.platform} />}
                {customer.isBlocked && <Badge tone="danger">Blocked</Badge>}
              </div>
              <p className="mt-1 text-sm text-fg">{customer.phone || "No phone"}</p>
              {customer.email && <p className="truncate text-caption text-fg-muted">{customer.email}</p>}
            </div>
          </div>

          <dl className="grid grid-cols-3 gap-3">
            {[
              [FEATURES.inbox ? "Orders" : "Bills", customer.totalOrders || 0],
              ["Total spent", formatCurrency(customer.totalSpent)],
              FEATURES.inbox
                ? ["Last message", customer.lastMessageDate ? formatDate(customer.lastMessageDate, { day: "numeric", month: "short" }) : "—"]
                : ["Customer since", customer.createdAt ? formatDate(customer.createdAt, { day: "numeric", month: "short", year: "2-digit" }) : "—"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-line p-2.5">
                <dt className="text-xs text-fg-muted">{label}</dt>
                <dd className="truncate text-sm font-semibold tabular-nums text-fg">{value}</dd>
              </div>
            ))}
          </dl>

          <Tags customer={customer} onChange={onChange} />

          <CustomerPrices customer={customer} />

          <section>
            <SectionLabel className="mb-3">{FEATURES.inbox ? "Timeline" : "Bills"}</SectionLabel>
            <Timeline customerId={customer._id} />
          </section>

          <Notes customerId={customer._id} />
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${customer.name}?`}
        description="Their profile is removed. Past orders and messages stay in your records."
        confirmLabel="Delete customer"
        onConfirm={async () => {
          await onDelete(customer);
          setConfirmDelete(false);
        }}
      />
    </>
  );
}
