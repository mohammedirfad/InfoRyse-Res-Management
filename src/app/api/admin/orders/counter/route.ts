import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { emitOrderEvent } from "@/lib/events";
import { orderOptionFields, priceSelections } from "@/lib/menuPricing";
import { counterDraft, receiptSelect, ticketSelect } from "@/lib/counterOrders";
import { counterTotals } from "@/lib/counterTotals";

export const dynamic = "force-dynamic";

const settingsSelect = {
  name: true, taxName: true, taxPercent: true, additionalTaxes: true,
  discountActive: true, discountPercent: true, discountName: true,
};
const schema = z.object({
  idempotencyKey: z.string().uuid(),
  customerName: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
  paymentMethod: z.enum(["CASH", "UPI", "CARD"]),
  paymentReceived: z.literal(true),
  expectedTotalCents: z.number().int().min(0).max(2147483647),
  items: z.array(z.object({
    ...orderOptionFields, menuItemId: z.string().uuid(), quantity: z.number().int().min(1).max(50),
    expectedPriceCents: z.number().int().nonnegative(),
  })).min(1).max(50),
});

export async function GET(request: Request) {
  try {
    const { restaurantId } = await requireRestaurantUser();
    const editId = new URL(request.url).searchParams.get("edit");
    const [restaurant, categories, draft] = await Promise.all([
      db.restaurant.findUnique({ where: { id: restaurantId }, select: settingsSelect }),
      db.category.findMany({
        where: { restaurantId, isActive: true, deletedAt: null },
        select: { id: true, name: true }, orderBy: [{ position: "asc" }, { id: "asc" }],
      }),
      editId ? counterDraft(restaurantId, editId) : null,
    ]);
    if (editId && !draft) return Response.json({ error: "This counter order is unavailable or already closed." }, { status: 409 });
    return Response.json({ restaurant, categories, draft }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return tenantErrorResponse(error);
  }
}

export async function POST(req: Request) {
  try {
    const { restaurantId, userId } = await requireRestaurantUser();
    const body = schema.parse(await req.json());
    const idempotencyKey = `counter:${restaurantId}:${userId}:${body.idempotencyKey}`;
    const lookup = () => db.order.findFirst({
      where: { restaurantId, idempotencyKey, orderType: "COUNTER" },
      select: { id: true, orderNumber: true, counterBill: { select: receiptSelect } },
    });
    const replay = (order: NonNullable<Awaited<ReturnType<typeof lookup>>>) =>
      Response.json({ orderId: order.id, orderNumber: order.orderNumber, bill: order.counterBill, duplicate: true });
    const [existing, menu, restaurant] = await Promise.all([
      lookup(),
      db.menuItem.findMany({
        where: { id: { in: body.items.map(i => i.menuItemId) }, restaurantId, deletedAt: null, isAvailable: true,
          category: { restaurantId, isActive: true, deletedAt: null } },
        select: { id: true, name: true, priceCents: true, isAvailable: true, isCombo: true, sizes: true },
      }),
      db.restaurant.findUnique({ where: { id: restaurantId }, select: settingsSelect }),
    ]);
    if (existing) return replay(existing);
    if (!restaurant) return Response.json({ error: "Restaurant not found." }, { status: 404 });
    const priced = priceSelections(menu, body.items);
    if ("error" in priced) return Response.json({ error: priced.error }, { status: 409 });
    const totals = counterTotals(priced.subtotalCents, restaurant);
    if (totals.totalCents !== body.expectedTotalCents) {
      return Response.json({ error: "The total changed. Refresh the counter and verify the payment amount." }, { status: 409 });
    }
    const itemsJson = JSON.stringify(priced.lines.map(line => ({
      name: line.nameSnapshot, quantity: line.quantity, unitPrice: line.priceCentsSnapshot,
      subtotal: line.priceCentsSnapshot * line.quantity,
    })));
    const paidAt = new Date();
    let result;
    try {
      result = await db.$transaction(async tx => {
        // The order-number trigger holds this restaurant's row lock through
        // commit, serializing bill numbers with table and delivery billing.
        const order = await tx.order.create({
          data: {
            restaurantId, idempotencyKey, orderType: "COUNTER", status: "ACCEPTED", createdByStaff: userId,
            customerName: body.customerName || null, notes: body.notes || null, paymentMethod: body.paymentMethod,
            subtotalCents: totals.subtotalCents, totalCents: totals.totalCents,
            items: { create: priced.lines },
            statusHistory: { create: { status: "ACCEPTED", changedBy: userId } },
          },
          select: ticketSelect,
        });
        const last = await tx.bill.findFirst({ where: { restaurantId }, orderBy: { billNumber: "desc" }, select: { billNumber: true } });
        const bill = await tx.bill.create({
          data: {
            restaurantId, counterOrderId: order.id, billNumber: (last?.billNumber ?? 1000) + 1,
            tableLabel: `Counter #${order.orderNumber}`, customerName: order.customerName,
            paymentStatus: "PAID", paymentMethod: body.paymentMethod, paidAt, itemsJson, ...totals,
            shareToken: randomBytes(32).toString("base64url"),
          },
          select: receiptSelect,
        });
        return { order, bill };
      }, { maxWait: 10000, timeout: 15000 });
    } catch (error) {
      // Covers a simultaneous retry and an uncertain commit acknowledgement.
      const previous = await lookup();
      if (previous) return replay(previous);
      throw error;
    }
    const { order, bill } = result;
    await Promise.allSettled([
      emitOrderEvent({ restaurantId, type: "order_created", data: order }),
      emitOrderEvent({ restaurantId, type: "bill_updated", data: { orderNumber: order.orderNumber, billNumber: bill.billNumber, paymentStatus: "PAID" } }),
    ]);
    return Response.json({ orderId: order.id, orderNumber: order.orderNumber, bill }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0].message }, { status: 400 });
    return tenantErrorResponse(error);
  }
}
