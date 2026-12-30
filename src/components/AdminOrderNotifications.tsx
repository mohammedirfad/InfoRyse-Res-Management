"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Check, ReceiptText, Volume2, VolumeX, X } from "lucide-react";
import { formatDate, formatRupees, formatTime } from "@/lib/utils";
import { subscribeBrowserRealtime } from "@/lib/browserRealtime";
import { isTenantRealtimeEvent } from "@/lib/tenantScope";

type IncomingOrder = {
  id: string;
  orderNumber: number;
  customerName: string | null;
  totalCents: number;
  createdAt: string;
  orderType?: string | null;
  table: { label: string } | null;
};

type ServiceRequest = {
  id: string;
  tableId: string;
  tableSessionId: string | null;
  tableLabel: string;
  requests: string[];
  custom: string | null;
  status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  createdAt: string;
};

const SERVICE_LABELS: Record<string, string> = {
  pay_bill: "Bill",
  wifi: "Wi-Fi password",
  water: "Water bottle",
  waiter: "Call waiter",
  cutlery: "Extra cutlery",
  lighter: "Lighter",
  sauce: "Sauce / condiments",
  ice: "Ice / cold water",
  tissues: "Tissues",
  packing: "Packing box",
  chair: "Extra chair",
  cake: "Cake cutting",
  candle: "Candle",
  birthday: "Birthday setup",
};

const STORAGE_KEY = "inforyse_admin_seen_orders_v1";

export default function AdminOrderNotifications({ restaurantId, realtimeTransport = "sse" }: { restaurantId: string; realtimeTransport?: "sse" | "redis-ws" }) {
  const [orders, setOrders] = useState<IncomingOrder[]>([]);
  const [serviceRequests, setServiceRequests] = useState<ServiceRequest[]>([]);
  const [serviceToast, setServiceToast] = useState<ServiceRequest | null>(null);
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<IncomingOrder | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [generatingFor, setGeneratingFor] = useState<string | null>(null);
  const cursor = useRef("");
  const soundEnabledRef = useRef(true);
  const seen = useRef(new Set<string>());
  const audio = useRef<AudioContext | null>(null);
  const router = useRouter();

  const chime = useCallback(async () => {
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audio.current || audio.current.state === "closed") audio.current = new AudioContextClass();
      if (audio.current.state === "suspended") await audio.current.resume();
      const ctx = audio.current;
      [880, 1174].forEach((frequency, index) => {
        const start = ctx.currentTime + index * 0.13;
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.16, start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.38);
        oscillator.connect(gain);
        gain.connect(ctx.destination);
        oscillator.start(start);
        oscillator.stop(start + 0.4);
      });
    } catch { /* Browser may require a user gesture before audio playback. */ }
  }, []);

  useEffect(() => {
    const unlockAudio = () => {
      if (!soundEnabledRef.current) return;
      try {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        if (!AudioContextClass) return;
        if (!audio.current || audio.current.state === "closed") audio.current = new AudioContextClass();
        if (audio.current.state === "suspended") void audio.current.resume().catch(() => {});
      } catch { /* Keep visual notifications available if audio is unsupported. */ }
    };
    window.addEventListener("pointerdown", unlockAudio, { once: true });
    window.addEventListener("keydown", unlockAudio, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, []);

  useEffect(() => {
    const headers = { "X-Admin-Restaurant": restaurantId };
    const storageKey = `${STORAGE_KEY}:${restaurantId}`;
    seen.current = new Set();
    setOrders([]);
    setServiceRequests([]);
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) seen.current = new Set(JSON.parse(saved));
      const savedSound = localStorage.getItem("inforyse_admin_order_sound");
      if (savedSound !== null) {
        soundEnabledRef.current = savedSound === "true";
        setSoundEnabled(soundEnabledRef.current);
      }
    } catch { /* Ignore unavailable browser storage. */ }
    const syncSoundSetting = (event: StorageEvent) => {
      if (event.key !== "inforyse_admin_order_sound" || event.newValue === null) return;
      const enabled = event.newValue === "true";
      soundEnabledRef.current = enabled;
      setSoundEnabled(enabled);
    };
    window.addEventListener("storage", syncSoundSetting);
    cursor.current = new Date(Date.now() - 60000).toISOString();
    let disposed = false;
    let needsResync = false;
    let offlineSince: number | null = null;
    let hiddenSince: number | null = document.visibilityState === "hidden" ? Date.now() : null;
    let snapshotBusy = false;
    let authorized = true;
    let reconnectAttempt = 0;
    let reconnectTimer: number | null = null;
    let redisRetryAttempt = 0;
    let redisRetryTimer: number | null = null;
    let snapshotFallbackTimer: number | null = null;
    let changeCheckTimer: number | null = null;
    let changeCheckBusy = false;
    let lastOrderVersion: string | null | undefined;
    let snapshotInitialized = false;
    let wasVisible = document.visibilityState === "visible";
    let source: EventSource | null = null;
    let socket: WebSocket | null = null;
    let browserStop: (() => void) | null = null;
    let browserStartPending = false;
    let browserRealtimeRejected = false;
    let redisFallback = false;
    const knownServiceRequestIds = new Set<string>();
    const announcedServiceRequestIds = new Set<string>();
    const processedEventAt = new Map<string, number>();
    const tabId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const crossTab = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(`inforyse-admin-restaurant-events:${restaurantId}`) : null;
    const useRedisWebSocket = realtimeTransport === "redis-ws";
    const remember = (order: IncomingOrder) => {
      if (!order?.id || seen.current.has(order.id)) return;
      seen.current.add(order.id);
      const trimmed = [...seen.current].slice(-200);
      seen.current = new Set(trimmed);
      try { localStorage.setItem(storageKey, JSON.stringify(trimmed)); } catch { /* ignore */ }
      setOrders((current) => [order, ...current.filter((item) => item.id !== order.id)].slice(0, 25));
      if (soundEnabledRef.current && document.visibilityState === "visible" && document.hasFocus()) chime();
      // Keep the same toast on every admin route, including the Orders page.
      // The route-specific list is useful, but should not replace the global alert.
      setToast(order);
      window.setTimeout(() => setToast((current) => current?.id === order.id ? null : current), 6500);
      window.dispatchEvent(new CustomEvent("inforyse:new-orders", { detail: [order] }));
    };
    const loadSnapshot = async (emitResync = false) => {
      if (disposed || snapshotBusy || document.visibilityState === "hidden") return;
      snapshotBusy = true;
      const since = cursor.current;
      const requestStartedAt = Date.now();
      try {
        const response = await fetch(`/api/admin/notifications?since=${encodeURIComponent(since)}`, { headers, cache: "no-store" });
        if (response.status === 401) {
          authorized = false;
          source?.close();
          socket?.close(1000, "session expired");
          router.replace("/admin/login");
          return;
        }
        if (!response.ok || disposed) return;
        const data = await response.json();
        let discoveredOrder = false;
        for (const order of data.orders ?? []) {
          if (order?.id && !seen.current.has(order.id)) discoveredOrder = true;
          remember(order);
        }
        const activeRequests = (data.serviceRequests ?? []) as ServiceRequest[];
        const newlyFoundRequest = snapshotInitialized
          ? activeRequests.find((request) => request.id && !knownServiceRequestIds.has(request.id))
          : undefined;
        for (const request of activeRequests) {
          if (request.id) knownServiceRequestIds.add(request.id);
        }
        if (knownServiceRequestIds.size > 300) {
          const keep = [...knownServiceRequestIds].slice(-200);
          knownServiceRequestIds.clear();
          keep.forEach((id) => knownServiceRequestIds.add(id));
        }
        if (newlyFoundRequest && !announcedServiceRequestIds.has(newlyFoundRequest.id)) {
          announcedServiceRequestIds.add(newlyFoundRequest.id);
          setServiceToast(newlyFoundRequest);
          window.setTimeout(() => setServiceToast((current) => current?.id === newlyFoundRequest.id ? null : current), 8000);
          if (soundEnabledRef.current && document.visibilityState === "visible" && document.hasFocus()) chime();
        }
        snapshotInitialized = true;
        setServiceRequests(activeRequests);
        // Keep a small overlap anchored to the request start. Advancing the
        // cursor after the response could skip orders created during a slow
        // snapshot request when the realtime event was also missed.
        cursor.current = new Date(requestStartedAt - 2000).toISOString();
        // Reconcile after reconnect so events missed during a disconnect are
        // shown once, without polling while the stream is unavailable.
        if (discoveredOrder || emitResync) window.dispatchEvent(new CustomEvent("inforyse:restaurant-event", { detail: { type: "resync" } }));
      } catch { /* The realtime stream remains active; retry on reconnect/focus. */ }
      finally { snapshotBusy = false; }
    };
    const startSnapshotFallback = () => {
      if (disposed || snapshotFallbackTimer !== null) return;
      // Use snapshots only while push is disconnected; stop as soon as a live
      // Redis or Supabase subscription confirms it has joined.
      void loadSnapshot();
      // Push is the normal path. If the Realtime connection is unavailable,
      // reconcile occasionally so notifications still recover without making
      // every open admin device query the database every few seconds.
      snapshotFallbackTimer = window.setInterval(() => void loadSnapshot(), 10000);
    };
    const stopSnapshotFallback = () => {
      if (snapshotFallbackTimer === null) return;
      window.clearInterval(snapshotFallbackTimer);
      snapshotFallbackTimer = null;
    };
    const onConnected = () => {
      const reconnected = needsResync && offlineSince !== null && Date.now() - offlineSince > 30_000;
      offlineSince = null;
      needsResync = false;
      reconnectAttempt = 0;
      stopSnapshotFallback();
      if (useRedisWebSocket && !redisFallback) redisRetryAttempt = 0;
      if (reconnected && document.visibilityState === "visible") void loadSnapshot(true);
    };
    const onRestaurantEvent = (event: any, relayToOtherTabs = true) => {
      if (!isTenantRealtimeEvent(event, restaurantId)) return;
      // Every server-published restaurant event carries this ID. Fail closed
      // so a stale tab or cross-tab message can never mutate another tenant's UI.
      const data = event.data ?? {};
      const request = data.request;
      const order = data.order ?? data;
      const identity = request?.id ?? order?.id ?? data.orderId ?? data.billId ?? data.id;
      const state = request?.status ?? data.deliveryStatus ?? data.paymentStatus ?? data.status ?? "";
      const fingerprint = event.type === "resync" ? "" : `${event.type}:${identity ?? ""}:${state}`;
      if (fingerprint) {
        const previousAt = processedEventAt.get(fingerprint);
        if (previousAt && Date.now() - previousAt < 15_000) return;
        processedEventAt.set(fingerprint, Date.now());
        if (processedEventAt.size > 300) {
          const cutoff = Date.now() - 60_000;
          for (const [key, timestamp] of processedEventAt) if (timestamp < cutoff) processedEventAt.delete(key);
        }
      }
      if (relayToOtherTabs) crossTab?.postMessage({ tabId, event });
      window.dispatchEvent(new CustomEvent("inforyse:restaurant-event", { detail: event }));
      if (event.type === "service_request_created" || event.type === "service_request_updated") {
        const serviceRequest = request as ServiceRequest | undefined;
        if (!serviceRequest?.id) return;
        knownServiceRequestIds.add(serviceRequest.id);
        setServiceRequests((current) => {
          const remaining = current.filter((item) => item.id !== serviceRequest.id);
          return serviceRequest.status === "PENDING" || serviceRequest.status === "IN_PROGRESS"
            ? [serviceRequest, ...remaining].slice(0, 50)
            : remaining;
        });
        if (event.type === "service_request_created" && !announcedServiceRequestIds.has(serviceRequest.id)) {
          announcedServiceRequestIds.add(serviceRequest.id);
          setServiceToast(serviceRequest);
          window.setTimeout(() => setServiceToast((current) => current?.id === serviceRequest.id ? null : current), 8000);
          if (soundEnabledRef.current && document.visibilityState === "visible" && document.hasFocus()) chime();
        }
        return;
      }
      if (event.type !== "order_created") return;
      const orderNumber = order.orderNumber ?? data.orderNumber;
      remember({
        id: order.id ?? data.orderId ?? `${event.restaurantId}-${orderNumber}`,
        orderNumber,
        customerName: order.customerName ?? data.customerName ?? null,
        totalCents: order.totalCents ?? data.totalCents ?? 0,
        createdAt: order.createdAt ?? data.createdAt ?? new Date().toISOString(),
        orderType: order.orderType ?? data.orderType ?? null,
        table: order.table ?? (data.tableLabel ? { label: data.tableLabel } : null),
      });
    };
    if (crossTab) crossTab.onmessage = (message) => {
      if (message.data?.tabId !== tabId) onRestaurantEvent(message.data?.event, false);
    };
    const scheduleReconnect = () => {
      needsResync = true;
      offlineSince ??= Date.now();
      if (disposed || !authorized || reconnectTimer !== null) return;
      const delay = Math.min(30000, 1000 * 2 ** reconnectAttempt++);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connectStream();
      }, delay);
    };
    const scheduleRedisRetry = () => {
      if (disposed || !authorized || redisRetryTimer !== null) return;
      const delay = Math.min(30000, 1000 * 2 ** redisRetryAttempt++);
      redisRetryTimer = window.setTimeout(() => {
        redisRetryTimer = null;
        if (disposed || !authorized) return;
        redisFallback = false;
        source?.close();
        source = null;
        connectStream();
      }, delay);
    };
    const connectSse = () => {
      if (disposed || !authorized || source) return;
      source = new EventSource("/api/admin/events");
      source.addEventListener("connected", onConnected);
      source.addEventListener("restaurant_event", (rawEvent) => {
        try {
          onRestaurantEvent(JSON.parse((rawEvent as MessageEvent).data));
        } catch { /* Ignore malformed realtime events. */ }
      });
      source.onerror = () => {
        // Disable EventSource's fixed rapid retry loop. Reopen with capped
        // exponential backoff; reconcile missed events once after it recovers.
        source?.close();
        source = null;
        startSnapshotFallback();
        // When Redis is configured, Redis retries are also the recovery path;
        // don't keep reopening a Supabase stream that failed to join.
        if (useRedisWebSocket && redisFallback) {
          scheduleRedisRetry();
          return;
        }
        scheduleReconnect();
      };
    };
    const connectLegacyStream = () => {
      if (disposed || !authorized) return;
      if (process.env.NODE_ENV === "production") {
        startSnapshotFallback();
        return;
      }
      if (useRedisWebSocket && !redisFallback) {
        stopSnapshotFallback();
        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        socket = new WebSocket(`${protocol}//${window.location.host}/api/admin/ws`);
        socket.onmessage = (rawEvent) => {
          try {
            const message = JSON.parse(String(rawEvent.data));
            if (message.type === "connected") onConnected();
            else if (message.type === "restaurant_event") onRestaurantEvent(message.event);
          } catch { /* Ignore malformed socket frames. */ }
        };
        socket.onclose = (event) => {
          socket = null;
          if (event.code === 4401) {
            authorized = false;
            router.replace("/admin/login");
            return;
          }
          // A configured REDIS_URL does not guarantee that a WebSocket upgrade
          // or Redis subscription works in every deployment. Fall back to the
          // authenticated SSE channel, which is also published server-side.
          redisFallback = true;
          needsResync = true;
          offlineSince ??= Date.now();
          startSnapshotFallback();
          connectSse();
          scheduleRedisRetry();
        };
        socket.onerror = () => socket?.close();
        return;
      }
      connectSse();
    };
    const connectStream = () => {
      if (disposed || !authorized || browserStop || browserStartPending) return;
      if (browserRealtimeRejected) { connectLegacyStream(); return; }
      browserStartPending = true;
      void subscribeBrowserRealtime(
        { scope: "restaurant" },
        onRestaurantEvent,
        (connected) => {
          if (connected) onConnected();
          else if (!disposed) {
            needsResync = true;
            offlineSince ??= Date.now();
            startSnapshotFallback();
          }
        },
        () => {
        browserRealtimeRejected = true;
        connectLegacyStream();
      }).then((stopBrowser) => {
        browserStartPending = false;
        if (disposed) { stopBrowser?.(); return; }
        if (stopBrowser) {
          browserStop = stopBrowser;
          return;
        }
        // Local development can use the authenticated SSE route. Production
        // falls back to bounded snapshots so no serverless function is held open.
        connectLegacyStream();
      }).catch(() => {
        browserStartPending = false;
        connectLegacyStream();
      });
    };
    connectStream();
    const checkForMissedOrderChanges = async () => {
      if (disposed || changeCheckBusy || document.visibilityState === "hidden") return;
      changeCheckBusy = true;
      try {
        const response = await fetch("/api/admin/order-version", { headers, cache: "no-store", signal: AbortSignal.timeout(5000) });
        if (response.status === 401) {
          authorized = false;
          router.replace("/admin/login");
          return;
        }
        if (!response.ok) return;
        const data = await response.json();
        if (lastOrderVersion !== undefined && data.version !== lastOrderVersion) {
          await loadSnapshot(true);
        }
        lastOrderVersion = data.version ?? null;
      } catch { /* Realtime and the notification snapshot remain available. */ }
      finally { changeCheckBusy = false; }
    };
    // Establish the change-token baseline before the initial snapshot so an
    // event created during startup is either in that snapshot or detected by
    // the next token check.
    void checkForMissedOrderChanges().finally(() => { void loadSnapshot(); });
    changeCheckTimer = window.setInterval(() => void checkForMissedOrderChanges(), 10_000);
    const onVisible = () => {
      const visible = document.visibilityState === "visible";
      if (visible && !wasVisible) {
        if (hiddenSince !== null && Date.now() - hiddenSince > 30_000) void loadSnapshot(true);
        hiddenSince = null;
        void checkForMissedOrderChanges();
      } else if (!visible && wasVisible) {
        hiddenSince = Date.now();
      }
      wasVisible = visible;
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      browserStop?.();
      source?.close();
      socket?.close(1000, "admin panel closed");
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (redisRetryTimer !== null) window.clearTimeout(redisRetryTimer);
      if (snapshotFallbackTimer !== null) window.clearInterval(snapshotFallbackTimer);
      if (changeCheckTimer !== null) window.clearInterval(changeCheckTimer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", syncSoundSetting);
      crossTab?.close();
      if (audio.current) void audio.current.close();
    };
  }, [chime, realtimeTransport, restaurantId, router]);

  function toggleSound() {
    const next = !soundEnabled;
    soundEnabledRef.current = next;
    setSoundEnabled(next);
    try { localStorage.setItem("inforyse_admin_order_sound", String(next)); } catch { /* ignore */ }
    if (next) chime();
  }

  async function generateBillNow(request: ServiceRequest) {
    if (generatingFor) return;
    setGeneratingFor(request.id);
    try {
      // The guest's tab is already fully known server-side; one tap produces the
      // final bill and pushes it straight to the guest's open table screen.
      const response = await fetch(`/api/admin/table-bill/${request.tableId}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tableSessionId: request.tableSessionId ?? undefined }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || "Could not generate the bill");
      setServiceRequests((current) => current.filter((item) => item.id !== request.id));
      setServiceToast(null);
      setOpen(false);
      if (payload?.billUrl) window.open(payload.billUrl, "_blank", "noopener");
    } catch (error) {
      console.error("Could not generate bill", error);
      window.alert(error instanceof Error ? error.message : "Could not generate the bill");
    } finally {
      setGeneratingFor(null);
    }
  }

  async function updateServiceRequest(requestId: string, status: "IN_PROGRESS" | "COMPLETED") {
    try {
      const response = await fetch(`/api/admin/service-requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const payload = await response.json().catch(() => null);
      const latestStatus = payload?.request?.status as ServiceRequest["status"] | undefined;
      if (!response.ok && !(response.status === 409 && (latestStatus === "COMPLETED" || latestStatus === "CANCELLED"))) {
        throw new Error(payload?.error || "Could not update request");
      }
      setServiceRequests((current) => status === "COMPLETED" || latestStatus === "COMPLETED" || latestStatus === "CANCELLED"
        ? current.filter((item) => item.id !== requestId)
        : current.map((item) => item.id === requestId ? { ...item, status: latestStatus ?? status } : item));
    } catch (error) {
      console.error("Could not update service request", error);
    }
  }

  return (
    <div className="fixed right-4 top-3 z-[90] md:right-6 md:top-4">
      <button
        type="button"
        onClick={() => {
          if (soundEnabledRef.current) {
            try {
              const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
              if (AudioContextClass) {
                if (!audio.current || audio.current.state === "closed") audio.current = new AudioContextClass();
                if (audio.current.state === "suspended") void audio.current.resume().catch(() => {});
              }
            } catch { /* Keep visual notifications available if audio is unsupported. */ }
          }
          setOpen((value) => !value);
        }}
        aria-label={`Notifications${orders.length + serviceRequests.length ? `, ${orders.length + serviceRequests.length} active` : ""}`}
        aria-expanded={open}
        className="relative flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-700 shadow-lg shadow-slate-900/10 transition hover:-translate-y-0.5 hover:text-emerald-800"
      >
        <Bell className="h-5 w-5" />
        {orders.length + serviceRequests.length > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-rose-500 px-1 text-[10px] font-bold text-white">{orders.length + serviceRequests.length > 9 ? "9+" : orders.length + serviceRequests.length}</span>}
      </button>

      {serviceToast && (
        <div role="status" className="fixed left-1/2 top-16 z-[95] w-[calc(100vw-1.5rem)] max-w-sm -translate-x-1/2 rounded-2xl border border-amber-200 bg-white p-4 shadow-2xl sm:absolute sm:left-auto sm:right-0 sm:top-14 sm:w-[min(22rem,calc(100vw-2rem))] sm:translate-x-0">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><ReceiptText className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-slate-900">{serviceToast.requests.includes("pay_bill") ? "Bill requested" : "Service requested"} · Table {serviceToast.tableLabel}</p>
              <p className="mt-1 text-xs text-slate-500">{serviceToast.requests.map((request) => SERVICE_LABELS[request] ?? request).join(", ")}{serviceToast.custom ? ` · ${serviceToast.custom}` : ""}</p>
              {serviceToast.requests.includes("pay_bill")
                ? <div className="mt-2 flex items-center gap-3">
                    <button type="button" onClick={() => void generateBillNow(serviceToast)} disabled={generatingFor === serviceToast.id} className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-60">{generatingFor === serviceToast.id ? "Generating…" : "Generate bill"}</button>
                    <Link href={`/admin/bill?tableId=${encodeURIComponent(serviceToast.tableId)}`} onClick={() => { setServiceToast(null); setOpen(false); }} className="inline-flex items-center rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white">Open table bill</Link>
                  </div>
                : <button type="button" onClick={() => { setOpen(true); setServiceToast(null); }} className="mt-2 text-xs font-bold text-emerald-800">Review request</button>}
            </div>
            <button aria-label="Dismiss service request alert" onClick={() => setServiceToast(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </div>
        </div>
      )}

      {toast && (
        <div role="status" className="fixed left-1/2 top-16 z-[95] w-[calc(100vw-1.5rem)] max-w-sm -translate-x-1/2 animate-toast-enter overflow-hidden rounded-2xl border border-emerald-100 bg-white p-4 shadow-2xl sm:absolute sm:left-auto sm:right-0 sm:top-14 sm:z-auto sm:w-[min(22rem,calc(100vw-2rem))] sm:translate-x-0">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><Bell className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-slate-900">{toast.orderType === "DELIVERY" ? "New delivery" : "New order"} #{toast.orderNumber}</p>
              <p className="mt-0.5 truncate text-xs text-slate-500">{toast.orderType === "COUNTER" ? "Counter · Paid" : toast.table?.label ?? "Takeaway"} · {toast.customerName || "Guest"} · {formatRupees(toast.totalCents)}</p>
              <p className="mt-1 text-[11px] text-slate-400">{formatDate(toast.createdAt)} · {formatTime(toast.createdAt)}</p>
              <Link href={toast.orderType === "DELIVERY" ? "/admin/deliveries" : "/admin/orders"} onClick={() => setToast(null)} className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-emerald-800">Open order <span aria-hidden>→</span></Link>
            </div>
            <button aria-label="Dismiss notification" onClick={() => setToast(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
          </div>
        </div>
      )}

      {open && (
        <div className="absolute right-0 top-14 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div><p className="text-sm font-bold text-slate-900">Restaurant notifications</p><p className="text-[11px] text-slate-500">Orders and guest service requests</p></div>
            <div className="flex items-center gap-1">
              <button type="button" onClick={toggleSound} aria-label={soundEnabled ? "Mute order alerts" : "Enable order sound"} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100">{soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}</button>
              <button type="button" onClick={() => setOrders([])} aria-label="Clear order alerts" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><Check className="h-4 w-4" /></button>
            </div>
          </div>
          <div className="max-h-[min(75vh,34rem)] overflow-y-auto">
            {serviceRequests.length > 0 && <div className="border-b border-slate-100 bg-amber-50/60 px-4 py-2 text-[10px] font-bold uppercase tracking-wide text-amber-800">Guest service requests</div>}
            {serviceRequests.map((request) => (
              <div key={request.id} className="border-b border-slate-100 px-4 py-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {request.requests.includes("pay_bill")
                      ? <Link href={`/admin/bill?tableId=${encodeURIComponent(request.tableId)}`} onClick={() => setOpen(false)} className="text-sm font-semibold text-emerald-800 hover:underline">Bill requested · Table {request.tableLabel}</Link>
                      : <p className="text-sm font-semibold text-slate-800">Table {request.tableLabel}</p>}
                    <p className="mt-1 text-xs text-slate-600">{request.requests.map((item) => SERVICE_LABELS[item] ?? item).join(", ")}</p>
                    {request.custom && <p className="mt-1 text-xs text-slate-500">{request.custom}</p>}
                    <p className="mt-1 text-[10px] text-slate-400">{formatTime(request.createdAt)}</p>
                  </div>
                  {request.requests.includes("pay_bill") && <Link href={`/admin/bill?tableId=${encodeURIComponent(request.tableId)}`} onClick={() => setOpen(false)} className="shrink-0 text-xs font-bold text-emerald-800">Open bill</Link>}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  {request.requests.includes("pay_bill") && (
                    <button type="button" onClick={() => void generateBillNow(request)} disabled={generatingFor === request.id} className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-60">
                      {generatingFor === request.id ? "Generating…" : "Generate bill"}
                    </button>
                  )}
                  {request.status === "PENDING" && !request.requests.includes("pay_bill") && <button type="button" onClick={() => void updateServiceRequest(request.id, "IN_PROGRESS")} className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600">Start</button>}
                  <button type="button" onClick={() => void updateServiceRequest(request.id, "COMPLETED")} className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white">Mark done</button>
                  {request.status === "IN_PROGRESS" && <span className="text-[10px] font-semibold text-amber-700">In progress</span>}
                </div>
              </div>
            ))}
            {orders.length ? orders.map((order) => (
              <Link key={order.id} href={order.orderType === "DELIVERY" ? "/admin/deliveries" : "/admin/orders"} onClick={() => { setOpen(false); setOrders((current) => current.filter((item) => item.id !== order.id)); }} className="block border-b border-slate-50 px-4 py-3 transition hover:bg-emerald-50/60">
                <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold text-slate-800">Order #{order.orderNumber}</p><span className="text-xs font-bold text-emerald-800">{formatRupees(order.totalCents)}</span></div>
                <p className="mt-1 text-xs text-slate-500">{order.orderType === "DELIVERY" ? "Home delivery" : order.orderType === "COUNTER" ? "Counter · Paid" : order.table?.label ?? "Takeaway"} · {order.customerName || "Guest"}</p>
                <p className="mt-1 text-[10px] text-slate-400">{formatDate(order.createdAt)} · {formatTime(order.createdAt)}</p>
              </Link>
            )) : serviceRequests.length === 0 ? <p className="px-4 py-8 text-center text-sm text-slate-500">You’re all caught up.</p> : null}
          </div>
          {orders.length > 0 && <Link href="/admin/orders" onClick={() => setOpen(false)} className="block border-t border-slate-100 px-4 py-3 text-center text-xs font-bold text-emerald-800 hover:bg-emerald-50">Go to orders</Link>}
        </div>
      )}
    </div>
  );
}
