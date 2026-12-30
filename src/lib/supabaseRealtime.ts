import { isAdminRedisRealtimeConfigured, publishAdminRestaurantEvent } from "@/lib/adminRedisRealtime";
import { isSupabaseProjectConfigConsistent } from "@/lib/supabaseProjectConfig";
import WebSocket from "ws";

const SUPABASE_URL = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

function realtimeBaseUrl() {
  if (!/^https:\/\//i.test(SUPABASE_URL) || !SUPABASE_KEY || !isSupabaseProjectConfigConsistent()) return null;
  const url = new URL(SUPABASE_URL);
  url.protocol = "wss:";
  url.pathname = "/realtime/v1/websocket";
  url.search = "";
  url.searchParams.set("apikey", SUPABASE_KEY);
  url.searchParams.set("vsn", "1.0.0");
  return url.toString();
}

export async function broadcastOrderEvent(payload: {
  restaurantId: string;
  type: string;
  data?: any;
}) {
  const base = SUPABASE_URL;
  const hasSupabaseRealtime = /^https:\/\//i.test(base) && Boolean(SUPABASE_KEY) && isSupabaseProjectConfigConsistent();
  const useRedisForAdmin = isAdminRedisRealtimeConfigured();
  if (payload.type === "order_created" || payload.type === "service_request_created") {
    console.info("[realtime:broadcast] transport selection", {
      type: payload.type,
      redisConfigured: useRedisForAdmin,
      supabaseConfigured: hasSupabaseRealtime,
    });
  }
  if (!hasSupabaseRealtime && !useRedisForAdmin) return;

  const data = payload.data ?? {};
  const order = data.order ?? data;
  const tableId = data.tableId ?? order.tableId ?? order.table?.id;
  const publicData = payload.type === "order_created"
    ? {
        orderId: order.id ?? data.orderId,
        orderNumber: order.orderNumber ?? data.orderNumber,
        tableId,
        tableLabel: order.table?.label ?? data.tableLabel ?? null,
        customerName: order.customerName ?? data.customerName ?? null,
        orderType: order.orderType ?? data.orderType ?? null,
        status: order.status ?? "NEW",
        deliveryStatus: order.deliveryStatus ?? data.deliveryStatus ?? null,
        totalCents: order.totalCents ?? data.totalCents ?? 0,
        createdAt: order.createdAt ?? data.createdAt ?? new Date().toISOString(),
      }
    : payload.type === "service_request_created" || payload.type === "service_request_updated"
    ? {
        id: data.request?.id ?? data.id,
        tableId: data.request?.tableId ?? data.tableId,
        tableLabel: data.request?.tableLabel ?? data.tableLabel ?? null,
        requests: data.request?.requests ?? data.requests ?? [],
        status: data.request?.status ?? data.status,
        createdAt: data.request?.createdAt ?? data.createdAt ?? new Date().toISOString(),
      }
    : {
        orderNumber: data.orderNumber,
        status: data.status,
        deliveryStatus: data.deliveryStatus,
        // Guests attach bills to their table tab by session id; use the
        // canonical field name here (not the message-level `sessionId` alias).
        sessionId: data.tableSessionId ?? data.sessionId,
        tableSessionId: data.tableSessionId ?? data.sessionId,
        tableId,
        billId: data.billId,
        billNumber: data.billNumber,
        requested: data.requested,
        shareToken: payload.type === "bill_updated" ? data.shareToken : undefined,
      };

  const { deliveryToken, ...restaurantData } = data;
  const restaurantPayload = deliveryToken
    ? { ...payload, data: restaurantData }
    : payload;
  const messages = [
    // Keep the authenticated SSE channel as a fallback when Redis/WebSocket
    // is unavailable for a particular Vercel instance or deployment. Admin
    // clients use exactly one transport, so this does not duplicate alerts.
    ...(hasSupabaseRealtime ? [{ topic: `restaurant:${payload.restaurantId}`, private: true, payload: restaurantPayload }] : []),
    ...(hasSupabaseRealtime && tableId ? [{
      topic: `table:${payload.restaurantId}:${tableId}`,
      private: true,
      payload: { restaurantId: payload.restaurantId, type: payload.type, data: publicData },
    }] : []),
    ...(hasSupabaseRealtime && deliveryToken ? [{
      topic: `delivery:${deliveryToken}`,
      private: true,
      payload: {
        type: payload.type,
        data: {
          orderNumber: data.orderNumber ?? order.orderNumber,
          status: data.status ?? order.status ?? "NEW",
          deliveryStatus: data.deliveryStatus ?? order.deliveryStatus ?? "AWAITING_CONFIRMATION",
        },
      },
    }] : []),
  ];
  // Settle every topic publish before returning. Promise.all would reject as
  // soon as one request fails while the other publish could still be running;
  // on serverless hosts that remaining publish may be frozen with the request.
  const tasks: Promise<unknown>[] = messages.map(async (message) => {
    const endpoint = `${base}/realtime/v1/api/broadcast/${encodeURIComponent(message.topic)}/events/restaurant_event?private=${message.private}`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: SUPABASE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(message.payload),
      // Keep an unavailable realtime service from holding up order submission.
      signal: AbortSignal.timeout(1200),
    });
    if (!response.ok) throw new Error(`Supabase returned ${response.status}`);
    return response;
  });
  if (useRedisForAdmin) tasks.push(publishAdminRestaurantEvent(payload));
  const results = await Promise.allSettled(tasks);
  for (const result of results) {
    if (result.status === "rejected") {
      console.error("[realtime:broadcast] transport publish failed", result.reason);
    }
  }
}

export function createRealtimeEventStream(
  req: Request,
  topic: string,
  privateChannel: boolean,
  initialSnapshot?: unknown,
) {
  const url = realtimeBaseUrl();
  if (!url) {
    return Response.json({ error: "Realtime is not configured" }, { status: 503 });
  }
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();
  const encoder = new TextEncoder();
  const write = (chunk: string) => {
    void writer.write(encoder.encode(chunk)).catch(() => {});
  };
  const sse = (event: string, data: unknown) =>
    write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  // Let EventSource reconnect soon after a transient upstream WebSocket outage.
  write("retry: 10000\n\n");

  let sequence = 0;
  let closed = false;
  let joined = false;
  let opened = false;
  let joinSent = false;
  let receivedFrames = 0;
  let lastFrameShape: string | null = null;
  let realtimeUnavailable = false;
  let joinRef = "";
  const channelTopic = `realtime:${topic}`;
  const socket = new WebSocket(url);
  const markRealtimeUnavailable = () => {
    if (joined || closed || realtimeUnavailable) return;
    realtimeUnavailable = true;
    clearTimeout(connectTimeout);
    console.error(`[realtime:stream] Supabase channel did not join within 5s (topic=${topic}, socketOpened=${opened}, joinSent=${joinSent}, receivedFrames=${receivedFrames}, lastFrame=${lastFrameShape ?? "none"})`);
    sse("realtime_unavailable", { ok: false });
    try { if (socket.readyState < WebSocket.CLOSING) socket.close(1011, "realtime join timed out"); } catch { /* already closed */ }
    // Close the SSE response too. Leaving it open strands the browser on a
    // dead stream forever, which previously forced the admin into 8s polling.
    cleanup();
  };
  const connectTimeout = setTimeout(markRealtimeUnavailable, 5000);
  const send = (event: string, payload: unknown, ref = String(++sequence)) => {
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ join_ref: ref, ref, topic: channelTopic, event, payload }));
    if (event === "phx_join") joinSent = true;
  };

  const heartbeat = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN) {
      const ref = String(++sequence);
      socket.send(JSON.stringify({ join_ref: null, ref, topic: "phoenix", event: "heartbeat", payload: {} }));
    }
    write(": keep-alive\n\n");
  }, 25000);

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearTimeout(connectTimeout);
    clearInterval(heartbeat);
    req.signal.removeEventListener("abort", cleanup);
    try { if (socket.readyState < WebSocket.CLOSING) socket.close(1000, "client disconnected"); } catch { /* already closed */ }
    void writer.close().catch(() => {});
  };

  socket.addEventListener("open", () => {
    opened = true;
    joinRef = String(++sequence);
    send("phx_join", {
      config: {
        broadcast: { ack: false, self: false },
        presence: { enabled: false },
        postgres_changes: [],
        private: privateChannel,
      },
      access_token: SUPABASE_KEY,
    }, joinRef);
  });

  socket.addEventListener("message", (message) => {
    try {
      const frame = JSON.parse(String(message.data));
      receivedFrames += 1;
      lastFrameShape = typeof frame?.event === "string" ? frame.event : "unknown";
      if (!frame || typeof frame.event !== "string") return;
      if (frame.event === "phx_reply" && frame.ref === joinRef) {
        if (frame.payload?.status === "ok") {
          joined = true;
          clearTimeout(connectTimeout);
          if (initialSnapshot !== undefined) sse("snapshot", initialSnapshot);
          sse("connected", { ok: true });
        } else {
          console.error("[realtime:stream] Supabase channel join rejected", {
            topic,
            response: frame.payload?.response ?? null,
          });
          markRealtimeUnavailable();
        }
        return;
      }
      if (!joined || frame.event !== "broadcast") return;
      const broadcast = frame.payload ?? {};
      const payload = broadcast.payload ?? broadcast;
      sse("restaurant_event", payload);
    } catch { /* Ignore non-JSON protocol frames. */ }
  });
  socket.addEventListener("error", (event) => {
    console.error("[realtime:stream] Supabase WebSocket error", {
      topic,
      message: event instanceof Error ? event.message : "WebSocket connection error",
    });
    if (joined) cleanup();
    else markRealtimeUnavailable();
  });
  socket.addEventListener("close", (event) => {
    console.warn("[realtime:stream] Supabase WebSocket closed", {
      topic,
      code: event.code,
      reason: event.reason,
    });
    if (joined) cleanup();
    else markRealtimeUnavailable();
  });
  req.signal.addEventListener("abort", cleanup, { once: true });

  return new Response(stream.readable, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
