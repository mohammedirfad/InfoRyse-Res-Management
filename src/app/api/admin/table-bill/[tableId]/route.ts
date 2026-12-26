import { db } from "@/lib/db";
import { requireFastRestaurantUser, requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { readTableBill } from "@/lib/tableBillSnapshot";
import { getOrCreateCurrentTableSession } from "@/lib/tableSessions";
import { calculateTaxBreakdown, getTaxRates, taxSummary } from "@/lib/taxes";
import { z } from "zod";

export const dynamic = "force-dynamic";

const PackingBody = z.object({ tableSessionId: z.string().uuid(), packingCents: z.number().int().min(0).max(1_000_000) });

export async function PATCH(req: Request, { params }: { params: { tableId: string } }) {
  try {
    const { restaurantId } = await requireRestaurantUser();
    const body = PackingBody.parse(await req.json());
    const result = await db.tableSession.updateMany({ where: { id: body.tableSessionId, tableId: params.tableId, restaurantId, status: "OPEN" }, data: { packingCents: body.packingCents } });
    if (!result.count) return Response.json({ error: "This table session is no longer open." }, { status: 409 });
    return Response.json({ packingCents: body.packingCents });
  } catch (err) {
    if (err instanceof z.ZodError) return Response.json({ error: "Enter a valid optional charge." }, { status: 400 });
    return tenantErrorResponse(err);
  }
}

/**
 * GET /api/admin/table-bill/{tableId}
 * Returns the open TableSession for a table with all its orders grouped.
 * Used by the admin bill panel to show the running tab for a table.
 */
export async function GET(
  _req: Request,
  { params }: { params: { tableId: string } }
) {
  try {
    const started = performance.now();
    // The snapshot checks restaurant activity in the same query as the table.
    const { restaurantId } = await requireFastRestaurantUser();
    const snapshot = await readTableBill(db, restaurantId, params.tableId);
    if (!snapshot) return Response.json({ error: "Table not found" }, { status: 404 });
    const { table, restaurant } = snapshot;
    let { session, preparedBill } = snapshot;

    // Legacy orders may predate shared sessions. Only enter the repair
    // transaction when an unlinked order exists, then re-check under lock.
    if (snapshot.hasUnlinked) {
      const unlinked = {
        restaurantId, tableId: params.tableId, tableSessionId: null,
        status: { in: ["NEW", "ACCEPTED", "PREPARING", "READY"] as import("@prisma/client").OrderStatus[] },
        createdAt: { gte: new Date(Date.now() - 4 * 60 * 60 * 1000) },
      };
      const repaired = await db.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tableId}))::text AS "locked"`;
        if (await tx.order.findFirst({ where: unlinked, select: { id: true } })) {
          const current = await getOrCreateCurrentTableSession(tx, params.tableId, restaurantId);
          await tx.order.updateMany({ where: unlinked, data: { tableSessionId: current.id } });
          await tx.table.updateMany({ where: { id: params.tableId, restaurantId }, data: { status: "OCCUPIED" } });
        }
        return readTableBill(tx, restaurantId, params.tableId);
      });
      if (!repaired) return Response.json({ error: "Table not found" }, { status: 404 });
      session = repaired.session;
      preparedBill = repaired.preparedBill;
      table.status = repaired.table.status;
    }
    if (!session?.orders.length) {
      return new Response(
        JSON.stringify({
          session: null,
          table,
          restaurant: {
            name: restaurant?.name ?? "Restaurant",
            taxName: restaurant?.taxName ?? "GST",
            taxPercent: restaurant?.taxPercent ?? 5,
          },
        }),
        {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "private, no-store",
            "Server-Timing": `bill;dur=${Math.round(performance.now() - started)}`,
          },
        }
      );
    }

    // Aggregate all items across all orders in this session
    const allItems: Record<string, {
      name: string; unitPrice: number; quantity: number; subtotal: number;
    }> = {};

    for (const order of session.orders) {
      for (const item of order.items) {
        const servedQuantity = Math.max(0, Math.min(item.quantity, item.servedQuantity));
        if (servedQuantity < 1) continue;
        const key = item.nameSnapshot + ":" + item.priceCentsSnapshot;
        if (allItems[key]) {
          allItems[key].quantity += servedQuantity;
          allItems[key].subtotal += item.priceCentsSnapshot * servedQuantity;
        } else {
          allItems[key] = {
            name:      item.nameSnapshot,
            unitPrice: item.priceCentsSnapshot,
            quantity:  servedQuantity,
            subtotal:  item.priceCentsSnapshot * servedQuantity,
          };
        }
      }
    }

    const subtotalCents = Object.values(allItems).reduce((s, i) => s + i.subtotal, 0);

    const hasDiscount = Boolean(restaurant?.discountActive && (restaurant?.discountPercent ?? 0) > 0);
    const discountPercent = hasDiscount ? (restaurant?.discountPercent ?? 0) : 0;
    const discountCents = hasDiscount ? Math.round(subtotalCents * (discountPercent / 100)) : 0;
    const discountedSubtotal = Math.max(0, subtotalCents - discountCents);

    const taxBreakdown = calculateTaxBreakdown(discountedSubtotal, getTaxRates(restaurant?.taxName, restaurant?.taxPercent, restaurant?.additionalTaxes));
    const { taxPercent, taxName, taxCents } = taxSummary(taxBreakdown);
    const packingCents = session.packingCents ?? 0;
    const totalCents = discountedSubtotal + taxCents + packingCents;

    return new Response(
      JSON.stringify({
        session: {
          id:           session.id,
          status:       session.status,
          createdAt:    session.createdAt,
          billRequestedAt: session.billRequestedAt,
          billCustomerPhone: preparedBill?.customerPhone ?? null,
          billCustomerEmail: preparedBill?.customerEmail ?? null,
          orderCount:   session.orders.length,
          orders:       session.orders.map((o) => ({
            id:           o.id,
            orderNumber:  o.orderNumber,
            status:       o.status,
            createdAt:    o.createdAt,
            customerName: o.customerName,
            customerPhone: o.customerPhone,
            customerEmail: o.customerEmail,
            subtotal:     o.subtotalCents,
            items:        o.items,
          })),
          aggregatedItems: Object.values(allItems),
          subtotalCents,
          discountCents,
          discountPercent,
          discountName: hasDiscount ? (restaurant?.discountName ?? "Special Offer") : null,
          taxPercent,
          taxName,
          taxCents,
          taxBreakdown,
          packingCents,
          totalCents,
        },
        table,
        restaurant: {
          name: restaurant?.name ?? "Restaurant",
          taxName,
          taxPercent,
        },
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "private, no-store",
          "Server-Timing": `bill;dur=${Math.round(performance.now() - started)}`,
        },
      }
    );
  } catch (err) {
    return tenantErrorResponse(err);
  }
}
