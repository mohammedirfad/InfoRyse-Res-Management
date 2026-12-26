import { db } from "@/lib/db";
import { requireFastRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { buildCustomerMenuUrl } from "@/lib/qr";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { restaurantId } = await requireFastRestaurantUser();
    const started = performance.now();
    // Pick one open session and one upcoming/current booking per table first.
    // Aggregate independently so joining requests cannot multiply order totals.
    const rows = await db.$queryRaw<Array<{
      id: string; label: string; section: string | null; capacity: number | null;
      status: string; qrToken: string; slug: string; restaurantPhone: string | null;
      hasActiveSession: boolean; activeOrderCount: number; newOrderCount: number;
      activeSubtotalCents: number; pendingBillRequestCount: number;
      reservationId: string | null; customerName: string; customerPhone: string;
      guestCount: number; startsAt: Date; endsAt: Date;
    }>>`
      WITH requests AS (
        SELECT "tableId", count(*)::int AS pending FROM "ServiceRequest"
        WHERE "restaurantId" = ${restaurantId} AND status IN ('PENDING','IN_PROGRESS')
          AND 'pay_bill' = ANY(requests) GROUP BY "tableId"
      )
      SELECT t.id, t.label, t.section, t.capacity, t."qrToken", r.slug,
        r."contactPhone" AS "restaurantPhone", s.id IS NOT NULL AS "hasActiveSession",
        a.active AS "activeOrderCount", a.fresh AS "newOrderCount", a.subtotal AS "activeSubtotalCents",
        coalesce(q.pending, 0) AS "pendingBillRequestCount",
        b.id AS "reservationId", b."customerName", b."customerPhone", b."guestCount", b."startsAt", b."endsAt",
        CASE WHEN a.active > 0 OR b.status = 'SEATED' THEN 'OCCUPIED'
             WHEN b."startsAt" <= (now() AT TIME ZONE 'UTC') THEN 'RESERVED' ELSE t.status::text END AS status
      FROM "Table" t JOIN "Restaurant" r ON r.id = t."restaurantId"
      LEFT JOIN requests q ON q."tableId" = t.id
      LEFT JOIN LATERAL (
        SELECT id FROM "TableSession" WHERE "restaurantId" = t."restaurantId" AND "tableId" = t.id
          AND status = 'OPEN' ORDER BY "createdAt" DESC, id DESC LIMIT 1
      ) s ON true
      LEFT JOIN LATERAL (
        SELECT * FROM "TableReservation" WHERE "restaurantId" = t."restaurantId" AND "tableId" = t.id
          AND status IN ('BOOKED','SEATED') AND "endsAt" > (now() AT TIME ZONE 'UTC')
        ORDER BY "startsAt", id LIMIT 1
      ) b ON true
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS active, (count(*) FILTER (WHERE status = 'NEW'))::int AS fresh,
          coalesce(sum("subtotalCents"), 0)::float8 AS subtotal
        FROM "Order" WHERE "tableSessionId" = s.id AND "restaurantId" = t."restaurantId"
          AND status NOT IN ('CANCELLED','COMPLETED') AND left("idempotencyKey", 7) <> 'assist_'
      ) a
      WHERE t."restaurantId" = ${restaurantId} AND t."deletedAt" IS NULL ORDER BY t.label
    `;
    const mapped = rows.map(({ slug, reservationId, customerName, customerPhone, guestCount, startsAt, endsAt, ...table }) => ({
      ...table,
      menuUrl: buildCustomerMenuUrl(slug, table.qrToken),
      reservation: reservationId ? { id: reservationId, customerName, customerPhone, guestCount, startsAt, endsAt } : null,
    }));

    return new Response(JSON.stringify({ tables: mapped }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "private, no-store",
        "Server-Timing": `tables;dur=${Math.round(performance.now() - started)}`,
      },
    });
  } catch (err) {
    return tenantErrorResponse(err);
  }
}
