"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, Check, ChefHat, Clock3, History, MapPin, Phone, Printer, RefreshCw, Search, Truck, Utensils, Wifi, WifiOff, X } from "lucide-react";
import { subscribeBrowserRealtime } from "@/lib/browserRealtime";
import VeerPrinterSetupButton from "@/components/VeerPrinterSetupButton";
import { printKotTicket } from "@/lib/kotPrint";

type KitchenOrder = {
  id: string;
  orderNumber: number;
  counterRevision?: number;
  updatedAt?: string;
  orderType: "DINE_IN" | "TAKEAWAY" | "COUNTER" | "DELIVERY";
  status: "NEW" | "ACCEPTED" | "PREPARING" | "READY" | "COMPLETED" | "CANCELLED";
  deliveryStatus: string | null;
  customerName: string | null;
  customerPhone: string | null;
  notes: string | null;
  createdAt: string;
  table: { label: string } | null;
  items: { id: string; nameSnapshot: string; quantity: number; priceCentsSnapshot: number; cancelledQuantity: number }[];
  claimedBy: { id: string; name: string; claimedAt: string | null } | null;
  history: { status: string; changedAt: string; changedBy: string }[];
};

type OrderKind = "ALL" | "DINE_IN" | "TAKEAWAY" | "COUNTER" | "DELIVERY";
type KitchenRestaurant = { name: string; location: string | null; contactPhone: string | null };
const kindLabels: Record<OrderKind, string> = { ALL: "All orders", DINE_IN: "Dine in", TAKEAWAY: "Takeaway", COUNTER: "Counter", DELIVERY: "Home delivery" };
const nextStep: Record<string, { status: "ACCEPTED" | "PREPARING" | "READY"; label: string }> = {
  NEW: { status: "ACCEPTED", label: "Accept order" },
  ACCEPTED: { status: "PREPARING", label: "Start preparing" },
  PREPARING: { status: "READY", label: "Mark ready" },
};

function elapsed(date: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60_000));
  if (minutes < 1) return "Just arrived";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ${minutes % 60}m` : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

const STALE_ORDER_MS = 2 * 60 * 60 * 1000;
function isStaleOrder(order: KitchenOrder) {
  return Date.now() - new Date(order.createdAt).getTime() >= STALE_ORDER_MS;
}

function playKitchenChime(context: AudioContext) {
  if (context.state !== "running") return;
  const start = context.currentTime;
  [880, 1174].forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const at = start + index * 0.16;
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.12, at + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.42);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.44);
  });
}

export default function KitchenDisplayPage() {
  const [orders, setOrders] = useState<KitchenOrder[]>([]);
  const [restaurant, setRestaurant] = useState<KitchenRestaurant | null>(null);
  const [history, setHistory] = useState<KitchenOrder[]>([]);
  const [kind, setKind] = useState<OrderKind>("ALL");
  const [search, setSearch] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [error, setError] = useState("");
  const [arrivals, setArrivals] = useState<{ id: string; orderNumber: number; label: string }[]>([]);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const soundRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(false);
  const knownOrders = useRef(new Set<string>());
  const alertedOrderIds = useRef(new Set<string>());
  const ordersRef = useRef<KitchenOrder[]>([]);
  const scrollSentinelRef = useRef<HTMLDivElement | null>(null);
  const queryKeyRef = useRef("");
  const lastLoadAt = useRef(0);
  const snapshotAt = useRef(0);
  const pendingLoad = useRef<Set<string> | null>(null);
  const loadSequence = useRef(0);
  const loadRef = useRef<(quiet?: boolean, cursor?: string | null, append?: boolean) => Promise<void>>(async () => {});
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => { soundEnabledRef.current = soundEnabled; }, [soundEnabled]);
  useEffect(() => { ordersRef.current = orders; }, [orders]);
  useEffect(() => {
    queryKeyRef.current = `${kind}|${debouncedSearch}|${showHistory ? "history" : "active"}`;
    snapshotAt.current = 0;
    setNextCursor(null);
    setHasMore(false);
  }, [kind, debouncedSearch, showHistory]);

  const announceOrder = useCallback((orderId: string, orderNumber: number, label: string, revision = 0) => {
    const key = orderId + "/" + revision;
    if (alertedOrderIds.current.has(key)) return;
    alertedOrderIds.current.add(key);
    if (alertedOrderIds.current.size > 500) alertedOrderIds.current.delete(alertedOrderIds.current.values().next().value!);
    setArrivals((current) => [...current.filter((item) => item.id !== orderId), { id: orderId, orderNumber, label }].slice(-5));
    if (soundEnabledRef.current && soundRef.current) {
      if (soundRef.current.state === "running") playKitchenChime(soundRef.current);
      else void soundRef.current.resume().then(() => playKitchenChime(soundRef.current!)).catch(() => {});
    }
    if (document.visibilityState === "hidden" && typeof Notification !== "undefined" && Notification.permission === "granted") {
      new Notification(`${revision ? "Updated" : "New"} kitchen order #${orderNumber}`, { body: label, icon: "/icon.svg", tag: `kitchen-order-${orderId}` });
    }
  }, []);

  const load = useCallback(async (quiet = false, cursor: string | null = null, append = false) => {
    const sequence = ++loadSequence.current;
    const liveChanges = new Set<string>();
    pendingLoad.current = liveChanges;
    if (append) setLoadingMore(true);
    else if (!quiet) setLoading(true);
    try {
      const params = new URLSearchParams({ type: kind, q: debouncedSearch, view: showHistory ? "history" : "active" });
      if (cursor) params.set("cursor", cursor);
      if (quiet && !append && snapshotAt.current && ordersRef.current.some(row => row.orderType === "COUNTER")) {
        params.set("counterSince", String(snapshotAt.current));
      }
      const response = await fetch(`/api/kitchen/orders?${params}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load kitchen orders.");
      if (sequence !== loadSequence.current) return;
      if (body.restaurant?.name) setRestaurant(body.restaurant as KitchenRestaurant);
      const incoming = [...(body.orders ?? []), ...(body.counterChanges ?? [])] as KitchenOrder[];
      setHasMore(Boolean(body.hasMore));
      if (append || !quiet || ordersRef.current.length <= 20) setNextCursor(body.nextCursor ?? null);
      if (!showHistory) {
        if (!append) snapshotAt.current = body.snapshotAt ?? 0;
        const previousLoadAt = lastLoadAt.current;
        const arrivals = append ? [] : incoming.filter((order) => !knownOrders.current.has(order.id)
          && previousLoadAt > 0 && new Date(order.createdAt).getTime() >= previousLoadAt - 1500
          && !(order.orderType === "DELIVERY" && order.deliveryStatus !== "CONFIRMED"));
        for (const order of arrivals) announceOrder(order.id, order.orderNumber, order.orderType === "DELIVERY" ? "Home delivery" : order.orderType === "COUNTER" ? "Counter · Paid" : order.orderType === "TAKEAWAY" ? "Takeaway" : order.table?.label || "Dine in");
        for (const ticket of incoming) {
          const local = ordersRef.current.find(row => row.id === ticket.id);
          if (local && (ticket.counterRevision ?? 0) > (local.counterRevision ?? 0)) {
            announceOrder(ticket.id, ticket.orderNumber, "Counter · Items updated", ticket.counterRevision);
          }
        }
        knownOrders.current = new Set([...knownOrders.current, ...incoming.map((order) => order.id)]);
        setOrders((current) => {
          // A snapshot requested before a live event must not undo it or resurrect a closed KOT.
          const retained = append || quiet ? current : current.filter(row => liveChanges.has(row.id));
          const combined = new Map(retained.map(row => [row.id, row]));
          for (const id of body.closedCounterIds ?? []) combined.delete(id);
          for (const ticket of incoming) {
            if (liveChanges.has(ticket.id)) continue;
            const local = combined.get(ticket.id);
            if ((local?.counterRevision ?? 0) > (ticket.counterRevision ?? 0)) continue;
            if (local?.updatedAt && ticket.updatedAt && local.updatedAt > ticket.updatedAt) continue;
            combined.set(ticket.id, ticket);
          }
          return [...combined.values()].sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime() || right.id.localeCompare(left.id));
        });
      } else setHistory((current) => {
        if (!append) return incoming;
        const combined = new Map(current.map((order) => [order.id, order]));
        incoming.forEach((order) => combined.set(order.id, order));
        return [...combined.values()];
      });
      lastLoadAt.current = Date.now();
      setError("");
      setLastUpdated(new Date());
    } catch (cause) {
      if (sequence !== loadSequence.current) return;
      setError(cause instanceof Error ? cause.message : "Could not load kitchen orders.");
    } finally {
      if (sequence === loadSequence.current) {
        pendingLoad.current = null;
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [kind, debouncedSearch, showHistory, announceOrder]);

  useEffect(() => { loadRef.current = load; }, [load]);

  useEffect(() => {
    const element = scrollSentinelRef.current;
    if (!element || !hasMore || loadingMore || loading) return;
    const observedQueryKey = `${kind}|${debouncedSearch}|${showHistory ? "history" : "active"}`;
    const observer = new IntersectionObserver((entries) => {
      if (queryKeyRef.current === observedQueryKey && entries.some((entry) => entry.isIntersecting) && nextCursor) {
        void loadRef.current(true, nextCursor, true);
      }
    }, { rootMargin: "320px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [kind, debouncedSearch, showHistory, hasMore, loadingMore, loading, nextCursor]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    let stop: (() => void) | null = null;
    let active = true;
    void subscribeBrowserRealtime({ scope: "restaurant" }, (event) => {
      const data = event.data ?? {};
      const order = data.order ?? data;
      if ((event.type === "order_created" || data.itemsChanged) &&
          order.orderType === "COUNTER" && order.id && Array.isArray(order.items)) {
        const revision = order.counterRevision ?? 0;
        const existing = ordersRef.current.find(ticket => ticket.id === order.id);
        if (existing && (existing.counterRevision ?? 0) > revision) return;
        announceOrder(order.id, order.orderNumber, revision ? "Counter · Items updated" : "Counter · Paid", revision);
        if (["ALL||active", "COUNTER||active"].includes(queryKeyRef.current)) {
          // Render the committed ticket immediately, even during a slow refresh.
          pendingLoad.current?.add(order.id);
          knownOrders.current.add(order.id);
          setOrders(current => {
            const old = current.find(ticket => ticket.id === order.id);
            if (old && ((old.counterRevision ?? 0) > revision ||
                (old.updatedAt && old.updatedAt > order.updatedAt))) return current;
            const ticket: KitchenOrder = {
              table: null, deliveryStatus: null, customerPhone: null, history: [], claimedBy: null,
              ...old, ...order,
            } as KitchenOrder;
            return [ticket, ...current.filter(row => row.id !== ticket.id)];
          });
          setLoading(false);
          setLastUpdated(new Date());
          setError("");
          return;
        }
      }
      if (event.type === "order_created" && order.id && order.orderNumber
        && !(order.orderType === "DELIVERY" && order.deliveryStatus !== "CONFIRMED")) {
        const label = order.orderType === "DELIVERY" ? "Home delivery" : order.orderType === "COUNTER" ? "Counter · Paid" : order.orderType === "TAKEAWAY" ? "Takeaway" : order.table?.label || "Dine in";
        announceOrder(order.id, Number(order.orderNumber), label);
      }
      if (event.type === "order_updated" && data.orderId && data.orderType === "DELIVERY" && data.deliveryStatus === "CONFIRMED") {
        announceOrder(data.orderId, Number(data.orderNumber), "Confirmed home delivery");
      }
      if (event.type === "order_updated" && data.orderId) {
        if (data.orderType === "COUNTER" && data.counterRevision !== undefined) {
          const local = ordersRef.current.find(ticket => ticket.id === data.orderId);
          if (local && (local.counterRevision ?? 0) > data.counterRevision) return;
        }
        const terminal = ["COMPLETED", "CANCELLED"].includes(data.status)
          || ["OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"].includes(data.deliveryStatus);
        if (terminal) {
          setOrders((current) => current.filter((item) => item.id !== data.orderId));
          pendingLoad.current?.add(data.orderId);
          knownOrders.current.delete(data.orderId);
        } else {
          setOrders((current) => current.map((item) => item.id === data.orderId
            ? { ...item, ...(data.itemsChanged ? { items: data.items, counterRevision: data.counterRevision, notes: data.notes, customerName: data.customerName } : {}), status: data.status ?? item.status, deliveryStatus: data.deliveryStatus ?? item.deliveryStatus }
            : item));
        }
      }
      if (["order_created", "order_updated"].includes(event.type)) void loadRef.current(true);
    }, online => {
      if (!active) return;
      setConnected(online);
      if (online && !pendingLoad.current) void loadRef.current(true);
    }).then((unsubscribe) => {
      if (!active) unsubscribe?.(); else stop = unsubscribe;
    });
    const poll = window.setInterval(() => { if (document.visibilityState === "visible" && !pendingLoad.current) void loadRef.current(true); }, 20_000);
    const focus = () => { if (document.visibilityState === "visible") void loadRef.current(true); };
    document.addEventListener("visibilitychange", focus);
    return () => { active = false; stop?.(); window.clearInterval(poll); document.removeEventListener("visibilitychange", focus); };
  }, [announceOrder]);

  // While the private channel is offline, check the indexed restaurant watermark
  // instead of downloading a full page of tickets every three seconds.
  useEffect(() => {
    if (connected || showHistory) return;
    let version: string | undefined;
    let checking = false;
    const controller = new AbortController();
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== "visible" || checking || pendingLoad.current) return;
      checking = true;
      const request = new AbortController();
      const timeout = window.setTimeout(() => request.abort(), 6000);
      const cancel = () => request.abort();
      controller.signal.addEventListener("abort", cancel);
      try {
        const response = await fetch("/api/kitchen/orders?view=version", { cache: "no-store", signal: request.signal });
        if (!response.ok) return;
        const body = await response.json();
        if (!controller.signal.aborted && body.version !== version && !pendingLoad.current) {
          version = body.version;
          await loadRef.current(true);
        }
      } catch { /* The regular snapshot retries independently. */ }
      finally {
        window.clearTimeout(timeout);
        controller.signal.removeEventListener("abort", cancel);
        checking = false;
      }
    }, 3000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [connected, showHistory]);

  const enableSound = async () => {
    try {
      const context = soundRef.current ?? new AudioContext();
      soundRef.current = context;
      await context.resume();
      if (context.state !== "running") throw new Error("Your browser could not enable audio. Check device sound settings.");
      setSoundEnabled(true);
      playKitchenChime(context);
      if (typeof Notification !== "undefined" && Notification.permission === "default") {
        void Notification.requestPermission();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not enable kitchen sound.");
    }
  };

  const staleOrders = useMemo(() => orders.filter(isStaleOrder), [orders]);
  const newOrders = useMemo(() => orders.filter((order) => (order.status === "NEW" || (order.orderType === "COUNTER" && order.status === "ACCEPTED")) && !isStaleOrder(order)), [orders]);
  const preparingOrders = useMemo(() => orders.filter((order) => (order.status === "PREPARING" || (order.status === "ACCEPTED" && order.orderType !== "COUNTER")) && !isStaleOrder(order)), [orders]);
  const readyOrders = useMemo(() => orders.filter((order) => order.status === "READY" && !isStaleOrder(order)), [orders]);

  const updateStatus = async (order: KitchenOrder) => {
    const next = nextStep[order.status];
    if (!next) return;
    setBusy(order.id);
    setError("");
    try {
      const response = await fetch(`/api/kitchen/orders/${order.id}/status`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: next.status, counterRevision: order.counterRevision }), signal: AbortSignal.timeout(12_000),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not update order status.");
      await load(true);
    } catch (cause) {
      await load(true);
      setError(cause instanceof Error ? cause.message : "Could not update order status.");
    } finally { setBusy(null); }
  };

  const renderCard = (order: KitchenOrder, archived = false) => {
    const action = nextStep[order.status];
    const orderLabel = order.orderType === "DINE_IN" ? order.table?.label || "Dine in" : order.orderType === "COUNTER" ? "Counter · Paid" : order.orderType === "TAKEAWAY" ? "Takeaway" : "Home delivery";
    return <article key={order.id} className={`animate-slide-up overflow-hidden rounded-2xl border bg-white shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md ${arrivals.some((item) => item.id === order.id) ? "border-amber-400 ring-2 ring-amber-200" : "border-slate-200"}`}>
      <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3.5">
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-lg font-black text-slate-950">#{order.orderNumber}</span><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${order.status === "READY" ? "bg-emerald-100 text-emerald-800" : order.status === "PREPARING" ? "bg-amber-100 text-amber-900" : "bg-sky-100 text-sky-900"}`}>{order.status.replaceAll("_", " ")}</span></div><p className="mt-1 flex items-center gap-1 text-xs font-semibold text-slate-500"><Clock3 size={13} />{elapsed(order.createdAt)} <span className="px-1">·</span>{new Date(order.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p></div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 py-2 text-xs font-bold text-slate-700">{order.orderType === "DELIVERY" ? <Truck size={14} /> : <Utensils size={14} />}{orderLabel}</span>
      </header>
      <div className="grid gap-4 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:p-5">
        <div>
          {!!order.counterRevision && <p className="mb-2 rounded-lg bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950">Ticket revised · Check quantities before handoff</p>}
          {(order.customerName || order.customerPhone) && <p className="mb-2 text-sm font-semibold text-slate-700">{order.customerName || "Customer"}{order.customerPhone && <a className="ml-2 inline-flex items-center gap-1 text-emerald-800" href={`tel:${order.customerPhone}`}><Phone size={13} />{order.customerPhone}</a>}</p>}
          <ul className="space-y-2">{order.items.filter((item) => item.quantity > item.cancelledQuantity).map((item) => <li key={item.id} className="flex gap-3 text-base"><span className="min-w-8 rounded-md bg-slate-900 px-1.5 py-0.5 text-center font-black text-white">{item.quantity - item.cancelledQuantity}×</span><span className="font-bold text-slate-900">{item.nameSnapshot}</span></li>)}</ul>
          {order.notes && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950"><strong>Kitchen note:</strong> {order.notes}</p>}
          {order.claimedBy && <p className="mt-3 text-xs text-slate-500">Taken by <strong className="text-slate-700">{order.claimedBy.name}</strong>{order.claimedBy.claimedAt ? ` · ${new Date(order.claimedBy.claimedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}</p>}
        </div>
        <div className="flex min-w-36 flex-col items-stretch justify-between gap-3 sm:items-end">
          <button type="button" onClick={() => printKotTicket({ restaurantName: restaurant?.name ?? "Restaurant", orderNumber: order.orderNumber, createdAt: order.createdAt, customerName: order.customerName, customerPhone: order.customerPhone, tableLabel: order.table?.label, serviceType: order.orderType, notes: order.notes, items: order.items.filter((item) => item.quantity > item.cancelledQuantity).map((item) => ({ name: item.nameSnapshot, quantity: item.quantity - item.cancelledQuantity })) })} title="Print kitchen ticket" aria-label={`Print kitchen ticket for order ${order.orderNumber}`} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-slate-700 transition hover:border-slate-400 hover:bg-slate-50"><Printer size={16} />Print KOT</button>
          {action && !archived && <button disabled={busy === order.id} onClick={() => void updateStatus(order)} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-emerald-950 px-4 py-3 text-sm font-black text-white transition hover:bg-emerald-800 disabled:cursor-wait disabled:opacity-60">{busy === order.id ? <RefreshCw size={16} className="animate-spin" /> : <Check size={16} />}{action.label}</button>}
        </div>
      </div>
      {archived && order.history.length > 0 && <details className="border-t border-slate-100 px-4 py-3"><summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-bold text-slate-600"><History size={14} />Status history</summary><ol className="mt-3 space-y-2">{order.history.map((entry, index) => <li key={`${entry.changedAt}-${index}`} className="flex flex-wrap justify-between gap-2 text-xs text-slate-600"><span><strong className="text-slate-800">{entry.status.replaceAll("_", " ")}</strong> · {entry.changedBy}</span><time>{new Date(entry.changedAt).toLocaleString()}</time></li>)}</ol></details>}
    </article>;
  };

  return <main className="min-h-screen bg-[#f3f6f5] font-sans text-slate-900">
    <header className="sticky top-0 z-20 border-b border-emerald-900 bg-emerald-950 text-white shadow-lg">
      <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-400 text-emerald-950 shadow-inner"><ChefHat size={24} /></span><div className="min-w-0"><p className="text-[10px] font-black uppercase tracking-[.22em] text-amber-300">Kitchen display system</p><h1 className="truncate text-lg font-extrabold tracking-tight sm:text-xl">Live order board</h1></div><span className={`ml-1 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold ${connected ? "bg-emerald-800 text-emerald-100" : "bg-white/10 text-white/80"}`}>{connected ? <Wifi size={13} /> : <WifiOff size={13} />}{connected ? "Live sync" : "Checking for updates"}</span></div>
        <div className="flex items-center gap-2 text-xs text-emerald-100 sm:gap-3"><span className="hidden sm:block">{lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Connecting…"}</span><VeerPrinterSetupButton /><button onClick={() => void enableSound()} aria-label={soundEnabled ? "Kitchen sound enabled" : "Enable kitchen sound"} aria-pressed={soundEnabled} title={soundEnabled ? "Kitchen sound is enabled" : "Enable kitchen order sound"} className={`inline-flex h-10 items-center justify-center gap-2 rounded-xl border px-3 font-bold transition hover:bg-white/10 ${soundEnabled ? "border-emerald-400/50 text-emerald-100" : "border-amber-300/60 text-amber-200"}`}>{soundEnabled ? <Bell size={16} /> : <BellOff size={16} />}<span className="hidden sm:inline">{soundEnabled ? "Sound on" : "Enable sound"}</span></button><button onClick={() => void load()} aria-label="Refresh orders" className="grid h-10 w-10 place-items-center rounded-xl border border-white/20 transition hover:bg-white/10"><RefreshCw size={17} className={loading ? "animate-spin" : ""} /></button><form action="/api/auth/logout" method="POST"><button className="rounded-xl border border-white/20 px-3 py-2.5 font-bold transition hover:bg-white/10">Sign out</button></form></div>
      </div>
    </header>
    <section className="mx-auto max-w-[1680px] space-y-5 px-4 py-5 sm:px-6 lg:px-8">
      {arrivals.length > 0 && <div role="status" aria-live="polite" className="animate-slide-up rounded-2xl border border-amber-300 bg-amber-50 p-3 text-amber-950 shadow-sm sm:p-4"><div className="mb-2 flex items-center justify-between"><p className="flex items-center gap-2 font-extrabold"><Bell size={17} />Kitchen alerts <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs">{arrivals.length}</span></p><button onClick={() => setArrivals([])} className="text-xs font-bold text-amber-900 underline decoration-amber-400 underline-offset-2">Dismiss all</button></div><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{arrivals.map((item) => <div key={item.id} className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-amber-200 bg-white/80 px-3 py-2.5"><div className="min-w-0"><p className="truncate text-sm font-extrabold">Order #{item.orderNumber}</p><p className="truncate text-xs text-amber-900/80">{item.label}</p></div><button onClick={() => { setShowHistory(false); setKind("ALL"); setSearch(String(item.orderNumber)); setArrivals((current) => current.filter((alert) => alert.id !== item.id)); }} className="min-h-9 shrink-0 rounded-lg bg-emerald-950 px-3 text-xs font-bold text-white transition hover:bg-emerald-800">Open</button><button onClick={() => setArrivals((current) => current.filter((alert) => alert.id !== item.id))} aria-label={`Dismiss order ${item.orderNumber}`} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-amber-900 transition hover:bg-amber-100"><X size={16} /></button></div>)}</div></div>}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="flex gap-2 overflow-x-auto pb-1">{(Object.keys(kindLabels) as OrderKind[]).map((key) => <button key={key} onClick={() => setKind(key)} className={`min-h-11 shrink-0 rounded-xl px-4 text-sm font-bold transition duration-150 ${kind === key ? "bg-emerald-950 text-white shadow-sm" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>{kindLabels[key]}</button>)}</div>
          <label className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-slate-400 transition focus-within:border-emerald-700 focus-within:ring-2 focus-within:ring-emerald-100 lg:max-w-sm"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search order, guest, dish or table" className="w-full bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400" /></label>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="flex items-center gap-1 rounded-xl bg-slate-100 p-1"><button onClick={() => setShowHistory(false)} className={`min-h-10 rounded-lg px-3 text-sm font-bold transition ${!showHistory ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>Active orders <span className="ml-1 text-xs">{orders.length}{!showHistory && hasMore ? "+" : ""}</span></button><button onClick={() => setShowHistory(true)} className={`min-h-10 rounded-lg px-3 text-sm font-bold transition ${showHistory ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>Recent history <span className="ml-1 text-xs">{history.length}{showHistory && hasMore ? "+" : ""}</span></button></div>
          {!showHistory && <div className="flex gap-2 text-xs font-bold"><span className="rounded-full bg-slate-100 px-3 py-2">New {newOrders.length}</span><span className="rounded-full bg-amber-100 px-3 py-2 text-amber-950">Preparing {preparingOrders.length}</span><span className="rounded-full bg-emerald-100 px-3 py-2 text-emerald-900">Ready {readyOrders.length}</span><span className="self-center text-slate-500">{hasMore ? "Scroll for more" : "All loaded"}</span></div>}
        </div>
      </div>
      {error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{error}</div>}
      {loading && !orders.length && !history.length ? <div className="grid min-h-64 place-items-center rounded-2xl border border-slate-200 bg-white text-sm font-semibold text-slate-500"><span className="flex items-center gap-2"><RefreshCw size={17} className="animate-spin" />Loading kitchen orders…</span></div> : showHistory ? <div className="grid gap-4 xl:grid-cols-2">{history.map((order) => renderCard(order, true))}{!history.length && <EmptyBoard text="No recent completed orders." />}</div> : <div className={`grid items-start gap-5 ${staleOrders.length ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
        <section className="space-y-3"><div className="flex items-center justify-between px-1"><h2 className="text-base font-black">New tickets</h2><span className="text-xs font-semibold text-slate-500">Accept or start</span></div>{newOrders.map((order) => renderCard(order))}{!newOrders.length && <EmptyBoard text="No new tickets." />}</section>
        <section className="space-y-3"><div className="flex items-center justify-between px-1"><h2 className="text-base font-black">In preparation</h2><span className="text-xs font-semibold text-slate-500">Kitchen in progress</span></div>{preparingOrders.map((order) => renderCard(order))}{!preparingOrders.length && <EmptyBoard text="No orders in preparation." />}</section>
        <section className="space-y-3"><div className="flex items-center justify-between px-1"><h2 className="text-base font-black">Ready for pickup / service</h2><span className="text-xs font-semibold text-slate-500">Handoff by service team</span></div>{readyOrders.map((order) => renderCard(order))}{!readyOrders.length && <EmptyBoard text="Ready orders will appear here." />}</section>
        {staleOrders.length > 0 && <section className="space-y-3"><div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"><div><h2 className="text-sm font-extrabold text-amber-950">Needs review</h2><p className="text-xs text-amber-900/80">Active over 2 hours</p></div><span className="rounded-full bg-amber-200 px-2.5 py-1 text-xs font-black text-amber-950">{staleOrders.length}</span></div>{staleOrders.map((order) => renderCard(order))}</section>}
      </div>}
      {hasMore && <div ref={scrollSentinelRef} className="flex min-h-14 items-center justify-center text-sm font-semibold text-slate-500">{loadingMore ? <span className="flex items-center gap-2"><RefreshCw size={16} className="animate-spin" />Loading 20 more orders…</span> : "Scroll to load more orders"}</div>}
      <p className="flex items-center justify-center gap-2 pb-4 text-center text-xs text-slate-500"><MapPin size={13} />Orders are separated by service type. Delivery orders appear after restaurant confirmation.</p>
    </section>
  </main>;
}

function EmptyBoard({ text }: { text: string }) {
  return <div className="grid min-h-40 place-items-center rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 text-center text-sm font-medium text-slate-500">{text}</div>;
}
