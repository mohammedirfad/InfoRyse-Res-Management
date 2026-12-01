import { db } from "@/lib/db";
import { requireFastRestaurantUser, tenantErrorResponse } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { restaurantId } = await requireFastRestaurantUser();
    const reservations = await db.tableReservation.findMany({
      where: { restaurantId, startsAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) } },
      orderBy: { startsAt: "asc" }, take: 150,
      select: { id: true, customerName: true, customerPhone: true, guestCount: true, startsAt: true, endsAt: true, status: true, createdAt: true, table: { select: { label: true, section: true } } },
    });
    return Response.json({ reservations }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return tenantErrorResponse(error); }
}
