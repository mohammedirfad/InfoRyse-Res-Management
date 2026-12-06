import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return Response.json({ error: "Order not found" }, { status: 404 });
  const order = await db.order.findFirst({
    where: { deliveryTrackingToken: token, orderType: "DELIVERY", restaurant: { isActive: true } },
    select: { orderNumber: true, status: true, deliveryStatus: true, totalCents: true, createdAt: true, restaurant: { select: { name: true } }, deliveryBill: { select: { billNumber: true, totalCents: true, paymentStatus: true, shareToken: true } } },
  });
  if (!order) return Response.json({ error: "Order not found" }, { status: 404 });
  const { deliveryBill, ...orderDetails } = order;
  return Response.json({ order: { ...orderDetails, bill: deliveryBill } }, { headers: { "Cache-Control": "no-store, private" } });
}
