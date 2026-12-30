import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

// The same unguessable capability as the QR on the paid receipt. Never
// look up an order by its public, restaurant-local pickup number.
export async function GET(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer ([\w-]{43})$/)?.[1];
  if (!token) return Response.json({ error: "Invalid receipt." }, { status: 400 });
  const bill = await db.bill.findUnique({
    where: { shareToken: token },
    select: { counterOrder: { select: { status: true, counterRevision: true } } },
  });
  if (!bill?.counterOrder) return Response.json({ error: "Receipt not found." }, { status: 404 });
  return Response.json(bill.counterOrder, { headers: { "Cache-Control": "private, no-store" } });
}
