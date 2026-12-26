import { db } from "@/lib/db";
import { requireFastRestaurantUser, tenantErrorResponse } from "@/lib/tenant";

export const dynamic = "force-dynamic";

/** Tiny tenant-scoped change token used to recover updates missed by realtime. */
export async function GET() {
  try {
    const { restaurantId } = await requireFastRestaurantUser();
    const [snapshot] = await db.$queryRaw<{ version: string }[]>`
      SELECT concat_ws(':',
        coalesce((SELECT max("updatedAt") FROM "Order" WHERE "restaurantId" = ${restaurantId})::text, '-'),
        coalesce((SELECT max("updatedAt") FROM "ServiceRequest" WHERE "restaurantId" = ${restaurantId})::text, '-'),
        coalesce((SELECT concat_ws('/',id,"createdAt","paymentStatus","paidAt","totalCents","shareToken" IS NOT NULL)
          FROM "Bill" WHERE "restaurantId" = ${restaurantId} ORDER BY "createdAt" DESC LIMIT 1), '-'),
        coalesce((SELECT max("paidAt") FROM "Bill" WHERE "restaurantId" = ${restaurantId} AND "paymentStatus" = 'PAID')::text, '-')
      ) AS version
    `;
    return Response.json(
      snapshot,
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return tenantErrorResponse(error);
  }
}
