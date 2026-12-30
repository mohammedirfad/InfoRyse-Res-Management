import { z } from "zod";
import { db } from "@/lib/db";
import { counterTotals } from "@/lib/counterTotals";
import { lineId } from "@/lib/menuOptions";
import { orderOptionFields, priceSelections } from "@/lib/menuPricing";
import { emitOrderEvent } from "@/lib/events";

const inputSchema = z.object({
  revision: z.number().int().nonnegative(),
  idempotencyKey: z.string().uuid(),
  customerName: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(500).optional(),
  adjustmentCents: z.number().int(),
  adjustmentConfirmed: z.literal(true),
  expectedTotalCents: z.number().int().min(0).max(2147483647),
  items: z.array(z.object({
    ...orderOptionFields, menuItemId: z.string().uuid(), quantity: z.number().int().min(1).max(50),
    expectedPriceCents: z.number().int().nonnegative(),
  })).min(1).max(50),
});

export const ticketSelect = {
  id: true, orderNumber: true, orderType: true, status: true, totalCents: true, customerName: true,
  paymentMethod: true, tableId: true, notes: true, createdAt: true, updatedAt: true, counterRevision: true,
  items: { select: { id: true, menuItemId: true, sizeKey: true, nameSnapshot: true,
    priceCentsSnapshot: true, quantity: true, servedQuantity: true, cancelledQuantity: true } },
} as const;

export const receiptSelect = { createdAt: true, billNumber: true, shareToken: true, totalCents: true, paymentMethod: true };
const editable = ["ACCEPTED", "PREPARING", "READY"];

export async function readCounter(restaurantId: string, id: string) {
  const order = await db.order.findFirst({
    where: { id, restaurantId, orderType: "COUNTER" },
    select: { ...ticketSelect, counterBill: { select: { ...receiptSelect, id: true, restaurantId: true, paymentStatus: true,
      taxBreakdown: true, taxName: true, taxPercent: true, discountPercent: true, discountName: true, itemsJson: true } } },
  });
  const bill = order?.counterBill;
  if (!order || !bill || bill.restaurantId !== restaurantId || bill.paymentStatus !== "PAID") return null;
  // Editing a ticket must not pick up a new promotion or a new tax schedule.
  const rates = Array.isArray(bill.taxBreakdown) ? bill.taxBreakdown : [{ name: bill.taxName, percent: bill.taxPercent }];
  const settings = {
    discountPercent: bill.discountPercent, discountName: bill.discountName, discountActive: bill.discountPercent > 0,
    taxName: null, taxPercent: 0, additionalTaxes: rates,
  };
  return { order, bill, settings };
}

export async function counterDraft(restaurantId: string, id: string) {
  const data = await readCounter(restaurantId, id);
  if (!data || !editable.includes(data.order.status)) return null;
  const { order, bill, settings } = data;
  return {
    id, orderNumber: order.orderNumber, revision: order.counterRevision, paymentMethod: bill.paymentMethod,
    customerName: order.customerName, notes: order.notes, paidCents: bill.totalCents, settings,
    lines: order.items.map(item => ({
      id: lineId(item.menuItemId!, item.sizeKey), name: item.nameSnapshot,
      priceCents: item.priceCentsSnapshot, quantity: item.quantity,
    })),
  };
}

const conflict = (error: string) => Response.json({ error }, { status: 409 });
const changed = "The ticket changed on another screen. Reopen the order before editing.";

export async function editCounterOrder(restaurantId: string, userId: string, id: string, input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return conflict("Open the counter editor and confirm the revised total.");
  const body = parsed.data;
  const data = await readCounter(restaurantId, id);
  if (!data) return conflict("No paid counter receipt found.");
  const { order, bill, settings } = data;
  const replay = async () => {
    const edit = await db.counterOrderEdit.findUnique({
      where: { orderId_requestId: { orderId: id, requestId: body.idempotencyKey } },
      select: { revision: true, changedBy: true },
    });
    if (edit?.changedBy !== userId) return conflict(changed);
    const latest = await db.order.findFirst({
      where: { id, restaurantId, counterRevision: edit.revision },
      select: { orderNumber: true, counterBill: { select: receiptSelect } },
    });
    return latest ? Response.json({ orderId: id, orderNumber: latest.orderNumber, bill: latest.counterBill, duplicate: true }) : conflict(changed);
  };
  if (order.counterRevision !== body.revision) return replay();
  if (!editable.includes(order.status) || order.items.some(i => i.servedQuantity || i.cancelledQuantity)) {
    return conflict("This order has already been fulfilled or closed.");
  }

  const existing = new Map(order.items.map(i => [lineId(i.menuItemId!, i.sizeKey), i]));
  const seen = new Set<string>();
  const additions: typeof body.items = [];
  const lines: { menuItemId: string; sizeKey: string | null; nameSnapshot: string; priceCentsSnapshot: number; quantity: number }[] = [];
  for (const selection of body.items) {
    const key = lineId(selection.menuItemId, selection.sizeKey);
    if (seen.has(key)) return conflict("Combine duplicate items into one quantity.");
    seen.add(key);
    const previous = existing.get(key);
    if (!previous || selection.quantity > previous.quantity) {
      additions.push(selection);
      continue;
    }
    // Retained portions keep their original price even if the menu has changed.
    lines.push({ menuItemId: selection.menuItemId, sizeKey: previous.sizeKey, nameSnapshot: previous.nameSnapshot,
      priceCentsSnapshot: previous.priceCentsSnapshot, quantity: selection.quantity });
  }
  if (additions.length) {
    const menu = await db.menuItem.findMany({
      where: { restaurantId, id: { in: additions.map(item => item.menuItemId) }, isAvailable: true, deletedAt: null,
        category: { restaurantId, deletedAt: null, isActive: true } },
      select: { id: true, name: true, priceCents: true, isAvailable: true, isCombo: true, sizes: true },
    });
    const priced = priceSelections(menu, additions);
    if ("error" in priced) return conflict(priced.error!);
    lines.push(...priced.lines);
  }
  const totals = counterTotals(lines.reduce((sum, line) => sum + line.priceCentsSnapshot * line.quantity, 0), settings);
  if (totals.subtotalCents > 2147483647 || totals.totalCents !== body.expectedTotalCents ||
      totals.totalCents - bill.totalCents !== body.adjustmentCents) {
    return conflict("The payment difference changed. Reopen the ticket and check the amount.");
  }
  const itemsJson = JSON.stringify(lines.map(l => ({
    name: l.nameSnapshot, quantity: l.quantity, unitPrice: l.priceCentsSnapshot, subtotal: l.quantity * l.priceCentsSnapshot,
  })));
  const revision = body.revision + 1;
  const status = order.status === "READY" ? "PREPARING" : order.status;
  const result = await db.$transaction(async tx => {
    // Compare-and-swap protects against two cashiers or a simultaneous kitchen handoff.
    const updated = await tx.order.updateMany({
      where: { id, restaurantId, orderType: "COUNTER", status: order.status, counterRevision: body.revision },
      data: { counterRevision: revision, status, customerName: body.customerName || null, notes: body.notes || null,
        subtotalCents: totals.subtotalCents, totalCents: totals.totalCents },
    });
    if (updated.count !== 1) return null;
    await tx.orderItem.deleteMany({ where: { orderId: id } });
    await tx.orderItem.createMany({ data: lines.map(line => ({ ...line, orderId: id })) });
    if (status !== order.status) {
      await tx.orderStatusHistory.create({ data: { orderId: id, status, changedBy: userId } });
    }
    const receipt = await tx.bill.update({
      where: { id: bill.id, restaurantId, counterOrderId: id, paymentStatus: "PAID", totalCents: bill.totalCents },
      data: { ...totals, itemsJson, customerName: body.customerName || null }, select: receiptSelect,
    });
    await tx.counterOrderEdit.create({ data: {
      orderId: id, revision, requestId: body.idempotencyKey, changedBy: userId, paymentMethod: bill.paymentMethod,
      previousCents: bill.totalCents, totalCents: totals.totalCents, previousItems: bill.itemsJson, revisedItems: itemsJson,
    } });
    const ticket = await tx.order.findUniqueOrThrow({ where: { id, restaurantId }, select: ticketSelect });
    return { ticket, receipt };
  }, { maxWait: 10000, timeout: 15000 });
  if (!result) return replay();
  await Promise.allSettled([
    emitOrderEvent({ restaurantId, type: "order_updated", data: { ...result.ticket, orderId: id, itemsChanged: true } }),
    emitOrderEvent({ restaurantId, type: "bill_updated", data: { billNumber: bill.billNumber, orderNumber: order.orderNumber, paymentStatus: "PAID" } }),
  ]);
  return Response.json({ orderId: id, orderNumber: order.orderNumber, bill: result.receipt });
}
