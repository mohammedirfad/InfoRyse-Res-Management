import { db } from "@/lib/db";

export type DashboardData = {
  restaurantId: string;
  day: string;
  orders: Array<{
    id: string; orderNumber: number; status: string; totalCents: number;
    orderType: string | null; customerName: string | null; table: { label: string } | null;
  }>;
  statusCounts: Record<string, number>;
  hourlySales: Record<string, number>;
  yesterdayCount: number;
  yesterdaySales: number;
  topDishes: [string, number][];
};

// Prisma stores UTC timestamps without a time zone. Compare the indexed column
// with UTC boundaries, and convert only the displayed hour to restaurant time.
export async function getDashboard(restaurantId: string, now = new Date()): Promise<DashboardData> {
  const day = new Date(now.getTime() + 330 * 60000).toISOString().slice(0, 10);
  const today = new Date(day + "T00:00:00+05:30");
  const yesterday = new Date(today.getTime() - 86400000);
  const tomorrow = new Date(today.getTime() + 86400000);
  // A single snapshot keeps the status chart, sales and latest tickets in sync.
  const [data] = await db.$queryRaw<Omit<DashboardData, "restaurantId" | "day">[]>`
    WITH recent AS (
      SELECT id, "createdAt", "status", "totalCents", "tableId", "orderNumber", "orderType", "customerName"
      FROM "Order"
      WHERE "restaurantId" = ${restaurantId} AND "createdAt" >= ${yesterday} AND "createdAt" < ${tomorrow}
        AND left("idempotencyKey", 7) <> 'assist_'
    ), current_day AS (
      SELECT * FROM recent WHERE "createdAt" >= ${today}
    ), hours AS (
      SELECT extract(hour FROM "createdAt" + interval '330 minutes')::int AS hour, sum("totalCents") AS cents
      FROM current_day WHERE status <> 'CANCELLED' GROUP BY 1
    ), dishes AS (
      SELECT i."nameSnapshot" AS name, sum(greatest(0, i.quantity - i."cancelledQuantity")) AS qty
      FROM current_day o JOIN "OrderItem" i ON i."orderId" = o.id
      WHERE o.status <> 'CANCELLED' AND i.quantity > i."cancelledQuantity"
      GROUP BY 1 ORDER BY qty DESC, name LIMIT 4
    ), latest AS (
      SELECT * FROM recent ORDER BY "createdAt" DESC, id DESC LIMIT 6
    )
    SELECT
      count(*)::int AS "yesterdayCount",
      coalesce(sum("totalCents") FILTER (WHERE status <> 'CANCELLED'), 0)::float8 AS "yesterdaySales",
      coalesce((SELECT jsonb_object_agg(status, n) FROM
        (SELECT status, count(*) AS n FROM current_day GROUP BY status) s), '{}') AS "statusCounts",
      coalesce((SELECT jsonb_object_agg(hour, cents) FROM hours), '{}') AS "hourlySales",
      coalesce((SELECT jsonb_agg(jsonb_build_array(name, qty) ORDER BY qty DESC, name) FROM dishes), '[]') AS "topDishes",
      coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', o.id, 'orderNumber', o."orderNumber", 'orderType', o."orderType", 'status', o.status,
        'totalCents', o."totalCents", 'customerName', o."customerName",
        'table', CASE WHEN t.id IS NOT NULL THEN jsonb_build_object('label', t.label) END
      ) ORDER BY o."createdAt" DESC, o.id DESC)
        FROM latest o LEFT JOIN "Table" t ON t.id = o."tableId" AND t."restaurantId" = ${restaurantId}
      ), '[]') AS orders
    FROM recent WHERE "createdAt" < ${today}
  `;
  return { ...data, day, restaurantId };
}
