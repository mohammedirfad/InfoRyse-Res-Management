import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { getPublicAppUrl } from "@/lib/appUrl";
import { calculateTaxBreakdown, getTaxRates, taxSummary } from "@/lib/taxes";
import { emitOrderEvent } from "@/lib/events";

const BodySchema = z.object({
  deliveryChargeCents: z.number().int().min(0).max(10_000_000).default(0),
  packagingChargeCents: z.number().int().min(0).max(10_000_000).default(0),
});

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const { restaurantId } = await requireRestaurantUser();
    const body = BodySchema.parse(await request.json());
    const result = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${params.id}))::text AS "locked"`;
      const order = await tx.order.findFirst({
        where: { id: params.id, restaurantId, orderType: "DELIVERY" },
        select: {
          id: true, orderNumber: true, status: true, deliveryStatus: true, deliveryTrackingToken: true,
          customerName: true, customerPhone: true, subtotalCents: true, totalCents: true,
          items: { select: { nameSnapshot: true, quantity: true, priceCentsSnapshot: true } },
        },
      });
      if (!order) return { error: "Delivery order not found.", status: 404 as const };

      const existing = await tx.bill.findFirst({
        where: { restaurantId, deliveryOrderId: order.id },
        select: { id: true, billNumber: true, totalCents: true, paymentStatus: true, shareToken: true, createdAt: true },
      });
      if (existing) return { bill: existing, duplicate: true as const, deliveryTrackingToken: order.deliveryTrackingToken, orderNumber: order.orderNumber };
      if (order.status !== "READY" || order.deliveryStatus !== "CONFIRMED") {
        return { error: "The delivery bill can be generated once the order is ready.", status: 409 as const };
      }
      if (order.items.length === 0) return { error: "This order has no items to bill.", status: 409 as const };

      // Serialize bill-number assignment within this restaurant.
      await tx.$queryRaw`SELECT "id" FROM "Restaurant" WHERE "id" = ${restaurantId} FOR UPDATE`;
      const restaurant = await tx.restaurant.findUnique({
        where: { id: restaurantId },
        select: { taxName: true, taxPercent: true, additionalTaxes: true, discountName: true },
      });
      if (!restaurant) return { error: "Restaurant not found.", status: 404 as const };

      const deliveryChargeCents = body.deliveryChargeCents;
      const packagingChargeCents = body.packagingChargeCents;
      const additionalCents = deliveryChargeCents + packagingChargeCents;
      const discountCents = Math.max(0, Math.min(order.subtotalCents, order.subtotalCents - order.totalCents));
      const discountPercent = order.subtotalCents > 0 ? Math.round(discountCents / order.subtotalCents * 10_000) / 100 : 0;
      const subtotalCents = order.subtotalCents + additionalCents;
      const taxableCents = Math.max(0, subtotalCents - discountCents);
      const taxBreakdown = calculateTaxBreakdown(taxableCents, getTaxRates(restaurant.taxName, restaurant.taxPercent, restaurant.additionalTaxes));
      const { taxName, taxPercent, taxCents } = taxSummary(taxBreakdown);
      const items = order.items.map((item) => ({
        name: item.nameSnapshot,
        quantity: item.quantity,
        unitPrice: item.priceCentsSnapshot,
        subtotal: item.priceCentsSnapshot * item.quantity,
      }));
      if (deliveryChargeCents > 0) items.push({ name: "Delivery charge", quantity: 1, unitPrice: deliveryChargeCents, subtotal: deliveryChargeCents });
      if (packagingChargeCents > 0) items.push({ name: "Packaging / container charge", quantity: 1, unitPrice: packagingChargeCents, subtotal: packagingChargeCents });

      const latestBill = await tx.bill.findFirst({ where: { restaurantId }, orderBy: { billNumber: "desc" }, select: { billNumber: true } });
      const bill = await tx.bill.create({
        data: {
          restaurantId,
          deliveryOrderId: order.id,
          billNumber: (latestBill?.billNumber ?? 1000) + 1,
          tableLabel: `Delivery #${order.orderNumber}`,
          customerName: order.customerName,
          customerPhone: order.customerPhone,
          orderCount: 1,
          subtotalCents,
          discountCents,
          discountPercent,
          discountName: discountCents > 0 ? restaurant.discountName ?? "Discount" : null,
          taxCents,
          taxPercent,
          taxName,
          taxBreakdown,
          packingCents: 0,
          totalCents: taxableCents + taxCents,
          paymentMethod: "CASH",
          paymentStatus: "PENDING",
          itemsJson: JSON.stringify(items),
          shareToken: randomBytes(32).toString("base64url"),
        },
        select: { id: true, billNumber: true, totalCents: true, paymentStatus: true, shareToken: true, createdAt: true },
      });
      return { bill, duplicate: false as const, deliveryTrackingToken: order.deliveryTrackingToken, orderNumber: order.orderNumber };
    }, { maxWait: 10_000, timeout: 20_000 });

    if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
    const billUrl = result.bill.shareToken ? `${getPublicAppUrl(request.url)}/bill/${result.bill.shareToken}` : null;
    if (!result.duplicate && result.deliveryTrackingToken) {
      void emitOrderEvent({ restaurantId, type: "bill_updated", data: { deliveryToken: result.deliveryTrackingToken, orderNumber: result.orderNumber, billNumber: result.bill.billNumber, shareToken: result.bill.shareToken, paymentStatus: result.bill.paymentStatus } });
    }
    return Response.json({ bill: result.bill, billUrl, duplicate: result.duplicate }, { status: result.duplicate ? 200 : 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? "Check the extra charges." }, { status: 400 });
    console.error("[delivery:bill] Could not generate delivery bill", error);
    return tenantErrorResponse(error);
  }
}
