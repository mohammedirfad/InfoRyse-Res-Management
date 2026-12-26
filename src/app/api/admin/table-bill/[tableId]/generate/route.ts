import { z } from "zod";
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { requireRestaurantUser, tenantErrorResponse } from "@/lib/tenant";
import { readTableBill, resolveBillRequests } from "@/lib/tableBillSnapshot";
import { emitOrderEvent } from "@/lib/events";
import { getPublicAppUrl } from "@/lib/appUrl";
import { calculateTaxBreakdown, getTaxRates, taxSummary } from "@/lib/taxes";

export const dynamic = "force-dynamic";


const Body = z.object({
  tableSessionId: z.string().uuid().optional(),
});

/**
 * POST /api/admin/table-bill/[tableId]/generate
 *
 * The cashier's one-tap "Generate bill" for a guest bill request.
 *
 * It produces the final customer bill (pending payment) from the table's open
 * tab and pushes it to the guest over the realtime channel — the guest never
 * refreshes anything. The table stays OPEN until payment is recorded, so the
 * guest can keep ordering and a new bill can be regenerated.
 */
export async function POST(
  req: Request,
  { params }: { params: { tableId: string } },
) {
  try {
    const started = performance.now();
    const body = Body.parse(await req.json().catch(() => ({})));
    const { restaurantId } = await requireRestaurantUser();

    const result = await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${params.tableId}))::text AS "locked"`;

        // A client can retry after the first request committed but its response
        // was lost. Resolve that retry to the same unpaid bill, provided the
        // submitted session belongs to this restaurant and table.
        const snapshot = await readTableBill(tx, restaurantId, params.tableId);
        if (!snapshot) return { error: "Table not found." } as const;
        const { session, table, restaurant } = snapshot;
        // In the normal case the locked current session already proves
        // ownership. Only a retry for a different tab needs historical reads.
        if (body.tableSessionId && body.tableSessionId !== session?.id) {
          const submittedSession = await tx.tableSession.findFirst({
            where: {
              id: body.tableSessionId,
              tableId: params.tableId,
              restaurantId,
            },
            select: { id: true, billRequestedAt: true },
          });
          if (!submittedSession)
            return { error: "This table session could not be found. Refresh the table and try again." } as const;

          const submittedBill = await tx.bill.findFirst({
            where: {
              restaurantId,
              tableId: params.tableId,
              tableSessionId: submittedSession.id,
            },
            orderBy: { createdAt: "desc" },
          });
          if (submittedBill?.paymentStatus === "PAID")
            return { error: "This table tab is already settled." } as const;

          if (submittedBill) {
            return {
              bill: submittedBill,
              tableId: params.tableId,
              guestRequested: Boolean(submittedSession.billRequestedAt),
              resolved: [],
            } as const;
          }
          return { error: "This table tab has changed. Refresh the table before generating a bill." } as const;
        }
        if (!session) return { error: "This table has no open tab to bill." } as const;
        if (!session.orders.length)
          return { error: "There are no orders on this table yet." } as const;

        const aggregated = new Map<
          string,
          {
            name: string;
            unitPrice: number;
            quantity: number;
            subtotal: number;
          }
        >();
        for (const order of session.orders)
          for (const item of order.items) {
            const servedQuantity = Math.max(
              0,
              Math.min(item.quantity, item.servedQuantity),
            );
            if (servedQuantity === 0) continue;
            const key = `${item.nameSnapshot}:${item.priceCentsSnapshot}`;
            const line = aggregated.get(key) ?? {
              name: item.nameSnapshot,
              unitPrice: item.priceCentsSnapshot,
              quantity: 0,
              subtotal: 0,
            };
            line.quantity += servedQuantity;
            line.subtotal += item.priceCentsSnapshot * servedQuantity;
            aggregated.set(key, line);
          }
        const items = [...aggregated.values()];
        if (!items.length)
          return {
            error:
              "No served items are billable yet. Mark served items in the Orders panel first.",
          } as const;

        const subtotalCents = items.reduce(
          (sum, item) => sum + item.subtotal,
          0,
        );
        const discountPercent = restaurant.discountActive
          ? (restaurant.discountPercent ?? 0)
          : 0;
        const discountCents = Math.round(
          (subtotalCents * discountPercent) / 100,
        );
        const discountedSubtotal = Math.max(0, subtotalCents - discountCents);
        const taxBreakdown = calculateTaxBreakdown(
          discountedSubtotal,
          getTaxRates(
            restaurant.taxName,
            restaurant.taxPercent,
            restaurant.additionalTaxes,
          ),
        );
        const { taxPercent, taxName, taxCents } = taxSummary(taxBreakdown);
        const packingCents = session.packingCents ?? 0;
        const totalCents = discountedSubtotal + taxCents + packingCents;

        const billData = {
          tableId: table.id,
          tableLabel: table.label,
          tableSessionId: session.id,
          customerName:
            session.orders.find((order) => order.customerName)?.customerName ||
            null,
          customerPhone:
            session.orders.find((order) => order.customerPhone)
              ?.customerPhone || null,
          customerEmail:
            session.orders.find((order) => order.customerEmail)
              ?.customerEmail || null,
          orderCount: session.orders.length,
          subtotalCents,
          discountCents,
          discountPercent,
          discountName: discountPercent
            ? restaurant.discountName || "Special Offer"
            : null,
          taxCents,
          taxPercent,
          taxName,
          taxBreakdown,
          packingCents,
          totalCents,
          paymentMethod: "UNPAID",
          paymentStatus: "PENDING",
          paidAt: null,
          itemsJson: JSON.stringify(items),
        };

        const existing = snapshot.preparedBill;
        if (existing?.paymentStatus === "PAID")
          return { error: "This table tab is already settled." } as const;

        const resolved = await resolveBillRequests(tx, restaurantId, session.id);
        let bill;
        if (existing) {
          bill = await tx.bill.update({
            where: { id: existing.id },
            data: {
              shareToken:
                existing.shareToken || randomBytes(32).toString("base64url"),
              ...billData,
            },
          });
        } else {
          await tx.$queryRaw`SELECT id FROM "Restaurant" WHERE id = ${restaurantId} FOR UPDATE`;
          const lastBill = await tx.bill.findFirst({
            where: { restaurantId },
            orderBy: { billNumber: "desc" },
            select: { billNumber: true },
          });
          bill = await tx.bill.create({
            data: {
              restaurantId,
              billNumber: (lastBill?.billNumber ?? 1000) + 1,
              shareToken: randomBytes(32).toString("base64url"),
              ...billData,
            },
          });
        }

        return {
          bill,
          tableId: table.id,
          guestRequested: Boolean(session.billRequestedAt) || resolved.length > 0,
          resolved,
        } as const;
      },
      { maxWait: 15000, timeout: 25000 },
    );

    if ("error" in result)
      return Response.json({ error: result.error }, { status: 409 });

    const billUrl = `${getPublicAppUrl(req.url)}/bill/${result.bill.shareToken}`;

    // Deliver instantly to the guest's table tab + the cashier's own screens.
    void emitOrderEvent({
      restaurantId,
      type: "bill_updated",
      data: {
        billId: result.bill.id,
        billNumber: result.bill.billNumber,
        tableId: result.tableId,
        tableSessionId: result.bill.tableSessionId,
        shareToken: result.guestRequested ? result.bill.shareToken : null,
        totalCents: result.bill.totalCents,
        paymentStatus: result.bill.paymentStatus,
      },
    });
    for (const request of result.resolved) {
      void emitOrderEvent({
        restaurantId,
        type: "service_request_updated",
        data: { request },
      });
    }

    return Response.json({ bill: result.bill, billUrl }, { headers: { "Server-Timing": `generate;dur=${Math.round(performance.now() - started)}` } });
  } catch (error) {
    if (error instanceof z.ZodError)
      return Response.json({ error: "Invalid bill request" }, { status: 400 });
    console.error("[table-bill:generate]", error);
    return tenantErrorResponse(error);
  }
}
