import { db } from "@/lib/db";
import { requireKitchenUser, tenantErrorResponse } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { restaurantId, restaurant } = await requireKitchenUser();
    const params = new URL(request.url).searchParams;
    const history = params.get("view") === "history";
    const type = params.get("type") ?? "ALL";
    const search = (params.get("q") ?? "").trim().slice(0, 80);
    const cursorValue = params.get("cursor");
    let cursor: { id: string; createdAt: Date } | null = null;
    if (cursorValue) {
      try {
        if (cursorValue.length > 512) throw new Error("invalid");
        const parsed = JSON.parse(Buffer.from(cursorValue, "base64url").toString("utf8"));
        const createdAt = new Date(parsed?.createdAt);
        if (typeof parsed?.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(parsed.id) || !Number.isFinite(createdAt.getTime())) throw new Error("invalid");
        cursor = { id: parsed.id, createdAt };
      } catch {
        return Response.json({ error: "Invalid order cursor. Refresh the kitchen board." }, { status: 400 });
      }
    }
    const pageSize = 20;
    const allowedTypes = ["DINE_IN", "TAKEAWAY", "DELIVERY"];
    const where: any = {
      restaurantId,
      orderType: { in: allowedTypes },
    };
    if (history) where.createdAt = { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) };
    if (type !== "ALL" && allowedTypes.includes(type)) where.orderType = type;
    if (history) {
      where.OR = [
        { status: { in: ["COMPLETED", "CANCELLED"] } },
        { orderType: "DELIVERY", deliveryStatus: { in: ["OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED"] } },
      ];
    } else {
      where.status = { in: ["NEW", "ACCEPTED", "PREPARING", "READY"] };
      where.AND = [{ OR: [
        { orderType: { not: "DELIVERY" } },
        { orderType: "DELIVERY", deliveryStatus: "CONFIRMED" },
      ] }];
    }
    if (search) {
      const numberSearch = search.replace(/^#/, "");
      const orderNumber = /^\d+$/.test(numberSearch) ? Number.parseInt(numberSearch, 10) : Number.NaN;
      where.AND = [...(where.AND ?? []), { OR: [
        ...(Number.isFinite(orderNumber) ? [{ orderNumber }] : []),
        { customerName: { contains: search, mode: "insensitive" } },
        { customerPhone: { contains: search } },
        { table: { is: { label: { contains: search, mode: "insensitive" } } } },
        { items: { some: { nameSnapshot: { contains: search, mode: "insensitive" } } } },
      ] }];
    }
    if (cursor) {
      where.AND = [...(where.AND ?? []), { OR: [
        { createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } },
      ] }];
    }
    const queriedOrders = await db.order.findMany({
        where,
        // Immutable keyset ordering prevents status updates from moving a
        // ticket across cursor pages while staff are working the board.
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: pageSize + 1,
        select: {
          id: true, orderNumber: true, orderType: true, status: true, deliveryStatus: true,
          customerName: true, customerPhone: true, notes: true, createdAt: true,
          table: { select: { label: true } },
          items: { select: { id: true, nameSnapshot: true, quantity: true, priceCentsSnapshot: true, cancelledQuantity: true } },
          kitchenClaimedAt: true,
          kitchenClaimedBy: { select: { id: true, name: true } },
          statusHistory: { orderBy: { createdAt: "desc" }, take: 6, select: { status: true, changedBy: true, createdAt: true } },
        },
      });
    const hasMore = queriedOrders.length > pageSize;
    const orders = queriedOrders.slice(0, pageSize);
    const actorIds = [...new Set(orders.flatMap((order) => order.statusHistory.map((entry) => entry.changedBy).filter((id): id is string => Boolean(id))))];
    const actors = actorIds.length ? await db.user.findMany({ where: { id: { in: actorIds }, restaurantId }, select: { id: true, name: true } }) : [];
    const actorNames = new Map(actors.map((actor) => [actor.id, actor.name || "Kitchen staff"]));
    const result = orders.map(({ statusHistory, kitchenClaimedAt, kitchenClaimedBy, ...order }) => ({
      ...order,
      claimedBy: kitchenClaimedBy ? { ...kitchenClaimedBy, claimedAt: kitchenClaimedAt } : null,
      history: [...statusHistory].reverse().map((entry) => ({
        status: entry.status,
        changedAt: entry.createdAt,
        changedBy: entry.changedBy ? actorNames.get(entry.changedBy) ?? "Former team member" : "System",
      })),
    }));
    const lastOrder = orders.at(-1);
    const nextCursor = hasMore && lastOrder
      ? Buffer.from(JSON.stringify({ id: lastOrder.id, createdAt: lastOrder.createdAt.toISOString() })).toString("base64url")
      : null;
    return Response.json({
      orders: result,
      pageSize,
      hasMore,
      nextCursor,
      restaurant: { name: restaurant.name, location: restaurant.location, contactPhone: restaurant.contactPhone },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return tenantErrorResponse(error);
  }
}
