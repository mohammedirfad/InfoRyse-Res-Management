import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { checkSharedRateLimit } from "@/lib/rateLimit";
import { emitOrderEvent } from "@/lib/events";
import { capitalizeInitials } from "@/lib/nameFormat";

const BodySchema = z.object({
  slug: z.string().min(1).max(100), tableId: z.string().uuid(),
  customerName: z.string().trim().min(2).max(100), customerPhone: z.string().trim().min(10).max(20),
  guestCount: z.number().int().min(1).max(30), startsAt: z.string().datetime({ offset: true }), idempotencyKey: z.string().uuid(),
});
const SLOT_MS = 90 * 60_000;

export async function POST(request: Request) {
  try {
    const body = BodySchema.parse(await request.json());
    const phoneDigits = body.customerPhone.replace(/\D/g, "");
    if (phoneDigits.length < 10 || phoneDigits.length > 15) return Response.json({ error: "Enter a valid phone number." }, { status: 400 });
    const phone = phoneDigits.length === 10 ? `+91${phoneDigits}` : `+${phoneDigits}`;
    const ip = request.headers.get("x-real-ip")?.trim() || request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
    const phoneHash = createHash("sha256").update(phone).digest("hex");
    const [ipLimit, phoneLimit] = await Promise.all([
      checkSharedRateLimit(`table-reservation:ip:${ip === "unknown" ? phoneHash : ip}`, 10, 10 * 60_000),
      checkSharedRateLimit(`table-reservation:phone:${phoneHash}`, 5, 60 * 60_000),
    ]);
    if (!ipLimit.allowed || !phoneLimit.allowed) return Response.json({ error: "Too many booking attempts. Please wait and try again." }, { status: 429 });

    const restaurant = await db.restaurant.findUnique({ where: { slug: body.slug }, select: { id: true, isActive: true } });
    if (!restaurant?.isActive) return Response.json({ error: "Restaurant not found." }, { status: 404 });
    const table = await db.table.findFirst({ where: { id: body.tableId, restaurantId: restaurant.id, deletedAt: null }, select: { id: true, label: true, status: true, capacity: true } });
    if (!table) return Response.json({ error: "This table is no longer available." }, { status: 404 });
    if (table.capacity != null && body.guestCount > table.capacity) return Response.json({ error: `This table seats up to ${table.capacity} guests.` }, { status: 400 });
    const startsAt = new Date(body.startsAt);
    const endsAt = new Date(startsAt.getTime() + SLOT_MS);
    if (startsAt.getTime() < Date.now() + 5 * 60_000 || startsAt.getTime() > Date.now() + 60 * 24 * 60 * 60_000) {
      return Response.json({ error: "Choose a time at least 5 minutes from now and within the next 60 days." }, { status: 400 });
    }
    const existing = await db.tableReservation.findUnique({ where: { idempotencyKey: body.idempotencyKey } });
    if (existing) return Response.json({ reservation: existing, duplicate: true }, { status: 200 });

    const result = await db.$transaction(async (tx) => {
      // The lock is held until commit; all app instances serialize bookings per table.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${table.id}))::text AS "locked"`;
      const retry = await tx.tableReservation.findUnique({ where: { idempotencyKey: body.idempotencyKey }, select: { id: true, tableId: true, customerName: true, customerPhone: true, guestCount: true, startsAt: true, endsAt: true, status: true } });
      if (retry) return { reservation: retry, duplicate: true };
      const currentTable = await tx.table.findFirst({ where: { id: table.id, restaurantId: restaurant.id, deletedAt: null } });
      if (!currentTable || currentTable.status === "RESERVED" || currentTable.status === "OUT_OF_SERVICE") throw new Error("TABLE_UNAVAILABLE");
      const collision = await tx.tableReservation.findFirst({
        where: { tableId: table.id, restaurantId: restaurant.id, status: { in: ["BOOKED", "SEATED"] }, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
        select: { id: true },
      });
      if (collision) throw new Error("SLOT_TAKEN");
      if (currentTable.status === "OCCUPIED" && startsAt.getTime() < Date.now() + SLOT_MS) throw new Error("TABLE_OCCUPIED");
      const created = await tx.tableReservation.create({ data: {
        restaurantId: restaurant.id, tableId: table.id, customerName: capitalizeInitials(body.customerName), customerPhone: phone,
        guestCount: body.guestCount, startsAt, endsAt, idempotencyKey: body.idempotencyKey,
      }, select: { id: true, tableId: true, customerName: true, customerPhone: true, guestCount: true, startsAt: true, endsAt: true, status: true } });
      return { reservation: created, duplicate: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    if (!result.duplicate) await emitOrderEvent({ restaurantId: restaurant.id, type: "reservation_created", data: { reservation: { id: result.reservation.id, tableLabel: table.label, startsAt: result.reservation.startsAt, status: result.reservation.status } } });
    return Response.json({ reservation: result.reservation, duplicate: result.duplicate }, { status: result.duplicate ? 200 : 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? "Check the booking details." }, { status: 400 });
    if (error instanceof Error && error.message === "SLOT_TAKEN") return Response.json({ error: "That table was just booked for this time. Please choose another table or time." }, { status: 409 });
    if (error instanceof Error && error.message === "TABLE_OCCUPIED") return Response.json({ error: "This table is currently occupied. Choose a later time." }, { status: 409 });
    if (error instanceof Error && error.message === "TABLE_UNAVAILABLE") return Response.json({ error: "This table is unavailable for booking. Please select another table." }, { status: 409 });
    console.error("[table-reservation:create]", error);
    return Response.json({ error: "Could not complete the reservation. Please try again." }, { status: 500 });
  }
}
