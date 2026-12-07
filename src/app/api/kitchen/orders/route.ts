import { db } from "@/lib/db";
import { requireKitchenUser, tenantErrorResponse } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { restaurantId } = await requireKitchenUser();
    const params = new URL(request.url).searchParams;
    const history = params.get("view") === "history";
    const type = params.get("type") ?? "ALL";
    const search = (params.get("q") ?? "").trim().slice(0, 80);
    const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
    const pageSize = 40;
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
      const orderNumber = Number.parseInt(search.replace(/^#/, ""), 10);
      where.AND = [...(where.AND ?? []), { OR: [
        ...(Number.isFinite(orderNumber) ? [{ orderNumber }] : []),
        { customerName: { contains: search, mode: "insensitive" } },
        { customerPhone: { contains: search } },
        { table: { is: { label: { contains: search, mode: "insensitive" } } } },
        { items: { some: { nameSnapshot: { contains: search, mode: "insensitive" } } } },
      ] }];
    }
    const [orders, total] = await Promise.all([
      db.order.findMany({
        where,
        // Keep newly arrived NEW tickets at the front so they stay visible
        // when the board has enough active tickets to paginate.
        orderBy: [{ status: "asc" }, { createdAt: "desc" }, { orderNumber: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true, orderNumber: true, orderType: true, status: true, deliveryStatus: true,
          customerName: true, customerPhone: true, notes: true, totalCents: true, createdAt: true,
          table: { select: { label: true } },
          items: { select: { id: true, nameSnapshot: true, quantity: true, priceCentsSnapshot: true, cancelledQuantity: true } },
          kitchenClaimedAt: true,
          kitchenClaimedBy: { select: { id: true, name: true } },
          statusHistory: { orderBy: { createdAt: "desc" }, take: 6, select: { status: true, changedBy: true, createdAt: true } },
        },
      }),
      db.order.count({ where }),
    ]);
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
    return Response.json({ orders: result, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return tenantErrorResponse(error);
  }
}
