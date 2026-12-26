import { db } from "@/lib/db";
import { requireFastRestaurantUser, tenantErrorResponse } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { restaurantId } = await requireFastRestaurantUser();
    const [counts] = await db.$queryRaw<{ newTableOrders: number; awaitingDeliveries: number; pendingBillRequests: number }[]>`
      SELECT
        (SELECT count(*)::int FROM "Order" WHERE "restaurantId" = ${restaurantId}
          AND status = 'NEW' AND "orderType" IN ('DINE_IN','TAKEAWAY') AND "tableId" IS NOT NULL
          AND left("idempotencyKey", 7) <> 'assist_') AS "newTableOrders",
        (SELECT count(*)::int FROM "Order" WHERE "restaurantId" = ${restaurantId}
          AND "orderType" = 'DELIVERY' AND "deliveryStatus" = 'AWAITING_CONFIRMATION') AS "awaitingDeliveries",
        (SELECT count(*)::int FROM "ServiceRequest" WHERE "restaurantId" = ${restaurantId}
          AND status IN ('PENDING','IN_PROGRESS') AND 'pay_bill' = ANY(requests)) AS "pendingBillRequests"
    `;
    return Response.json(counts, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return tenantErrorResponse(error);
  }
}
