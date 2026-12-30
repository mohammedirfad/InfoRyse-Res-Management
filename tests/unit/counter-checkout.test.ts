import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/admin/orders/counter/route";
import { editCounterOrder } from "@/lib/counterOrders";
import { counterTotals } from "@/lib/counterTotals";

const { db, emit } = vi.hoisted(() => ({
  db: {
    restaurant: { findUnique: vi.fn() },
    menuItem: { findMany: vi.fn() },
    order: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn() },
    orderStatusHistory: { create: vi.fn() },
    orderItem: { deleteMany: vi.fn(), createMany: vi.fn() },
    counterOrderEdit: { create: vi.fn(), findUnique: vi.fn() },
    bill: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  },
  emit: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/tenant", () => ({
  requireRestaurantUser: async () => ({ restaurantId: "shop", userId: "staff" }),
  tenantErrorResponse: () => Response.json({ error: "Transaction failed" }, { status: 500 }),
}));
vi.mock("@/lib/events", () => ({ emitOrderEvent: emit }));

const menuItemId = "00000000-0000-4000-8000-000000000001";
const config = { taxName: "CGST", taxPercent: 2.5, additionalTaxes: [{ name: "SGST", percent: 2.5 }],
  discountActive: true, discountName: "Opening", discountPercent: 10 };
const order = { id: "order", orderNumber: 82, orderType: "COUNTER", status: "ACCEPTED", counterRevision: 0,
  items: [{ nameSnapshot: "Tea · 250 ml", quantity: 2 }] };
const bill = { billNumber: 1002, shareToken: "secret", paymentMethod: "UPI", totalCents: 18900 };
const body = {
  idempotencyKey: "00000000-0000-4000-8000-000000000002", paymentMethod: "UPI", paymentReceived: true,
  expectedTotalCents: 18900, items: [{ menuItemId, sizeKey: "v250000", expectedPriceCents: 10000, quantity: 2 }],
};
const post = (changes = {}) => POST(new Request("http://localhost", {
  method: "POST", body: JSON.stringify({ ...body, ...changes }),
}));

describe("Paid counter checkout", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.$transaction.mockImplementation(fn => fn(db));
    db.restaurant.findUnique.mockResolvedValue(config);
    db.menuItem.findMany.mockResolvedValue([{ id: menuItemId, isAvailable: true, name: "Tea", priceCents: 9000,
      sizes: [{ amount: 250, unit: "ml", priceCents: 10000 }] }]);
    db.order.create.mockResolvedValue(order);
    db.bill.findFirst.mockResolvedValue({ billNumber: 1001 });
    db.bill.create.mockResolvedValue(bill);
  });

  it("prices selected portions, applies discount before split tax, and publishes only after payment", async () => {
    expect(counterTotals(20000, config)).toMatchObject({ discountCents: 2000, taxCents: 900, totalCents: 18900 });
    const res = await post({ restaurantId: "other" });
    expect(res.status).toBe(201);
    expect(db.menuItem.findMany.mock.calls[0][0].where).toMatchObject({ restaurantId: "shop", isAvailable: true });
    expect(db.order.create.mock.calls[0][0].data).toMatchObject({
      restaurantId: "shop", orderType: "COUNTER", status: "ACCEPTED", createdByStaff: "staff", totalCents: 18900,
      items: { create: [{ quantity: 2, nameSnapshot: "Tea · 250 ml", priceCentsSnapshot: 10000 }] },
    });
    expect(db.bill.create.mock.calls[0][0].data).toMatchObject({
      counterOrderId: order.id, billNumber: 1002, tableLabel: "Counter #82", paymentStatus: "PAID",
      paymentMethod: "UPI", totalCents: 18900, taxBreakdown: [{ amountCents: 450 }, { amountCents: 450 }],
    });
    expect(emit.mock.calls.map(([event]) => event.type)).toEqual(["order_created", "bill_updated"]);
    expect(db.order.create.mock.calls[0][0].select).toMatchObject({
      counterRevision: true, items: { select: { nameSnapshot: true, quantity: true } },
    });
    expect(emit.mock.calls[0][0]).toMatchObject({ restaurantId: "shop", data: order });
    expect(JSON.stringify(emit.mock.calls)).not.toContain(bill.shareToken);
  });

  it("rejects unconfirmed payments, stale prices and unavailable menu choices", async () => {
    expect((await post({ paymentReceived: false })).status).toBe(400);
    expect((await post({ expectedTotalCents: 1 })).status).toBe(409);
    db.menuItem.findMany.mockResolvedValue([]);
    expect((await post()).status).toBe(409);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("returns the paid receipt on a retry without firing a second ticket", async () => {
    db.order.findFirst.mockResolvedValue({ ...order, counterBill: bill });
    const res = await post();
    expect(await res.json()).toMatchObject({ orderNumber: 82, duplicate: true, bill });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it("does not notify the kitchen when billing fails", async () => {
    db.bill.create.mockRejectedValue(new Error("failed"));
    expect((await post()).status).toBe(500);
    expect(emit).not.toHaveBeenCalled();
  });
});

describe("Paid counter edits", () => {
  const ticket = {
    ...order, status: "READY", items: [{ ...order.items[0], menuItemId, sizeKey: "v250000", priceCentsSnapshot: 10000 }],
    counterBill: { ...bill, id: "bill", restaurantId: "shop", paymentStatus: "PAID",
      discountPercent: 10, taxBreakdown: [{ name: "CGST", percent: 2.5 }, { name: "SGST", percent: 2.5 }] },
  };
  const edit = (changes = {}) => editCounterOrder("shop", "staff", order.id, {
    revision: 0, idempotencyKey: body.idempotencyKey, items: [{ ...body.items[0], quantity: 1 }],
    adjustmentConfirmed: true, adjustmentCents: -9450, expectedTotalCents: 9450, ...changes,
  });
  beforeEach(() => {
    vi.resetAllMocks();
    db.order.findFirst.mockResolvedValue(ticket);
    db.$transaction.mockImplementation(fn => fn(db));
    db.order.updateMany.mockResolvedValue({ count: 1 });
    db.bill.update.mockResolvedValue({ ...bill, totalCents: 9450 });
    db.order.findUniqueOrThrow.mockResolvedValue({
      ...order, items: [{ ...order.items[0], quantity: 1 }], status: "PREPARING", counterRevision: 1,
    });
  });

  it("reopens a ready ticket and revises the same receipt and KOT on a confirmed refund", async () => {
    const res = await edit();
    expect(await res.json()).toMatchObject({ orderId: order.id, bill: { totalCents: 9450, shareToken: bill.shareToken } });
    expect(db.order.updateMany.mock.calls[0][0]).toMatchObject({
      where: { restaurantId: "shop", status: "READY", counterRevision: 0 },
      data: { counterRevision: 1, status: "PREPARING" },
    });
    expect(db.bill.update.mock.calls[0][0]).toMatchObject({
      where: { counterOrderId: order.id, paymentStatus: "PAID" }, data: { taxCents: 450, totalCents: 9450 },
    });
    expect(db.counterOrderEdit.create.mock.calls[0][0].data).toMatchObject({ changedBy: "staff", previousCents: 18900, totalCents: 9450 });
    expect(emit.mock.calls[0][0]).toMatchObject({
      type: "order_updated", data: { orderId: order.id, itemsChanged: true, counterRevision: 1, items: [{ quantity: 1 }] },
    });
    expect(JSON.stringify(emit.mock.calls)).not.toContain(bill.shareToken);
  });

  it("blocks wrong amounts, unpaid differences, empty carts and closed orders", async () => {
    for (const changes of [{ adjustmentCents: 0 }, { adjustmentConfirmed: false }, { items: [] }]) {
      expect((await edit(changes)).status).toBe(409);
    }
    db.order.findFirst.mockResolvedValue({ ...ticket, status: "COMPLETED" });
    expect((await edit()).status).toBe(409);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it("does not overwrite a concurrent edit or handoff", async () => {
    db.order.updateMany.mockResolvedValue({ count: 0 });
    expect((await edit()).status).toBe(409);
    expect(db.orderItem.deleteMany).not.toHaveBeenCalled();
    expect(db.bill.update).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });
});
