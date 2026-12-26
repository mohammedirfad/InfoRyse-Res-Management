"use client";

import { watchAdminChanges } from "@/lib/adminRefresh";
import { fetchJsonCached } from "@/lib/cachedFetch";
import { useRef, useCallback, useEffect, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Clock3, MapPin, PackageCheck, Phone, RefreshCw, Search, Truck, X } from "lucide-react";

type DeliveryOrder = {
  id: string; orderNumber: number; customerName: string | null; customerPhone: string | null;
  deliveryAddress: string | null; deliveryLatitude: number | null; deliveryLongitude: number | null;
  deliveryStatus: string | null; status: string; totalCents: number; createdAt: string;
  items: { nameSnapshot: string; quantity: number; priceCentsSnapshot: number }[];
  bill: { id: string; billNumber: number; totalCents: number; paymentStatus: string; shareToken: string | null } | null;
};
type DeliveryFilter = "ALL" | "AWAITING_CONFIRMATION" | "CONFIRMED" | "PREPARING" | "READY" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
const FILTERS: { id: DeliveryFilter; label: string }[] = [
  { id: "ALL", label: "All" }, { id: "AWAITING_CONFIRMATION", label: "Needs confirmation" },
  { id: "CONFIRMED", label: "Confirmed" }, { id: "PREPARING", label: "Preparing" },
  { id: "READY", label: "Ready" }, { id: "OUT_FOR_DELIVERY", label: "On the way" },
  { id: "DELIVERED", label: "Delivered" }, { id: "CANCELLED", label: "Cancelled" },
];
const money = (cents: number) => `₹${(cents / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const centsFromRupees = (value: string) => { const amount = Number(value); return Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100)) : 0; };
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const pillClass = (status: string) => status === "DELIVERED" || status === "COMPLETED" ? "bg-emerald-50 text-emerald-800" : status === "CANCELLED" ? "bg-rose-50 text-rose-700" : status === "AWAITING_CONFIRMATION" || status === "NEW" ? "bg-amber-50 text-amber-800" : "bg-sky-50 text-sky-800";

export default function DeliveriesPage() {
  const [orders, setOrders] = useState<DeliveryOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<DeliveryFilter>("ALL");
  const [view, setView] = useState<"active" | "history">("active");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [billTarget, setBillTarget] = useState<DeliveryOrder | null>(null);
  const [deliveryCharge, setDeliveryCharge] = useState("0");
  const [packagingCharge, setPackagingCharge] = useState("0");
  const [generatingBill, setGeneratingBill] = useState(false);
  const [billError, setBillError] = useState("");
  const [billNotice, setBillNotice] = useState("");

  useEffect(() => { const timer = window.setTimeout(() => { setSearch(query.trim()); setPage(1); }, 300); return () => window.clearTimeout(timer); }, [query]);

  const sequence = useRef(0);
  const load = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const params = new URLSearchParams({ page: String(page), filter, view });
      if (search) params.set("q", search);
      const url = `/api/admin/deliveries?${params}`;
      const data = await fetchJsonCached<{ orders: DeliveryOrder[]; total: number; totalPages: number }>(`admin:${url}`, url);
      if (request !== sequence.current) return;
      setOrders(data.orders ?? []); setTotal(data.total ?? 0); setTotalPages(data.totalPages ?? 1); setError("");
    } catch (reason) { if (request === sequence.current) setError(reason instanceof Error ? reason.message : "Could not load deliveries."); }
    finally { if (request === sequence.current) setLoading(false); }
  }, [page, filter, view, search]);

  useEffect(() => watchAdminChanges(load, ({ type, data }) =>
    (data?.order?.orderType ?? data?.orderType) === "DELIVERY" ||
    (type === "bill_updated" && !data?.tableId), 15_000, true), [load]);

  async function advance(order: DeliveryOrder, action: string) {
    setBusyId(order.id); setError("");
    try {
      const isDelivery = ["CONFIRMED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"].includes(action);
      const response = await fetch(isDelivery ? `/api/admin/deliveries/${order.id}/status` : `/api/admin/orders/${order.id}/status`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isDelivery ? { deliveryStatus: action } : { status: action }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update delivery status.");
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update delivery status."); await load(); }
    finally { setBusyId(""); }
  }

  function next(order: DeliveryOrder) {
    if (order.deliveryStatus === "AWAITING_CONFIRMATION") return { action: "CONFIRMED", label: "Confirm order" };
    if (order.status === "ACCEPTED") return { action: "PREPARING", label: "Start preparing" };
    if (order.status === "PREPARING") return { action: "READY", label: "Mark ready" };
    if (order.status === "READY" && order.deliveryStatus === "CONFIRMED") return { action: "OUT_FOR_DELIVERY", label: "Send for delivery" };
    if (order.deliveryStatus === "OUT_FOR_DELIVERY") return { action: "DELIVERED", label: "Confirm delivery" };
    return null;
  }

  function openBillForm(order: DeliveryOrder) {
    setBillTarget(order); setDeliveryCharge("0"); setPackagingCharge("0"); setBillError("");
  }

  async function generateBill(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!billTarget) return;
    setGeneratingBill(true); setBillError(""); setBillNotice("");
    try {
      const response = await fetch(`/api/admin/deliveries/${billTarget.id}/bill`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryChargeCents: centsFromRupees(deliveryCharge), packagingChargeCents: centsFromRupees(packagingCharge) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not generate delivery bill.");
      setBillNotice(`Bill #${data.bill.billNumber} generated · ${money(data.bill.totalCents)} total, including configured tax.`);
      setBillTarget(null);
      await load();
    } catch (reason) { setBillError(reason instanceof Error ? reason.message : "Could not generate delivery bill."); }
    finally { setGeneratingBill(false); }
  }

  return <div className="min-h-screen bg-[#f4f7f5]">
    <header className="relative overflow-hidden bg-[#10281d] px-5 py-7 text-white sm:px-8"><div className="absolute -right-12 -top-24 h-72 w-72 rounded-full bg-emerald-400/10 blur-3xl" /><div className="relative mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-4"><div className="rounded-2xl bg-amber-300 p-3 text-[#10281d]"><Truck size={25} /></div><div><p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-200">Order operations</p><h1 className="mt-1 text-2xl font-black">Home deliveries</h1><p className="mt-1 text-sm text-white/65">Review customer details, update the kitchen, and dispatch orders.</p></div></div>
      <button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-sm font-bold hover:bg-white/10"><RefreshCw size={15} />Refresh</button>
    </div></header>
    <main className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
      <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div className="inline-flex rounded-xl bg-slate-100 p-1"><button onClick={() => { setView("active"); setPage(1); }} className={`rounded-lg px-4 py-2 text-sm font-bold ${view === "active" ? "bg-white text-[#132A1E] shadow-sm" : "text-slate-500"}`}>Active orders</button><button onClick={() => { setView("history"); setPage(1); }} className={`rounded-lg px-4 py-2 text-sm font-bold ${view === "history" ? "bg-white text-[#132A1E] shadow-sm" : "text-slate-500"}`}>Recent history</button></div><span className="text-sm text-slate-500">{total} {view === "active" ? "active" : "recent"} order{total === 1 ? "" : "s"}</span></div>
        <label className="mt-4 flex items-center gap-3 rounded-xl border border-slate-200 px-4 py-3 focus-within:border-emerald-700"><Search size={18} className="shrink-0 text-slate-400" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search order number, customer, phone or address" className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400" /></label>
        <div className="mt-4 flex gap-2 overflow-x-auto pb-1">{FILTERS.filter((item) => view === "active" ? !["DELIVERED", "CANCELLED"].includes(item.id) : ["ALL", "DELIVERED", "CANCELLED"].includes(item.id)).map((item) => <button key={item.id} onClick={() => { setFilter(item.id); setPage(1); }} className={`shrink-0 rounded-full px-3.5 py-2 text-xs font-bold transition-colors ${filter === item.id ? "bg-[#132A1E] text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{item.label}</button>)}</div>
      </section>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {billNotice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900">{billNotice}</div>}
      {!loading && orders.length === 0 && <div className="rounded-2xl bg-white p-12 text-center shadow-sm ring-1 ring-black/5"><PackageCheck className="mx-auto h-10 w-10 text-slate-300" /><h2 className="mt-3 font-bold text-slate-800">No matching delivery orders</h2><p className="mt-1 text-sm text-slate-500">Try another status or search term.</p></div>}
      {orders.map((order) => {
        const action = next(order);
        const billStep = order.status === "READY" && order.deliveryStatus === "CONFIRMED";
        const terminal = order.status === "CANCELLED" || order.deliveryStatus === "DELIVERED" || order.deliveryStatus === "CANCELLED";
        const locationHref = order.deliveryLatitude !== null && order.deliveryLongitude !== null ? `https://www.google.com/maps/search/?api=1&query=${order.deliveryLatitude},${order.deliveryLongitude}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.deliveryAddress ?? "")}`;
        const visibleStatus = order.deliveryStatus === "AWAITING_CONFIRMATION" ? order.deliveryStatus : order.deliveryStatus === "OUT_FOR_DELIVERY" || order.deliveryStatus === "DELIVERED" || order.deliveryStatus === "CANCELLED" ? order.deliveryStatus : order.status;
        return <article key={order.id} className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-6"><div><div className="flex flex-wrap items-center gap-2"><span className="rounded-lg bg-[#132A1E] px-2.5 py-1 text-sm font-black text-white">#{order.orderNumber}</span><h2 className="text-lg font-black text-slate-900">{order.customerName || "Customer"}</h2><span className={`rounded-full px-3 py-1 text-xs font-bold ${pillClass(visibleStatus)}`}>{visibleStatus.replaceAll("_", " ")}</span></div><p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500"><Clock3 size={13} />{dateTime.format(new Date(order.createdAt))}</p></div><div className="text-right"><p className="text-xl font-black text-[#132A1E]">{money(order.bill?.totalCents ?? order.totalCents)}</p><span className="text-xs font-semibold text-slate-500">Cash on delivery</span></div></div>
          <div className="grid gap-5 p-4 sm:grid-cols-[1fr_1.2fr] sm:p-6"><div><h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Order summary</h3><ul className="mt-2 space-y-2">{order.items.map((item, index) => <li key={`${item.nameSnapshot}-${index}`} className="flex justify-between gap-3 text-sm"><span className="text-slate-700">{item.quantity} × {item.nameSnapshot}</span><span className="shrink-0 font-semibold text-slate-900">{money(item.quantity * item.priceCentsSnapshot)}</span></li>)}</ul><div className="mt-4 flex flex-wrap gap-2">{order.customerPhone && <a href={`tel:${order.customerPhone}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700"><Phone size={14} />Call guest</a>}{(order.deliveryAddress || (order.deliveryLatitude !== null && order.deliveryLongitude !== null)) && <a href={locationHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700"><MapPin size={14} />Open map</a>}</div></div>
            <div className="rounded-xl bg-slate-50 p-4"><h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">Deliver to</h3><p className="mt-2 whitespace-pre-wrap text-sm font-medium text-slate-800">{order.deliveryAddress || "No address provided"}</p>{order.deliveryLatitude !== null && order.deliveryLongitude !== null && <p className="mt-2 font-mono text-xs text-emerald-800">{order.deliveryLatitude.toFixed(6)}, {order.deliveryLongitude.toFixed(6)}</p>}<p className="mt-3 text-xs text-slate-500">Kitchen: <strong>{order.status.replaceAll("_", " ")}</strong> · Delivery: <strong>{(order.deliveryStatus ?? "PENDING").replaceAll("_", " ")}</strong></p>
              <div className="mt-4 flex flex-wrap gap-2">
                {billStep && !order.bill && <button onClick={() => openBillForm(order)} className="inline-flex items-center gap-2 rounded-xl bg-amber-300 px-4 py-2.5 text-sm font-black text-[#132A1E] shadow-sm transition hover:bg-amber-200"><Check size={16} />Generate bill</button>}
                {order.bill?.shareToken && <a href={`/bill/${encodeURIComponent(order.bill.shareToken)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-white px-4 py-2.5 text-sm font-bold text-emerald-900 hover:bg-emerald-50">Bill #{order.bill.billNumber} · {money(order.bill.totalCents)} · View / print</a>}
                {!terminal && action && (!billStep || Boolean(order.bill)) && <button disabled={busyId === order.id} onClick={() => void advance(order, action.action)} className="inline-flex items-center gap-2 rounded-xl bg-[#132A1E] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"><Check size={16} />{busyId === order.id ? "Saving…" : action.label}</button>}
                {!terminal && order.deliveryStatus !== "OUT_FOR_DELIVERY" && <button disabled={busyId === order.id} onClick={() => void advance(order, "CANCELLED")} className="inline-flex items-center gap-1 rounded-xl border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 disabled:opacity-50"><X size={15} />Cancel</button>}
              </div>
            </div>
          </div>
        </article>;
      })}
      {loading && orders.length === 0 && <p className="py-10 text-center text-sm text-slate-500">Loading delivery orders…</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-black/5"><p className="text-sm text-slate-500">Showing {orders.length ? (page - 1) * 20 + 1 : 0}–{(page - 1) * 20 + orders.length} of {total}</p><div className="flex items-center gap-2"><button disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-40"><ChevronLeft size={16} />Previous</button><span className="px-2 text-sm font-bold text-slate-700">Page {page} of {totalPages}</span><button disabled={page >= totalPages || loading} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-40">Next<ChevronRight size={16} /></button></div></div>
      {billTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget && !generatingBill) setBillTarget(null); }}>
        <form onSubmit={generateBill} className="w-full max-w-lg rounded-3xl bg-white p-5 shadow-2xl sm:p-7">
          <div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-700">Delivery bill · order #{billTarget.orderNumber}</p><h2 className="mt-1 text-xl font-black text-[#132A1E]">Review charges</h2><p className="mt-1 text-sm text-slate-500">GST and any configured taxes are calculated from the restaurant settings.</p></div><button type="button" disabled={generatingBill} onClick={() => setBillTarget(null)} aria-label="Close bill form" className="rounded-xl border p-2 text-slate-500 disabled:opacity-40"><X size={18} /></button></div>
          <div className="mt-5 space-y-3"><label className="block text-sm font-semibold text-slate-700">Delivery charge <span className="font-normal text-slate-400">(optional)</span><div className="mt-1 flex items-center rounded-xl border border-slate-200 px-3"><span className="text-slate-400">₹</span><input type="number" min="0" max="100000" step="0.01" value={deliveryCharge} onChange={(event) => setDeliveryCharge(event.target.value)} className="w-full bg-transparent px-2 py-3 outline-none" /></div></label>
            <label className="block text-sm font-semibold text-slate-700">Packaging / container charge <span className="font-normal text-slate-400">(optional)</span><div className="mt-1 flex items-center rounded-xl border border-slate-200 px-3"><span className="text-slate-400">₹</span><input type="number" min="0" max="100000" step="0.01" value={packagingCharge} onChange={(event) => setPackagingCharge(event.target.value)} className="w-full bg-transparent px-2 py-3 outline-none" /></div></label>
          </div>
          <div className="mt-5 space-y-2 rounded-2xl bg-slate-50 p-4 text-sm"><p className="flex justify-between text-slate-600"><span>Order amount after discount</span><span>{money(billTarget.totalCents)}</span></p><p className="flex justify-between text-slate-600"><span>Additional charges</span><span>{money(centsFromRupees(deliveryCharge) + centsFromRupees(packagingCharge))}</span></p><p className="border-t pt-2 text-xs text-slate-500">Tax will be added using the active GST and additional tax settings. The exact grand total appears on the saved bill.</p></div>
          {billError && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{billError}</p>}
          <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" disabled={generatingBill} onClick={() => setBillTarget(null)} className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-600 disabled:opacity-50">Cancel</button><button type="submit" disabled={generatingBill} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#132A1E] px-5 py-3 text-sm font-black text-white disabled:opacity-50"><Check size={16} />{generatingBill ? "Generating bill…" : "Generate and save bill"}</button></div>
        </form>
      </div>}
    </main>
  </div>;
}
