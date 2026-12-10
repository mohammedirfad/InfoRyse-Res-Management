import { db } from "@/lib/db";
import { requireFastRestaurantUser, tenantErrorResponse } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { restaurantId } = await requireFastRestaurantUser();
    const [newTableOrders, awaitingDeliveries, pendingBillRequests] = await Promise.all([
      db.order.count({
        where: {
          restaurantId,
          orderType: { in: ["DINE_IN", "TAKEAWAY"] },
          status: "NEW",
          tableId: { not: null },
          NOT: { idempotencyKey: { startsWith: "assist_" } },
        },
      }),
      db.order.count({ where: { restaurantId, orderType: "DELIVERY", deliveryStatus: "AWAITING_CONFIRMATION" } }),
      db.serviceRequest.count({
        where: { restaurantId, status: { in: ["PENDING", "IN_PROGRESS"] }, requests: { has: "pay_bill" } },
      }),
    ]);
    return Response.json({ newTableOrders, awaitingDeliveries, pendingBillRequests }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return tenantErrorResponse(error);
  }
}
