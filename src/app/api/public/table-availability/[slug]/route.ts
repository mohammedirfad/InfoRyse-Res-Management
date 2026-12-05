import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: { slug: string } }) {
  try {
    const restaurant = await db.restaurant.findUnique({
      where: { slug: params.slug },
      select: { id: true, name: true, isActive: true, contactPhone: true, logoUrl: true, location: true },
    });
    if (!restaurant?.isActive) return Response.json({ error: "Restaurant not found." }, { status: 404 });
    const tables = await db.table.findMany({
      where: { restaurantId: restaurant.id, deletedAt: null },
      orderBy: { label: "asc" },
      select: {
        id: true, label: true, section: true, capacity: true, status: true,
        sessions: { where: { status: "OPEN" }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true } },
      },
    });
    const sessionIds = tables.flatMap((table) => table.sessions.map((session) => session.id));
    const activeOrders = sessionIds.length ? await db.order.groupBy({
      by: ["tableSessionId"],
      where: { tableSessionId: { in: sessionIds }, status: { notIn: ["CANCELLED", "COMPLETED"] } },
      _count: { _all: true },
    }) : [];
    const occupiedSessions = new Set(activeOrders.filter((row) => row._count._all > 0).map((row) => row.tableSessionId));
    const url = new URL(request.url);
    const requestedStart = url.searchParams.get("startsAt");
    const slotStart = requestedStart ? new Date(requestedStart) : new Date();
    if (requestedStart && Number.isNaN(slotStart.getTime())) return Response.json({ error: "Choose a valid booking time." }, { status: 400 });
    const slotEnd = new Date(slotStart.getTime() + 90 * 60_000);
    const reservations = requestedStart && !Number.isNaN(slotStart.getTime()) ? await db.tableReservation.findMany({
      where: {
        restaurantId: restaurant.id,
        tableId: { in: tables.map((table) => table.id) },
        status: { in: ["BOOKED", "SEATED"] },
        startsAt: { lt: slotEnd },
        endsAt: { gt: slotStart },
      },
      select: { tableId: true },
    }) : [];
    const reservedIds = new Set(reservations.map((reservation) => reservation.tableId));
    const mapped = tables.map((table) => ({
      id: table.id,
      label: table.label,
      section: table.section,
      capacity: table.capacity,
      status: reservedIds.has(table.id) ? "RESERVED" : table.sessions.some((session) => occupiedSessions.has(session.id)) && slotStart.getTime() < Date.now() + 90 * 60_000 ? "OCCUPIED" : table.status === "OCCUPIED" && slotStart.getTime() >= Date.now() + 90 * 60_000 ? "AVAILABLE" : table.status,
    }));
    return Response.json({ restaurant: { name: restaurant.name, contactPhone: restaurant.contactPhone, logoUrl: restaurant.logoUrl, location: restaurant.location }, tables: mapped, slotStart: slotStart.toISOString(), durationMinutes: 90 }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("[table-availability:get]", error);
    return Response.json({ error: "Could not load table availability." }, { status: 500 });
  }
}
