import { editCounterOrder } from "@/lib/counterOrders";
import { lineId } from "@/lib/menuOptions";
import { orderOptionFields, priceSelections } from "@/lib/menuPricing";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { emitOrderEvent } from "@/lib/events";

const Schema = z.object({
  customerName: z.string().max(100).nullable().optional(),
  customerPhone: z.string().max(20).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  items: z.array(z.object({ ...orderOptionFields, menuItemId: z.string().uuid(), quantity: z.number().int().min(1).max(50) })).min(1).max(50),
});

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  try {
    const { restaurantId, userId } = await requireRestaurantUser();
    const input = await req.json();
    if (input?.revision !== undefined) return await editCounterOrder(restaurantId, userId, params.id, input);
    const body = Schema.parse(input);
    const current = await db.order.findFirst({ where: { id: params.id, restaurantId }, include: { tableSession: true, items: true } });
    if (!current) return Response.json({ error: "Order not found" }, { status: 404 });
    if (current.orderType === "COUNTER") return Response.json({ error: "Use the counter editor to confirm the revised total." }, { status: 409 });
    if (current.orderType === "DELIVERY") return Response.json({ error: "Edit delivery orders from Home Deliveries." }, { status: 409 });
    if (["COMPLETED", "CANCELLED"].includes(current.status) || current.tableSession?.status === "FINALIZED") return Response.json({ error: "A completed, cancelled, or billed order cannot be edited." }, { status: 409 });
    if (current.items.some((item) => item.servedQuantity > 0 || item.cancelledQuantity > 0)) return Response.json({ error: "This order has fulfillment activity. Finish the current items before editing it." }, { status: 409 });
    const menuItems = await db.menuItem.findMany({ where: { id: { in: body.items.map((i) => i.menuItemId) }, restaurantId, deletedAt: null } });
    const priced = priceSelections(menuItems, body.items);
    if ("error" in priced) return Response.json({ error: priced.error }, { status: 409 });
    const { subtotalCents } = priced;
    const updated = await db.$transaction(async (tx) => {
      const existing = new Map(current.items.map(item => [lineId(item.menuItemId ?? "", item.sizeKey), item.id]));
      for (const line of priced.lines) {
        const key = lineId(line.menuItemId, line.sizeKey);
        const id = existing.get(key);
        if (id) await tx.orderItem.update({ where: { id }, data: line });
        else await tx.orderItem.create({ data: { ...line, orderId: current.id } });
        existing.delete(key);
      }
      if (existing.size) await tx.orderItem.deleteMany({ where: { orderId: current.id, id: { in: [...existing.values()] } } });
      return tx.order.update({ where: { id: current.id }, data: {
        customerName: body.customerName?.trim() || null,
        customerPhone: body.customerPhone?.trim() || null,
        notes: body.notes?.trim() || null,
        subtotalCents, totalCents: subtotalCents,
      }, include: { items: true, table: { select: { label: true } } } });
    });
    await emitOrderEvent({ restaurantId, type: "order_updated", data: { orderId: updated.id, orderNumber: updated.orderNumber, tableId: updated.tableId, status: updated.status, totalCents: updated.totalCents, items: updated.items } });
    return Response.json({ order: updated });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? "Invalid order details" }, { status: 400 });
    return tenantErrorResponse(error);
  }
}
