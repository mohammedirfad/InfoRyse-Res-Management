import { z } from "zod";
import { db } from "@/lib/db";
import { requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { emitOrderEvent } from "@/lib/events";

const BodySchema = z.object({ status: z.enum(["SEATED", "COMPLETED", "CANCELLED"]) });

export async function POST(request: Request, { params }: { params: { id: string } }) {
  try {
    const { restaurantId } = await requireRestaurantUser();
    const { status } = BodySchema.parse(await request.json());
    const reservation = await db.tableReservation.findFirst({ where: { id: params.id, restaurantId }, select: { id: true, status: true, table: { select: { label: true } } } });
    if (!reservation) return Response.json({ error: "Reservation not found." }, { status: 404 });
    if (reservation.status === "CANCELLED" || reservation.status === "COMPLETED") return Response.json({ error: "This reservation is already closed." }, { status: 409 });
    if (status === "SEATED" && reservation.status !== "BOOKED") return Response.json({ error: "Only booked reservations can be marked seated." }, { status: 409 });
    const updated = await db.tableReservation.update({ where: { id: reservation.id }, data: { status } });
    await emitOrderEvent({ restaurantId, type: "reservation_updated", data: { reservation: { id: updated.id, tableLabel: reservation.table.label, status: updated.status } } });
    return Response.json({ reservation: updated });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? "Invalid status." }, { status: 400 });
    return tenantErrorResponse(error);
  }
}
