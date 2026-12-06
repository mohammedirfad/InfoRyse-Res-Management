import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { emitOrderEvent } from "@/lib/events";
import { requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";

const BodySchema = z.object({ deliveryStatus: z.enum(["CONFIRMED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"]) });
const transitions: Record<string, { fromStatus: string[]; fromDelivery: string[]; status?: "ACCEPTED" | "COMPLETED" | "CANCELLED" }> = {
  CONFIRMED: { fromStatus: ["NEW"], fromDelivery: ["AWAITING_CONFIRMATION"], status: "ACCEPTED" },
  OUT_FOR_DELIVERY: { fromStatus: ["READY"], fromDelivery: ["CONFIRMED"] },
  DELIVERED: { fromStatus: ["READY"], fromDelivery: ["OUT_FOR_DELIVERY"], status: "COMPLETED" },
  CANCELLED: { fromStatus: ["NEW", "ACCEPTED", "PREPARING", "READY"], fromDelivery: ["AWAITING_CONFIRMATION", "CONFIRMED"] , status: "CANCELLED" },
};

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const { restaurantId, userId } = await requireRestaurantUser();
    const { deliveryStatus } = BodySchema.parse(await request.json());
    const transition = transitions[deliveryStatus];
    const order = await db.order.findFirst({
      where: { id: params.id, restaurantId, orderType: "DELIVERY" },
      select: { id: true, orderNumber: true, status: true, deliveryStatus: true, deliveryTrackingToken: true },
    });
    if (!order) return Response.json({ error: "Delivery order not found." }, { status: 404 });
    if (deliveryStatus === "OUT_FOR_DELIVERY") {
      const bill = await db.bill.findFirst({ where: { restaurantId, deliveryOrderId: order.id }, select: { id: true } });
      if (!bill) return Response.json({ error: "Generate and save the delivery bill before dispatching this order." }, { status: 409 });
    }
    if (!transition.fromStatus.includes(order.status) || !transition.fromDelivery.includes(order.deliveryStatus ?? "")) {
      return Response.json({ error: `This delivery cannot move from ${order.deliveryStatus ?? order.status} to ${deliveryStatus}. Refresh and try again.` }, { status: 409 });
    }

    await db.$transaction(async (tx) => {
      const updated = await tx.order.updateMany({
        where: { id: order.id, restaurantId, orderType: "DELIVERY", status: order.status, deliveryStatus: order.deliveryStatus },
        data: { deliveryStatus, ...(transition.status ? { status: transition.status } : {}) },
      });
      if (updated.count !== 1) throw new Error("DELIVERY_STATUS_CONFLICT");
      await tx.orderDeliveryStatusHistory.create({ data: { orderId: order.id, status: deliveryStatus, changedBy: userId } });
      if (transition.status) {
        await tx.orderStatusHistory.create({ data: { orderId: order.id, status: transition.status, changedBy: userId } });
      }
      if (deliveryStatus === "DELIVERED") {
        await tx.$executeRaw`UPDATE "OrderItem" SET "servedQuantity" = GREATEST(0, "quantity" - "cancelledQuantity") WHERE "orderId" = ${order.id}`;
      }
      if (deliveryStatus === "CANCELLED") {
        await tx.$executeRaw`UPDATE "OrderItem" SET "cancelledQuantity" = "quantity" WHERE "orderId" = ${order.id}`;
      }
    });

    await emitOrderEvent({
      restaurantId,
      type: "order_updated",
      data: {
        deliveryToken: order.deliveryTrackingToken,
        orderId: order.id,
        orderNumber: order.orderNumber,
        status: transition.status ?? order.status,
        deliveryStatus,
        orderType: "DELIVERY",
      },
    });
    return Response.json({ order: { ...order, status: transition.status ?? order.status, deliveryStatus } });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? "Invalid delivery status." }, { status: 400 });
    if (error instanceof Error && error.message === "DELIVERY_STATUS_CONFLICT") return Response.json({ error: "Delivery status changed while processing. Refresh and try again." }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError) console.error("[delivery:status] database update failed", error.code);
    return tenantErrorResponse(error);
  }
}
