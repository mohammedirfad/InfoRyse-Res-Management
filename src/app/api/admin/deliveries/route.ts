import { db } from "@/lib/db";
import { requireFastRestaurantUser, tenantErrorResponse } from "@/lib/tenant";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { restaurantId } = await requireFastRestaurantUser();
    const params = new URL(request.url).searchParams;
    const page = Math.max(1, Math.min(10_000, Number.parseInt(params.get("page") ?? "1", 10) || 1));
    const pageSize = 20;
    const history = params.get("view") === "history";
    const filter = params.get("filter") ?? "ALL";
    const search = (params.get("q") ?? "").trim().slice(0, 100);
    const where: any = {
      restaurantId,
      orderType: "DELIVERY",
      createdAt: { gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) },
      ...(history
        ? { OR: [{ status: { in: ["COMPLETED", "CANCELLED"] } }, { deliveryStatus: { in: ["DELIVERED", "CANCELLED"] } }] }
        : { status: { notIn: ["COMPLETED", "CANCELLED"] }, deliveryStatus: { notIn: ["DELIVERED", "CANCELLED"] } }),
    };
    if (filter === "AWAITING_CONFIRMATION" || filter === "CONFIRMED" || filter === "OUT_FOR_DELIVERY" || filter === "DELIVERED") {
      where.deliveryStatus = filter;
    } else if (filter === "PREPARING" || filter === "READY") {
      where.status = filter;
    } else if (filter === "CANCELLED") {
      where.OR = [{ status: "CANCELLED" }, { deliveryStatus: "CANCELLED" }];
    }
    if (search) {
      const numericOrder = /^\d+$/.test(search) ? Number(search) : null;
      where.AND = [{ OR: [
        { customerName: { contains: search, mode: "insensitive" } },
        { customerPhone: { contains: search } },
        { deliveryAddress: { contains: search, mode: "insensitive" } },
        ...(numericOrder == null ? [] : [{ orderNumber: numericOrder }]),
      ] }];
    }
    const [orders, total] = await Promise.all([db.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, orderNumber: true, customerName: true, customerPhone: true,
        deliveryAddress: true, deliveryLatitude: true, deliveryLongitude: true,
        deliveryStatus: true, status: true, paymentMethod: true, subtotalCents: true,
        totalCents: true, createdAt: true,
        items: { select: { nameSnapshot: true, quantity: true, priceCentsSnapshot: true } },
        deliveryBill: { select: { id: true, billNumber: true, totalCents: true, paymentStatus: true, shareToken: true } },
      },
    }), db.order.count({ where })]);
    return Response.json({ orders: orders.map(({ deliveryBill, ...order }) => ({ ...order, bill: deliveryBill })), page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return tenantErrorResponse(error);
  }
}
