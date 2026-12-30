import { Prisma } from "@prisma/client";
import { getDashboard } from "@/lib/adminDashboard";
import { db } from "@/lib/db";
import { requireFastRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { unstable_cache } from "next/cache";

export const dynamic = "force-dynamic";

const getCachedAnalytics = unstable_cache(async (restaurantId: string, startIso: string, endIso: string) => {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const [summary, daily, hourly, types, topItems] = await Promise.all([
    db.$queryRaw<Array<{ orderCount: bigint; revenueCents: bigint; knownCustomers: bigint }>>`
      SELECT COUNT(*)::bigint AS "orderCount", COALESCE(SUM("totalCents"), 0)::bigint AS "revenueCents",
        COUNT(DISTINCT NULLIF("customerPhone", ''))::bigint AS "knownCustomers"
      FROM "Order" WHERE "restaurantId" = ${restaurantId} AND "createdAt" >= ${start} AND "createdAt" <= ${end}
        AND "status" <> 'CANCELLED'::"OrderStatus" AND left("idempotencyKey", 7) <> 'assist_'`,
    db.$queryRaw<Array<{ day: Date; orders: bigint; revenueCents: bigint }>>`
      SELECT date_trunc('day', "createdAt" AT TIME ZONE 'Asia/Kolkata') AS day, COUNT(*)::bigint AS orders,
        COALESCE(SUM("totalCents"), 0)::bigint AS "revenueCents"
      FROM "Order" WHERE "restaurantId" = ${restaurantId} AND "createdAt" >= ${start} AND "createdAt" <= ${end}
        AND "status" <> 'CANCELLED'::"OrderStatus" AND left("idempotencyKey", 7) <> 'assist_'
      GROUP BY 1 ORDER BY 1`,
    db.$queryRaw<Array<{ hour: number; orders: bigint }>>`
      SELECT EXTRACT(HOUR FROM "createdAt" AT TIME ZONE 'Asia/Kolkata')::int AS hour, COUNT(*)::bigint AS orders
      FROM "Order" WHERE "restaurantId" = ${restaurantId} AND "createdAt" >= ${start} AND "createdAt" <= ${end}
        AND "status" <> 'CANCELLED'::"OrderStatus" AND left("idempotencyKey", 7) <> 'assist_'
      GROUP BY 1 ORDER BY 1`,
    db.$queryRaw<Array<{ orderType: string; orders: bigint }>>`
      SELECT COALESCE("orderType", 'DINE_IN') AS "orderType", COUNT(*)::bigint AS orders
      FROM "Order" WHERE "restaurantId" = ${restaurantId} AND "createdAt" >= ${start} AND "createdAt" <= ${end}
        AND "status" <> 'CANCELLED'::"OrderStatus" AND left("idempotencyKey", 7) <> 'assist_'
      GROUP BY 1`,
    db.$queryRaw<Array<{ name: string; quantity: bigint; revenueCents: bigint }>>`
      SELECT item."nameSnapshot" AS name, SUM(item."quantity")::bigint AS quantity,
        SUM(item."quantity" * item."priceCentsSnapshot")::bigint AS "revenueCents"
      FROM "OrderItem" AS item JOIN "Order" AS order_row ON order_row."id" = item."orderId"
      WHERE order_row."restaurantId" = ${restaurantId} AND order_row."createdAt" >= ${start} AND order_row."createdAt" <= ${end}
        AND order_row."status" <> 'CANCELLED'::"OrderStatus" AND left(order_row."idempotencyKey", 7) <> 'assist_'
      GROUP BY item."nameSnapshot" ORDER BY quantity DESC LIMIT 5`,
  ]);
  const totals = summary[0];
  return {
    orderCount: Number(totals?.orderCount ?? 0),
    revenueCents: Number(totals?.revenueCents ?? 0),
    knownCustomers: Number(totals?.knownCustomers ?? 0),
    daily: daily.map((row) => ({ day: row.day.toISOString(), orders: Number(row.orders), revenueCents: Number(row.revenueCents) })),
    hourly: hourly.map((row) => ({ hour: row.hour, orders: Number(row.orders) })),
    orderTypes: types.map((row) => ({ orderType: row.orderType, orders: Number(row.orders) })),
    topItems: topItems.map((row) => ({ name: row.name, quantity: Number(row.quantity), revenueCents: Number(row.revenueCents) })),
  };
}, ["admin-analytics-sql-v1"], { revalidate: 60 });

export async function GET(request: Request) {
  try {
    const { restaurantId, role } = await requireFastRestaurantUser();
    const url = new URL(request.url);
    const dashboardView = url.searchParams.get("view") === "dashboard";
    const analyticsView = url.searchParams.get("view") === "analytics";
    if (dashboardView) {
      const started = performance.now();
      const data = await getDashboard(restaurantId);
      return Response.json(data, { headers: {
        "Cache-Control": "private, no-store",
        "Server-Timing": `dashboard;dur=${Math.round(performance.now() - started)}`,
      } });
    }
    const days = 30;
    const createdAt: { gte: Date; lte?: Date } = { gte: new Date(Date.now() - days * 24 * 60 * 60 * 1000) };
    if (analyticsView) {
      if (role !== "OWNER") return Response.json({ error: "Forbidden" }, { status: 403 });
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
        createdAt.gte = new Date(`${from}T00:00:00.000+05:30`);
        createdAt.lte = new Date(`${to}T23:59:59.999+05:30`);
        const rangeDays = (createdAt.lte.getTime() - createdAt.gte.getTime()) / 86400000;
        if (!Number.isFinite(rangeDays) || rangeDays < 0 || rangeDays > 366) {
          return Response.json({ error: "Choose a date range of one year or less." }, { status: 400 });
        }
      }
    }

    if (analyticsView) {
      const rangeEnd = createdAt.lte ?? new Date();
      const analytics = await getCachedAnalytics(restaurantId, createdAt.gte.toISOString(), rangeEnd.toISOString());
      return Response.json({ analytics }, { headers: { "Cache-Control": "private, no-store" } });
    }

    const requestedStatus = url.searchParams.get("status") ?? "all";
    // Active deliveries have their own workflow in Home Deliveries. Once
    // completed or cancelled, include them in the shared order history.
    const requestedLimit = Number.parseInt(url.searchParams.get("limit") ?? "25", 10);
    const limit = Math.min(100, Math.max(1, Number.isFinite(requestedLimit) ? requestedLimit : 25));
    const requestedPage = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
    const page = Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1);

    const started = performance.now();
    const statusFilter = requestedStatus === "new"
      ? Prisma.sql`AND o.status IN ('NEW','ACCEPTED')`
      : ["preparing","ready","completed","cancelled"].includes(requestedStatus)
        ? Prisma.sql`AND o.status = ${requestedStatus.toUpperCase()}::"OrderStatus"`
        : Prisma.empty;
    const search = url.searchParams.get("search")?.trim().slice(0, 100);
    const pattern = "%" + search + "%";
    const searchFilter = search ? Prisma.sql`AND (
      o."orderNumber"::text = ${search.replace(/^#/, "")}
      OR o."customerName" ILIKE ${pattern} OR o."customerPhone" ILIKE ${pattern}
      OR EXISTS (SELECT 1 FROM "Table" t WHERE t.id = o."tableId" AND t."restaurantId" = o."restaurantId" AND t.label ILIKE ${pattern})
      OR EXISTS (SELECT 1 FROM "OrderItem" i WHERE i."orderId" = o.id AND i."nameSnapshot" ILIKE ${pattern})
    )` : Prisma.empty;

    // Page before joining items. Keep the unfiltered scan narrow and derive
    // the total from the same snapshot as the visible orders and badges.
    const [result] = await db.$queryRaw<Array<{
      orders: unknown[]; statusCounts: Record<string, number>; searchCount: number | null;
    }>>`
      WITH base AS NOT MATERIALIZED (
        SELECT * FROM "Order" WHERE "restaurantId" = ${restaurantId} AND "createdAt" >= ${createdAt.gte}
          AND ("orderType" IS DISTINCT FROM 'DELIVERY' OR status IN ('COMPLETED','CANCELLED'))
          AND left("idempotencyKey", 7) <> 'assist_'
      ), counts AS (
        SELECT status, count(*) AS n FROM base GROUP BY status
      ), matches AS (
        SELECT o.id, o."createdAt" FROM base o WHERE true ${statusFilter} ${searchFilter}
      ), tickets AS (
        SELECT id FROM matches ORDER BY "createdAt" DESC, id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}
      )
      SELECT coalesce((SELECT jsonb_object_agg(status,n) FROM counts),'{}') AS "statusCounts",
        ${search ? Prisma.sql`(SELECT count(*)::int FROM matches)` : Prisma.sql`NULL::int`} AS "searchCount",
        coalesce(jsonb_agg(jsonb_build_object(
          'id',o.id,'orderNumber',o."orderNumber",'status',o.status,'totalCents',o."totalCents",
          'receiptToken',CASE WHEN o."orderType" = 'COUNTER' THEN (
            SELECT b."shareToken" FROM "Bill" b WHERE b."counterOrderId" = o.id AND b."restaurantId" = o."restaurantId"
          ) END,
          'orderType',o."orderType",'counterRevision',o."counterRevision",'paymentMethod',o."paymentMethod",'customerName',o."customerName",
          'customerPhone',o."customerPhone",'customerEmail',o."customerEmail",
          'notes',o.notes,'createdAt',o."createdAt" AT TIME ZONE 'UTC',
          'table',CASE WHEN t.id IS NOT NULL THEN jsonb_build_object('label',t.label) END,
          'restaurant',jsonb_build_object('name',r.name,'location',r.location,'contactPhone',r."contactPhone"),
          'items',coalesce((SELECT jsonb_agg(to_jsonb(i) - 'orderId') FROM "OrderItem" i WHERE i."orderId" = o.id),'[]')
        ) ORDER BY o."createdAt" DESC, o.id DESC),'[]') AS orders
      FROM tickets p JOIN "Order" o ON o.id = p.id AND o."restaurantId" = ${restaurantId}
      JOIN "Restaurant" r ON r.id = o."restaurantId"
      LEFT JOIN "Table" t ON t.id = o."tableId" AND t."restaurantId" = o."restaurantId"
    `;
    const { statusCounts, orders, searchCount } = result;
    const total = searchCount ?? (requestedStatus === "new"
      ? (statusCounts.NEW ?? 0) + (statusCounts.ACCEPTED ?? 0)
      : statusFilter !== Prisma.empty ? statusCounts[requestedStatus.toUpperCase()] ?? 0
      : Object.values(statusCounts).reduce((sum, value) => sum + value, 0));
    const responseBody = {
      orders, pagination: { page, limit, total, hasMore: page * limit < total }, statusCounts,
    };

    return new Response(JSON.stringify(responseBody), {
      headers: {
        "Content-Type": "application/json",
        "Server-Timing": `orders;dur=${Math.round(performance.now() - started)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    return tenantErrorResponse(err);
  }
}
