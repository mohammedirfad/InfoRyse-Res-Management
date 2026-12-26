import { randomUUID } from "node:crypto";
import type { Order, OrderItem } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { checkOrderRateLimit } from "@/lib/rateLimit";
import { emitOrderEvent } from "@/lib/events";
import { getOrCreateCurrentTableSession } from "@/lib/tableSessions";
import { capitalizeInitials } from "@/lib/nameFormat";
import { databaseUnavailableResponse } from "@/lib/databaseErrors";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  slug:            z.string(),
  qrToken:         z.string(),
  idempotencyKey:  z.string().uuid(),
  customerName:    z.string().max(100).optional(),
  customerPhone:   z.string().max(20).optional(),
  customerEmail:   z.string().email().optional(),
  notes:           z.string().max(500).optional(),
  orderType:       z.enum(["DINE_IN", "TAKEAWAY"]).optional(),
  paymentMethod:   z.enum(["PAY_AT_RESTAURANT", "UPI", "CARD", "WALLET"]).optional(),
  items: z.array(z.object({
    menuItemId: z.string().uuid(),
    quantity:   z.number().int().min(1).max(20),
  })).min(1).max(50),
});

/**
 * Security layers (all must pass):
 * 1. Table must be OCCUPIED
 * 2. Restaurant must be open
 * 3. Per-table + per-IP rate limit (max 20 orders per 10 min per table)
 * 4. Idempotency key deduplication
 * 5. Server-side price re-validation (never trust client prices)
 * 6. Transaction wrapping
 */
export async function POST(req: Request) {
  const requestStartedAt = performance.now();
  let tableLookupMs = 0;
  let itemValidationMs = 0;
  let writeTransactionMs = 0;
  let realtimeDispatchMs = 0;
  try {
    const body = BodySchema.parse(await req.json());

    // ── IP-based rate limit ──────────────────────────────────────────────────
    // Blocks bulk automated requests from the same IP regardless of table
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
            ?? req.headers.get("x-real-ip")
            ?? "unknown";
    const ipLimit = await checkOrderRateLimit("ip:" + ip, "global");
    if (!ipLimit.allowed) {
      return Response.json(
        { error: "Too many requests. Please wait a moment and try again." },
        { status: 429 }
      );
    }

    // 1) Resolve restaurant + table from the QR token — never trust a
    //    restaurantId/tableId sent directly by the client.
    const tableLookupStartedAt = performance.now();
    const [table] = await db.$queryRaw<Array<{
      id: string; label: string; status: string; restaurantId: string; duplicate: boolean;
      isActive: boolean; openNow: boolean; discountActive: boolean; discountPercent: number | null;
    }>>`
      SELECT t.id, t.label, t.status::text, t."restaurantId", r."isActive", r."openNow",
        r."discountActive", r."discountPercent", EXISTS (
          SELECT 1 FROM "Order" o WHERE o."idempotencyKey" = ${body.idempotencyKey}
            AND o."tableId" = t.id AND o."restaurantId" = r.id
        ) AS duplicate
      FROM "Table" t JOIN "Restaurant" r ON r.id = t."restaurantId"
      WHERE t."qrToken" = ${body.qrToken} AND t."deletedAt" IS NULL AND r.slug = ${body.slug}
    `;
    tableLookupMs = performance.now() - tableLookupStartedAt;
    if (!table) return Response.json({ error: "Invalid QR code" }, { status: 404 });
    const restaurant = { ...table, id: table.restaurantId };
    if (!restaurant.isActive) {
      return Response.json({ error: "Restaurant unavailable" }, { status: 404 });
    }

    // 2) Gate: restaurant must be open.
    if (!restaurant.openNow) {
      return Response.json({ error: "Restaurant is currently closed" }, { status: 409 });
    }

    // 3) Gate: table must be ready for ordering (AVAILABLE or OCCUPIED).
    // Reserved or Out of Service tables cannot place orders.
    if (table.status !== "OCCUPIED" && table.status !== "AVAILABLE") {
      return Response.json(
        { error: "This table is currently unavailable or reserved. Please ask our staff to assist you." },
        { status: 409 }
      );
    }

    // 4) Rate limit per table, independent of every other table/restaurant.
    const limit = await checkOrderRateLimit(restaurant.id, table.id);
    if (!limit.allowed) {
      return Response.json({ error: "Please wait a moment before ordering again" }, { status: 429 });
    }

    // 5) Idempotency — if this exact submission already landed, return the
    //    existing order instead of creating a duplicate (covers double-taps
    //    and network retries).
    const validationStartedAt = performance.now();
    const existing = table.duplicate ? await db.order.findFirst({
      where: { idempotencyKey: body.idempotencyKey, restaurantId: restaurant.id, tableId: table.id },
      include: { items: true },
    }) : null;
    if (existing) {
      // A first request may have committed the order but lost its realtime
      // broadcast or its HTTP response. Re-broadcast on an idempotent retry so
      // the restaurant notification is repaired without creating an order.
      await emitOrderEvent({
        restaurantId: restaurant.id,
        type: "order_created",
        data: {
          order: { ...existing, table: { label: table.label } },
        },
      });
      return Response.json({ order: existing, tableSessionId: existing.tableSessionId, duplicate: true }, { status: 200 });
    }

    // 6) Re-price every item from the DATABASE — never trust a price the
    //    client sends. Reject anything unavailable, deleted, or from a
    //    different restaurant than the one resolved above.
    const dbItems = await db.menuItem.findMany({
      where: { id: { in: body.items.map(line => line.menuItemId) }, restaurantId: restaurant.id, deletedAt: null },
      select: { id: true, name: true, priceCents: true, isAvailable: true },
    });
    const dbItemById = new Map(dbItems.map((i) => [i.id, i]));

    for (const line of body.items) {
      const dbItem = dbItemById.get(line.menuItemId);
      if (!dbItem || !dbItem.isAvailable) {
        return Response.json(
          { error: `An item in your cart is no longer available. Please refresh the menu.` },
          { status: 409 }
        );
      }
    }

    const subtotalCents = body.items.reduce((sum, line) => {
      const dbItem = dbItemById.get(line.menuItemId)!;
      return sum + dbItem.priceCents * line.quantity;
    }, 0);
    itemValidationMs = performance.now() - validationStartedAt;

    // 7) The database sequence supplies orderNumber as part of the INSERT,
    // avoiding a separate round trip and remaining safe across Vercel instances.
    let session: { order: Order & { items: OrderItem[] }; tableSessionId: string };
    try {
      const writeStartedAt = performance.now();
      session = await db.$transaction(async (tx) => {
          // Only serialize first-session creation for this table. Other tables
          // keep accepting orders concurrently.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${table.id}))::text AS "locked"`;
          // Find an open session for this table
          const tableSession = await getOrCreateCurrentTableSession(tx, table.id, restaurant.id);

          // One database round trip for the ticket, all lines, history and
          // occupancy update. Keep the table lock in a separate statement so
          // sessions committed while waiting for the lock are visible.
          const lines = body.items.map(line => {
            const item = dbItemById.get(line.menuItemId)!;
            return { id: randomUUID(), menuItemId: item.id, nameSnapshot: item.name,
              priceCentsSnapshot: item.priceCents, quantity: line.quantity };
          });
          const totalCents = restaurant.discountActive && (restaurant.discountPercent ?? 0) > 0
            ? Math.max(0, subtotalCents - Math.round(subtotalCents * ((restaurant.discountPercent ?? 0) / 100)))
            : subtotalCents;
          const [created] = await tx.$queryRaw<Array<Order & { items: OrderItem[] }>>`
            WITH ticket AS (
              INSERT INTO "Order" (id, "restaurantId", "tableId", "tableSessionId",
                "customerName", "customerPhone", "customerEmail", notes, "orderType", "paymentMethod",
                status, "subtotalCents", "totalCents", "idempotencyKey")
              VALUES (${randomUUID()}, ${restaurant.id}, ${table.id}, ${tableSession.id},
                ${body.customerName ? capitalizeInitials(body.customerName) : null},
                ${body.customerPhone ?? null}, ${body.customerEmail ?? null}, ${body.notes ?? null},
                ${body.orderType ?? "DINE_IN"}, ${body.paymentMethod ?? "PAY_AT_RESTAURANT"},
                'NEW', ${subtotalCents}, ${totalCents}, ${body.idempotencyKey})
              RETURNING *
            ), lines AS (
              INSERT INTO "OrderItem" (id, "orderId", "menuItemId", "nameSnapshot", "priceCentsSnapshot", quantity)
              SELECT l.id, t.id, l."menuItemId", l."nameSnapshot", l."priceCentsSnapshot", l.quantity
              FROM ticket t CROSS JOIN jsonb_to_recordset(${JSON.stringify(lines)}::jsonb)
                AS l(id text, "menuItemId" text, "nameSnapshot" text, "priceCentsSnapshot" int, quantity int)
              RETURNING *
            ), history AS (
              INSERT INTO "OrderStatusHistory" (id, "orderId", status)
              SELECT ${randomUUID()}, id, 'NEW' FROM ticket
            ), occupied AS (
              UPDATE "Table" SET status = 'OCCUPIED' WHERE id = ${table.id}
                AND "restaurantId" = ${restaurant.id} AND status = 'AVAILABLE'
            )
            SELECT ticket.*, (SELECT jsonb_agg(lines) FROM lines) AS items FROM ticket
          `;
          return { order: created, tableSessionId: tableSession.id };
      });
      writeTransactionMs = performance.now() - writeStartedAt;
    } catch (err: any) {
      // Concurrent retries with the same idempotency key can race past the
      // initial lookup. Return the already-created order instead of a 500.
      if (err?.code === "P2002" || (err?.code === "P2010" && err.meta?.code === "23505")) {
        const duplicate = await db.order.findFirst({ where: { idempotencyKey: body.idempotencyKey, restaurantId: restaurant.id, tableId: table.id }, include: { items: true } });
        if (duplicate) {
          await emitOrderEvent({
            restaurantId: restaurant.id,
            type: "order_created",
            data: {
              order: { ...duplicate, table: { label: table.label } },
            },
          });
          return Response.json({ order: duplicate, tableSessionId: duplicate.tableSessionId, duplicate: true }, { status: 200 });
        }
      }
      throw err;
    }

    const realtimeStartedAt = performance.now();
    // Complete the bounded broadcast before returning so serverless hosting
    // cannot freeze the function before the restaurant is notified.
    await emitOrderEvent({
      restaurantId: restaurant.id,
      type: "order_created",
      data: {
        order: { ...session.order, table: { label: table.label } },
      },
    });
    realtimeDispatchMs = performance.now() - realtimeStartedAt;

    const totalMs = performance.now() - requestStartedAt;
    const serverTiming = `qr_table;dur=${tableLookupMs.toFixed(1)}, item_validation;dur=${itemValidationMs.toFixed(1)}, order_write;dur=${writeTransactionMs.toFixed(1)}, realtime_dispatch;dur=${realtimeDispatchMs.toFixed(1)}, total;dur=${totalMs.toFixed(1)}`;
    console.info("[order:create:timing]", serverTiming);
    return Response.json(
      { order: session.order, tableSessionId: session.tableSessionId },
      { status: 201, headers: { "Server-Timing": serverTiming } }
    );
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: "Check the table code, contact details and selected items." }, { status: 400 });
    const unavailable = databaseUnavailableResponse(err, "order-create");
    if (unavailable) return unavailable;
    console.error("[order:create]", err);
    const msg = String(err);
    if (msg.includes("Can't reach database") || msg.includes("ECONNREFUSED")) {
      return Response.json(
        { error: "Service temporarily unavailable. Please try again in a moment." },
        { status: 503 }
      );
    }
    return Response.json({ error: "Could not place order, please try again" }, { status: 500 });
  }
}
