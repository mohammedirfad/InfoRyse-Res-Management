import type { Bill, ServiceRequest, Order, OrderItem, Prisma, Restaurant, Table, TableSession } from "@prisma/client";
import { getCurrentTableSession, TABLE_SESSION_IDLE_MS, TABLE_SESSION_MAX_AGE_MS } from "@/lib/tableSessions";

type Ticket = Pick<Order, "id" | "orderNumber" | "status" | "customerName" | "customerPhone" | "customerEmail" | "subtotalCents"> & {
  createdAt: string;
  items: OrderItem[];
};
type Snapshot = {
  table: Pick<Table, "id" | "label" | "section" | "status">;
  restaurant: Pick<Restaurant, "name" | "taxName" | "taxPercent" | "additionalTaxes" | "discountActive" | "discountPercent" | "discountName">;
  session: (Pick<TableSession, "id" | "status" | "packingCents"> & {
    createdAt: string;
    billRequestedAt: string | null;
    orders: Ticket[];
  }) | null;
  lastActivity: Date | null;
  hasUnlinked: boolean;
  preparedBill: Pick<Bill, "id" | "paymentStatus" | "shareToken" | "customerName" | "customerPhone" | "customerEmail"> | null;
};

// Both preview and generation use a consistent database snapshot. The latter
// calls this with its transaction client after taking the table lock.
export async function readTableBill(client: Prisma.TransactionClient, restaurantId: string, tableId: string) {
  const read = async () => {
    const [row] = await client.$queryRaw<Snapshot[]>`
      SELECT jsonb_build_object('id',t.id,'label',t.label,'section',t.section,'status',t.status) AS "table",
        jsonb_build_object('name',r.name,'taxName',r."taxName",'taxPercent',r."taxPercent",
          'additionalTaxes',r."additionalTaxes",'discountActive',r."discountActive",
          'discountPercent',r."discountPercent",'discountName',r."discountName") AS restaurant,
        coalesce(tickets.last_activity,s."createdAt") AS "lastActivity",
        CASE WHEN tickets.orders IS NULL THEN EXISTS (
          SELECT 1 FROM "Order" legacy WHERE legacy."restaurantId" = t."restaurantId"
            AND legacy."tableId" = t.id AND legacy."tableSessionId" IS NULL
            AND legacy.status IN ('NEW','ACCEPTED','PREPARING','READY')
            AND legacy."createdAt" >= (now() AT TIME ZONE 'UTC') - interval '4 hours'
        ) ELSE false END AS "hasUnlinked",
        CASE WHEN s.id IS NOT NULL THEN jsonb_build_object(
          'id',s.id,'status',s.status,'packingCents',s."packingCents",
          'createdAt',s."createdAt" AT TIME ZONE 'UTC','billRequestedAt',s."billRequestedAt" AT TIME ZONE 'UTC',
          'orders',coalesce(tickets.orders,'[]')
        ) END AS session,
        (SELECT jsonb_build_object('id',b.id,'paymentStatus',b."paymentStatus",'shareToken',b."shareToken",
          'customerName',b."customerName",'customerPhone',b."customerPhone",'customerEmail',b."customerEmail")
          FROM "Bill" b WHERE b."restaurantId" = t."restaurantId" AND b."tableSessionId" = s.id
          ORDER BY b."createdAt" DESC LIMIT 1) AS "preparedBill"
      FROM "Table" t JOIN "Restaurant" r ON r.id = t."restaurantId"
      LEFT JOIN LATERAL (
        SELECT * FROM "TableSession" WHERE "tableId" = t.id AND "restaurantId" = t."restaurantId"
          AND status = 'OPEN' ORDER BY "createdAt" DESC, id DESC LIMIT 1
      ) s ON true
      CROSS JOIN LATERAL (
        SELECT max(o."createdAt") AS last_activity, jsonb_agg(jsonb_build_object(
          'id',o.id,'orderNumber',o."orderNumber",'status',o.status,'createdAt',o."createdAt" AT TIME ZONE 'UTC',
          'customerName',o."customerName",'customerPhone',o."customerPhone",'customerEmail',o."customerEmail",
          'subtotalCents',o."subtotalCents",'items',coalesce(
            (SELECT jsonb_agg(i) FROM "OrderItem" i WHERE i."orderId" = o.id),'[]')
        ) ORDER BY o."createdAt",o.id) FILTER (WHERE o.status <> 'CANCELLED') AS orders
        FROM "Order" o WHERE o."tableSessionId" = s.id AND o."restaurantId" = t."restaurantId" AND o."tableId" = t.id
      ) tickets
      WHERE t.id = ${tableId} AND t."restaurantId" = ${restaurantId} AND r."isActive"
    `;
    return row;
  };
  const snapshot = await read();
  if (snapshot?.session && (Date.parse(snapshot.session.createdAt) < Date.now() - TABLE_SESSION_MAX_AGE_MS ||
      Number(snapshot.lastActivity) < Date.now() - TABLE_SESSION_IDLE_MS)) {
    // Preserve the existing expiry and duplicate-session repair policy.
    await getCurrentTableSession(client, tableId, restaurantId);
    return read();
  }
  return snapshot;
}

// Return the exact requests closed in this transaction, without another read after commit.
export function resolveBillRequests(tx: Prisma.TransactionClient, restaurantId: string, sessionId: string) {
  return tx.$queryRaw<Array<Pick<ServiceRequest, "id" | "tableId" | "tableSessionId" | "tableLabel" | "requests" | "custom" | "status" | "createdAt">>>`
    UPDATE "ServiceRequest" SET status = 'COMPLETED', "updatedAt" = clock_timestamp() AT TIME ZONE 'UTC'
    WHERE "restaurantId" = ${restaurantId} AND "tableSessionId" = ${sessionId}
      AND 'pay_bill' = ANY(requests) AND status IN ('PENDING','IN_PROGRESS')
    RETURNING id, "tableId", "tableSessionId", "tableLabel", requests, custom, status, "createdAt"
  `;
}
