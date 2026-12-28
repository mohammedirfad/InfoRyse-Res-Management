import { orderOptionFields, priceSelections } from "@/lib/menuPricing";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { emitOrderEvent } from "@/lib/events";
import { getOrCreateCurrentTableSession } from "@/lib/tableSessions";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  tableId:       z.string().uuid().optional(),
  customerName:  z.string().max(100).optional(),
  customerPhone: z.string().max(20).optional(),
  notes:         z.string().max(500).optional(),
  orderType:     z.enum(["DINE_IN","TAKEAWAY"]).default("DINE_IN"),
  paymentMethod: z.enum(["PAY_AT_RESTAURANT","UPI","CARD","WALLET"]).default("PAY_AT_RESTAURANT"),
  items: z.array(z.object({
    ...orderOptionFields, menuItemId: z.string().uuid(),
    quantity:   z.number().int().min(1).max(50),
  })).min(1).max(50),
});

/**
 * Staff / Owner — create a manual order from the admin panel.
 * Bypasses the table-occupied gate since staff are physically present.
 */
export async function POST(req: Request) {
  try {
    const { restaurantId, userId } = await requireRestaurantUser();
    const body = BodySchema.parse(await req.json());

    // Validate table belongs to this restaurant if provided
    if (body.tableId) {
      const table = await db.table.findFirst({ where: { id: body.tableId, restaurantId } });
      if (!table) return Response.json({ error: "Table not found" }, { status: 404 });
    }

    // Re-price from DB (same as customer flow — never trust client prices)
    const menuItems = await db.menuItem.findMany({
      where: { id: { in: body.items.map(i=>i.menuItemId) }, restaurantId, deletedAt: null },
    });
    const priced = priceSelections(menuItems, body.items);
    if ("error" in priced) return Response.json({ error: priced.error }, { status: 409 });
    const { subtotalCents } = priced;

    const order = await db.$transaction(async tx => {
      let tableSessionId: string | null = null;
      if (body.tableId) {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${body.tableId}))::text AS "locked"`;
        const session = await getOrCreateCurrentTableSession(tx, body.tableId, restaurantId);
        tableSessionId = session.id;
        // ensure table is marked OCCUPIED
        await tx.table.update({ where: { id: body.tableId }, data: { status: "OCCUPIED" } });
      }

      return tx.order.create({
        data: {
          restaurantId,
          tableId:       body.tableId,
          tableSessionId,
          customerName:  body.customerName,
          customerPhone: body.customerPhone,
          notes:         body.notes,
          orderType:     body.orderType,
          paymentMethod: body.paymentMethod,
          status:        "ACCEPTED", // staff-created orders auto-accept
          subtotalCents,
          totalCents: subtotalCents,
          idempotencyKey:`manual_${userId}_${Date.now()}`,
          createdByStaff: userId,
          items: { create: priced.lines },
          statusHistory: {
            create: [
              { status: "NEW",      createdAt: new Date(Date.now()-1000), changedBy: userId },
              { status: "ACCEPTED", changedBy: userId },
            ],
          },
        },
        include: { items: true, table: true },
      });
    });

    await emitOrderEvent({
      restaurantId,
      type: "order_created",
      data: order,
    });

    return Response.json({ order }, { status: 201 });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: err.issues[0].message }, { status: 400 });
    return tenantErrorResponse(err);
  }
}
