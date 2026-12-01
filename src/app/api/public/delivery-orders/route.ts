import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { checkSharedRateLimit } from "@/lib/rateLimit";
import { emitOrderEvent } from "@/lib/events";
import { capitalizeInitials } from "@/lib/nameFormat";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  slug: z.string().min(1).max(100),
  idempotencyKey: z.string().uuid(),
  customerName: z.string().trim().min(2).max(100),
  customerPhone: z.string().trim().min(10).max(20),
  deliveryAddress: z.string().trim().min(8, "Enter the complete delivery address, including house or flat, street, area and a landmark.").max(500),
  deliveryLatitude: z.number().min(-90).max(90).optional().nullable(),
  deliveryLongitude: z.number().min(-180).max(180).optional().nullable(),
  website: z.string().max(0).optional(),
  items: z.array(z.object({ menuItemId: z.string().uuid(), quantity: z.number().int().min(1).max(20) })).min(1).max(50),
})
  .refine((body) => (body.deliveryLatitude == null) === (body.deliveryLongitude == null), "Location pin must include both coordinates.")
  .refine((body) => body.deliveryAddress.length >= 8, "Enter the complete delivery address, including house or flat, street, area and a landmark.");

function clientIp(request: Request) {
  return request.headers.get("x-real-ip")?.trim()
    || request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim()
    || "unknown";
}

export async function POST(request: Request) {
  try {
    const body = BodySchema.parse(await request.json());
    if (body.website) return Response.json({ error: "Unable to place this order." }, { status: 400 });
    const phoneDigits = body.customerPhone.replace(/\D/g, "");
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      return Response.json({ error: "Enter a valid phone number." }, { status: 400 });
    }
    const phone = phoneDigits.length === 10 ? `+91${phoneDigits}` : `+${phoneDigits}`;
    const ip = clientIp(request);
    const phoneHash = createHash("sha256").update(phone).digest("hex");
    const ipBucket = ip === "unknown" ? phoneHash : ip;
    const [ipLimit, phoneLimit] = await Promise.all([
      checkSharedRateLimit(`delivery-order:ip:${ipBucket}`, 8, 10 * 60_000),
      checkSharedRateLimit(`delivery-order:phone:${phoneHash}`, 4, 60 * 60_000),
    ]);
    if (!ipLimit.allowed || !phoneLimit.allowed) {
      return Response.json({ error: "Too many order attempts. Please wait and try again." }, { status: 429 });
    }

    const restaurant = await db.restaurant.findUnique({
      where: { slug: body.slug },
      select: { id: true, isActive: true, openNow: true, discountActive: true, discountPercent: true },
    });
    if (!restaurant?.isActive) return Response.json({ error: "Restaurant is unavailable." }, { status: 404 });
    if (!restaurant.openNow) return Response.json({ error: "Restaurant is currently closed." }, { status: 409 });

    const existing = await db.order.findFirst({
      where: { idempotencyKey: body.idempotencyKey, restaurantId: restaurant.id, orderType: "DELIVERY" },
      select: { id: true, orderNumber: true, deliveryTrackingToken: true, totalCents: true },
    });
    if (existing?.deliveryTrackingToken) {
      return Response.json({ order: existing, trackingToken: existing.deliveryTrackingToken, duplicate: true }, { status: 200 });
    }

    const menuItems = await db.menuItem.findMany({
      where: { id: { in: body.items.map((item) => item.menuItemId) }, restaurantId: restaurant.id, deletedAt: null, isAvailable: true, category: { isActive: true, deletedAt: null } },
      select: { id: true, name: true, priceCents: true },
    });
    if (menuItems.length !== new Set(body.items.map((item) => item.menuItemId)).size) {
      return Response.json({ error: "One or more items are unavailable. Refresh the menu and try again." }, { status: 409 });
    }
    const menuItemById = new Map(menuItems.map((item) => [item.id, item]));
    const subtotalCents = body.items.reduce((sum, line) => sum + menuItemById.get(line.menuItemId)!.priceCents * line.quantity, 0);
    const discountPercent = restaurant.discountActive ? restaurant.discountPercent ?? 0 : 0;
    const totalCents = Math.max(0, subtotalCents - Math.round(subtotalCents * discountPercent / 100));
    const trackingToken = randomBytes(32).toString("base64url");

    let order;
    try {
      order = await db.order.create({
        data: {
          restaurantId: restaurant.id,
          customerName: capitalizeInitials(body.customerName),
          customerPhone: phone,
          orderType: "DELIVERY",
          paymentMethod: "CASH_ON_DELIVERY",
          deliveryStatus: "AWAITING_CONFIRMATION",
          deliveryAddress: body.deliveryAddress,
          deliveryLatitude: body.deliveryLatitude ?? null,
          deliveryLongitude: body.deliveryLongitude ?? null,
          deliveryTrackingToken: trackingToken,
          notes: "Cash on delivery",
          status: "NEW",
          subtotalCents,
          totalCents,
          idempotencyKey: body.idempotencyKey,
          items: { create: body.items.map((line) => {
            const item = menuItemById.get(line.menuItemId)!;
            return { menuItemId: item.id, nameSnapshot: item.name, priceCentsSnapshot: item.priceCents, quantity: line.quantity };
          }) },
          statusHistory: { create: { status: "NEW" } },
          deliveryStatusHistory: { create: { status: "AWAITING_CONFIRMATION" } },
        },
        select: { id: true, orderNumber: true, status: true, deliveryStatus: true, totalCents: true, createdAt: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const duplicate = await db.order.findFirst({ where: { idempotencyKey: body.idempotencyKey, restaurantId: restaurant.id }, select: { id: true, orderNumber: true, deliveryTrackingToken: true, totalCents: true } });
        if (duplicate?.deliveryTrackingToken) return Response.json({ order: duplicate, trackingToken: duplicate.deliveryTrackingToken, duplicate: true }, { status: 200 });
      }
      throw error;
    }

    await emitOrderEvent({
      restaurantId: restaurant.id,
      type: "order_created",
      data: {
        deliveryToken: trackingToken,
        order: { ...order, orderType: "DELIVERY", customerName: capitalizeInitials(body.customerName), customerPhone: phone, tableId: null, table: null },
      },
    });
    return Response.json({ order, trackingToken }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? "Check the order details." }, { status: 400 });
    console.error("[delivery-order:create]", error);
    return Response.json({ error: "Could not place order. Please try again." }, { status: 500 });
  }
}
