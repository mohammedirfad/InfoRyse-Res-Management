"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChefHat, Clock3, History, MapPin, Phone, RefreshCw, Search, Truck, Utensils, Wifi, WifiOff } from "lucide-react";
import { subscribeBrowserRealtime } from "@/lib/browserRealtime";

type KitchenOrder = {
  id: string;
  orderNumber: number;
  orderType: "DINE_IN" | "TAKEAWAY" | "DELIVERY";
  status: "NEW" | "ACCEPTED" | "PREPARING" | "READY" | "COMPLETED" | "CANCELLED";
  deliveryStatus: string | null;
  customerName: string | null;
  customerPhone: string | null;
  notes: string | null;
  totalCents: number;
  createdAt: string;
  table: { label: string } | null;
  items: { id: string; nameSnapshot: string; quantity: number; priceCentsSnapshot: number; cancelledQuantity: number }[];
  claimedBy: { id: string; name: string; claimedAt: string | null } | null;
  history: { status: string; changedAt: string; changedBy: string }[];
};

type OrderKind = "ALL" | "DINE_IN" | "TAKEAWAY" | "DELIVERY";
const kindLabels: Record<OrderKind, string> = { ALL: "All orders", DINE_IN: "Dine in", TAKEAWAY: "Takeaway", DELIVERY: "Home delivery" };
const nextStep: Record<string, { status: "ACCEPTED" | "PREPARING" | "READY"; label: string }> = {
  NEW: { status: "ACCEPTED", label: "Accept order" },
  ACCEPTED: { status: "PREPARING", label: "Start preparing" },
  PREPARING: { status: "READY", label: "Mark ready" },
};

function elapsed(date: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60_000));
  return minutes < 1 ? "Just arrived" : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export default function KitchenDisplayPage() {
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [history, setHistory] = useState<KitchenOrder[]>([]);
  const [kind, setKind] = useState<OrderKind>("ALL");
  const [search, setSearch] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const soundRef = useRef<AudioContext | null>(null);
  const knownOrders = useRef(new Set<string>());
  const loadSequence = useRef(0);
  const loadRef = useRef<(quiet?: boolean) => Promise<void>>(async () => {});
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => { setPage(1); }, [kind, debouncedSearch, showHistory]);

  const load = useCallback(async (quiet = false) => {
    const sequence = ++loadSequence.current;
    if (!quiet) setLoading(true);
    try {
      const params = new URLSearchParams({ type: kind, q: debouncedSearch, view: showHistory ? "history" : "active", page: String(page) });
      const response = await fetch(`/api/kitchen/orders?${params}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load kitchen orders.");
      if (sequence !== loadSequence.current) return;
      const incoming = (body.orders ?? []) as KitchenOrder[];
      setTotalPages(Math.max(1, Number(body.totalPages) || 1));
      if (!showHistory) {
        const arrivals = incoming.filter((order) => !knownOrders.current.has(order.id));
        if (knownOrders.current.size && arrivals.length) {
          try {
            const context = soundRef.current ?? new AudioContext();
            soundRef.current = context;
            if (context.state === "suspended") void context.resume();
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.frequency.value = 880;
            gain.gain.setValueAtTime(0.08, context.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.35);
            oscillator.connect(gain).connect(context.destination);
            oscillator.start();
            oscillator.stop(context.currentTime + 0.35);
          } catch { /* Browser audio may require a user gesture. */ }
        }
        knownOrders.current = new Set(incoming.map((order) => order.id));
        setOrders(incoming);
      } else setHistory(incoming);
      setError("");
      setLastUpdated(new Date());
    } catch (cause) {
      if (sequence !== loadSequence.current) return;
      setError(cause instanceof Error ? cause.message : "Could not load kitchen orders.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [kind, debouncedSearch, showHistory, page]);

  useEffect(() => { loadRef.current = load; }, [load]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let stop: (() => void) | null = null;
    let active = true;
    void subscribeBrowserRealtime({ scope: "restaurant" }, (event) => {
      if (["order_created", "order_updated"].includes(event.type)) void loadRef.current(true);
    }, setConnected).then((unsubscribe) => {
      if (!active) unsubscribe?.(); else stop = unsubscribe;
    });
    const poll = window.setInterval(() => { if (document.visibilityState === "visible") void loadRef.current(true); }, 20_000);
    const focus = () => { if (document.visibilityState === "visible") void loadRef.current(true); };
    document.addEventListener("visibilitychange", focus);
    return () => { active = false; stop?.(); window.clearInterval(poll); document.removeEventListener("visibilitychange", focus); };
  }, []);

  const activeOrders = useMemo(() => orders.filter((order) => order.status !== "READY"), [orders]);
  const readyOrders = useMemo(() => orders.filter((order) => order.status === "READY"), [orders]);

  const updateStatus = async (order: KitchenOrder) => {
    const next = nextStep[order.status];
    if (!next) return;
    setBusy(order.id);
    setError("");
    try {
      const response = await fetch(`/api/kitchen/orders/${order.id}/status`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: next.status }), signal: AbortSignal.timeout(12_000),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not update order status.");
      await load(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update order status.");
      await load(true);
    } finally { setBusy(null); }
  };

  const renderCard = (order: KitchenOrder, archived = false) => {
    const action = nextStep[order.status];
    const orderLabel = order.orderType === "DINE_IN" ? order.table?.label || "Dine in" : order.orderType === "TAKEAWAY" ? "Takeaway" : "Home delivery";
    return <article key={order.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-lg font-black text-slate-950">#{order.orderNumber}</span><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${order.status === "READY" ? "bg-emerald-100 text-emerald-800" : order.status === "PREPARING" ? "bg-amber-100 text-amber-900" : "bg-sky-100 text-sky-900"}`}>{order.status.replaceAll("_", " ")}</span></div><p className="mt-1 flex items-center gap-1 text-xs font-semibold text-slate-500"><Clock3 size={13} />{elapsed(order.createdAt)} <span className="px-1">·</span>{new Date(order.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p></div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 py-2 text-xs font-bold text-slate-700">{order.orderType === "DELIVERY" ? <Truck size={14} /> : <Utensils size={14} />}{orderLabel}</span>
      </header>
      <div className="grid gap-4 p-4 sm:grid-cols-[1fr_auto]">
        <div>
          {(order.customerName || order.customerPhone) && <p className="mb-2 text-sm font-semibold text-slate-700">{order.customerName || "Customer"}{order.customerPhone && <a className="ml-2 inline-flex items-center gap-1 text-emerald-800" href={`tel:${order.customerPhone}`}><Phone size={13} />{order.customerPhone}</a>}</p>}
          <ul className="space-y-2">{order.items.filter((item) => item.quantity > item.cancelledQuantity).map((item) => <li key={item.id} className="flex justify-between gap-3 text-sm"><span className="font-semibold text-slate-900">{item.quantity - item.cancelledQuantity} × {item.nameSnapshot}</span><span className="shrink-0 text-slate-500">₹{Math.round(item.priceCentsSnapshot / 100)}</span></li>)}</ul>
          {order.notes && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950"><strong>Kitchen note:</strong> {order.notes}</p>}
          {order.claimedBy && <p className="mt-3 text-xs text-slate-500">Taken by <strong className="text-slate-700">{order.claimedBy.name}</strong>{order.claimedBy.claimedAt ? ` · ${new Date(order.claimedBy.claimedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}</p>}
        </div>
        <div className="flex min-w-36 flex-col items-stretch justify-between gap-3 sm:items-end">
          <p className="text-lg font-black text-slate-950">₹{(order.totalCents / 100).toFixed(2)}</p>
          {action && !archived && <button disabled={busy === order.id} onClick={() => void updateStatus(order)} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-950 px-4 py-3 text-sm font-black text-white transition hover:bg-emerald-800 disabled:cursor-wait disabled:opacity-60">{busy === order.id ? <RefreshCw size={16} className="animate-spin" /> : <Check size={16} />}{action.label}</button>}
        </div>
      </div>
      {archived && order.history.length > 0 && <details className="border-t border-slate-100 px-4 py-3"><summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-bold text-slate-600"><History size={14} />Status history</summary><ol className="mt-3 space-y-2">{order.history.map((entry, index) => <li key={`${entry.changedAt}-${index}`} className="flex flex-wrap justify-between gap-2 text-xs text-slate-600"><span><strong className="text-slate-800">{entry.status.replaceAll("_", " ")}</strong> · {entry.changedBy}</span><time>{new Date(entry.changedAt).toLocaleString()}</time></li>)}</ol></details>}
    </article>;
  };

  return <main className="min-h-screen bg-slate-100 text-slate-900">
    <header className="sticky top-0 z-20 border-b border-emerald-900 bg-emerald-950 text-white shadow-lg">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-xl bg-amber-400 text-emerald-950"><ChefHat size={24} /></span><div><p className="text-[10px] font-black uppercase tracking-[.2em] text-amber-300">Kitchen display</p><h1 className="text-lg font-black sm:text-xl">Kitchen orders</h1></div><span className={`ml-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${connected ? "bg-emerald-800 text-emerald-100" : "bg-white/10 text-white/80"}`}>{connected ? <Wifi size={13} /> : <WifiOff size={13} />}{connected ? "Live" : "Reconnecting"}</span></div>
        <div className="flex items-center gap-3 text-xs text-emerald-100"><span className="hidden sm:block">{lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Connecting…"}</span><button onClick={() => void load()} aria-label="Refresh orders" className="grid h-10 w-10 place-items-center rounded-xl border border-white/20 hover:bg-white/10"><RefreshCw size={17} className={loading ? "animate-spin" : ""} /></button><form action="/api/auth/logout" method="POST"><button className="rounded-xl border border-white/20 px-3 py-2 font-bold hover:bg-white/10">Sign out</button></form></div>
      </div>
    </header>
    <section className="mx-auto max-w-[1600px] space-y-5 px-4 py-5 sm:px-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="flex flex-wrap gap-2">{(Object.keys(kindLabels) as OrderKind[]).map((key) => <button key={key} onClick={() => setKind(key)} className={`rounded-xl px-4 py-2.5 text-sm font-bold transition ${kind === key ? "bg-emerald-950 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>{kindLabels[key]}</button>)}</div>
          <label className="flex min-h-11 min-w-64 items-center gap-2 rounded-xl border border-slate-200 px-3 text-slate-400 lg:w-80"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Order, guest, dish or table" className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400" /></label>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1"><button onClick={() => setShowHistory(false)} className={`rounded-lg px-3 py-2 text-sm font-bold ${!showHistory ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>Active orders <span className="ml-1 text-xs">{orders.length}</span></button><button onClick={() => setShowHistory(true)} className={`rounded-lg px-3 py-2 text-sm font-bold ${showHistory ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}>Recent history</button></div>
          {!showHistory && <div className="flex gap-2 text-xs font-bold"><span className="rounded-full bg-slate-100 px-3 py-2">In progress {activeOrders.length}</span><span className="rounded-full bg-emerald-100 px-3 py-2 text-emerald-900">Ready {readyOrders.length}</span></div>}
        </div>
      </div>
      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{error}</div>}
      {loading && !orders.length && !history.length ? <div className="grid min-h-64 place-items-center rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-500"><span className="flex items-center gap-2"><RefreshCw size={17} className="animate-spin" />Loading kitchen orders…</span></div> : showHistory ? <div className="grid gap-4 xl:grid-cols-2">{history.map((order) => renderCard(order, true))}{!history.length && <EmptyBoard text="No recent completed orders." />}</div> : <div className="grid items-start gap-5 xl:grid-cols-2">
        <section className="space-y-3"><div className="flex items-center justify-between px-1"><h2 className="text-base font-black">In progress</h2><span className="text-xs font-semibold text-slate-500">Accept → Preparing</span></div>{activeOrders.map((order) => renderCard(order))}{!activeOrders.length && <EmptyBoard text="No orders waiting in the kitchen." />}</section>
        <section className="space-y-3"><div className="flex items-center justify-between px-1"><h2 className="text-base font-black">Ready for pickup / service</h2><span className="text-xs font-semibold text-slate-500">Admin or dispatch team completes handoff</span></div>{readyOrders.map((order) => renderCard(order))}{!readyOrders.length && <EmptyBoard text="Ready orders will appear here." />}</section>
      </div>}
      {totalPages > 1 && <nav aria-label="Kitchen order pages" className="flex items-center justify-center gap-3"><button disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold disabled:opacity-40">Previous</button><span className="text-sm font-semibold text-slate-600">Page {page} of {totalPages}</span><button disabled={page >= totalPages} onClick={() => setPage((value) => Math.min(totalPages, value + 1))} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold disabled:opacity-40">Next</button></nav>}
      <p className="flex items-center justify-center gap-2 pb-4 text-center text-xs text-slate-500"><MapPin size={13} />Orders are separated by service type. Delivery orders appear after restaurant confirmation.</p>
    </section>
  </main>;
}

function EmptyBoard({ text }: { text: string }) {
  return <div className="grid min-h-40 place-items-center rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 text-center text-sm font-medium text-slate-500">{text}</div>;
}
