import { z } from "zod";
import { db } from "@/lib/db";
import { emitOrderEvent } from "@/lib/events";
import { requireKitchenUser, tenantErrorResponse } from "@/lib/tenant";

const Body = z.object({ counterRevision: z.number().int().nonnegative().optional(), status: z.enum(["ACCEPTED", "PREPARING", "READY"]) });
const allowedFrom: Record<string, string> = { ACCEPTED: "NEW", PREPARING: "ACCEPTED", READY: "PREPARING" };

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const { userId, restaurantId } = await requireKitchenUser();
    const { status: nextStatus, counterRevision } = Body.parse(await request.json());
    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${params.id}))::text AS "locked"`;
      const order = await tx.order.findFirst({
        where: { id: params.id, restaurantId, orderType: { in: ["DINE_IN", "TAKEAWAY", "COUNTER", "DELIVERY"] } },
        select: { id: true, orderNumber: true, tableId: true, orderType: true, status: true, counterRevision: true, deliveryStatus: true, deliveryTrackingToken: true, kitchenClaimedById: true },
      });
      if (!order) return { error: "Kitchen order not found.", statusCode: 404 as const };
      if (order.orderType === "COUNTER" && (counterRevision ?? 0) !== order.counterRevision) {
        return { error: "The counter changed this ticket. Check the revised items before continuing.", statusCode: 409 as const };
      }
      if (order.orderType === "DELIVERY" && order.deliveryStatus !== "CONFIRMED") {
        return { error: "The restaurant must confirm this delivery before the kitchen can start it.", statusCode: 409 as const };
      }
      if (order.status !== allowedFrom[nextStatus]) {
        return { error: `This order is ${order.status.toLowerCase().replaceAll("_", " ")} and cannot move to ${nextStatus.toLowerCase().replaceAll("_", " ")}.`, statusCode: 409 as const };
      }
      if (order.kitchenClaimedById && order.kitchenClaimedById !== userId) {
        const owner = await tx.user.findFirst({ where: { id: order.kitchenClaimedById, restaurantId }, select: { name: true } });
        return { error: `This order is already being handled by ${owner?.name || "another kitchen team member"}.`, statusCode: 409 as const };
      }
      const changedAt = new Date();
      const updated = await tx.order.updateMany({
        where: {
          id: order.id, restaurantId, status: order.status, counterRevision: order.counterRevision,
          OR: [{ kitchenClaimedById: null }, { kitchenClaimedById: userId }],
        },
        data: {
          status: nextStatus,
          kitchenClaimedById: order.kitchenClaimedById ?? userId,
          kitchenClaimedAt: order.kitchenClaimedById ? undefined : changedAt,
          updatedAt: changedAt,
        },
      });
      if (updated.count !== 1) return { error: "Another kitchen screen updated this order. Refresh and try again.", statusCode: 409 as const };
      await tx.orderStatusHistory.create({ data: { orderId: order.id, status: nextStatus, changedBy: userId, createdAt: changedAt } });
      return { orderId: order.id, tableId: order.tableId, orderNumber: order.orderNumber, orderType: order.orderType, status: nextStatus, deliveryStatus: order.deliveryStatus, deliveryTrackingToken: order.deliveryTrackingToken, changedAt };
    }, { maxWait: 10_000, timeout: 15_000 });
    if ("error" in result) return Response.json({ error: result.error }, { status: result.statusCode });
    await emitOrderEvent({
      restaurantId,
      type: "order_updated",
      data: { counterRevision, orderId: result.orderId, tableId: result.tableId, orderNumber: result.orderNumber, status: result.status, deliveryStatus: result.deliveryStatus, orderType: result.orderType, deliveryToken: result.deliveryTrackingToken },
    });
    return Response.json({ order: { id: result.orderId, orderNumber: result.orderNumber, status: result.status, claimedBy: userId, claimedAt: result.changedAt } }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? "Invalid kitchen status." }, { status: 400 });
    return tenantErrorResponse(error);
  }
}
