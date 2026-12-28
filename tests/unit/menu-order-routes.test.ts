import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as createDish } from "@/app/api/admin/menu-items/route";
import { PATCH as editDish } from "@/app/api/admin/menu-items/[id]/route";
import { POST as delivery } from "@/app/api/public/delivery-orders/route";
import { POST as manual } from "@/app/api/admin/orders/manual/route";
import { PATCH as editOrder } from "@/app/api/admin/orders/[id]/route";
import { orderLine, portions, type MenuSize } from "@/lib/menuOptions";

const db = vi.hoisted(() => ({
  category: { findFirst: vi.fn() },
  menuItem: { create: vi.fn(), update: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
  restaurant: { findUnique: vi.fn() },
  order: { create: vi.fn(), update: vi.fn(), findFirst: vi.fn() },
  orderItem: { update: vi.fn(), deleteMany: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/lib/tenant", () => ({
  requireRestaurantUser: async () => ({ restaurantId: "shop", userId: "chef" }),
  tenantErrorResponse: (error: unknown) => { throw error; },
}));
vi.mock("@/lib/publicMenuCache", () => ({ invalidatePublicMenu: vi.fn() }));
vi.mock("@/lib/events", () => ({ emitOrderEvent: vi.fn() }));
vi.mock("@/lib/rateLimit", () => ({ checkSharedRateLimit: async () => ({ allowed: true }) }));

const sizes: MenuSize[] = [
  { amount: 1, unit: "kg", priceCents: 38000 },
  { amount: 250, unit: "g", priceCents: 10000 },
];
const dish = {
  id: "00000000-0000-4000-8000-000000000001", categoryId: "cat", name: "Snack box", sizes,
  isCombo: true, isAvailable: true, imageUrl: "/uploads/one.jpg", comboImageUrl: "/uploads/two.jpg", priceCents: 10000,
};
const items = portions(dish).map(line => orderLine(line.id, 1, line.priceCents));
function request(body: object) {
  return new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
}

describe("Menu options in order routes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.$transaction.mockImplementation(fn => fn(db));
    db.menuItem.findMany.mockResolvedValue([dish]);
    db.menuItem.findFirst.mockResolvedValue(dish);
    db.category.findFirst.mockResolvedValue({ id: "cat" });
    db.order.create.mockResolvedValue({ id: "order" });
  });

  it("derives the starting price, saves both images, and clears the second when disabling a combo", async () => {
    expect((await createDish(request({ ...dish, priceCents: 1 }))).status).toBe(201);
    expect(db.menuItem.create.mock.calls[0][0].data).toMatchObject({
      priceCents: 10000, sizes, restaurantId: "shop", imageUrl: dish.imageUrl, comboImageUrl: dish.comboImageUrl,
    });
    expect((await editDish(request({ isCombo: false }), { params: { id: dish.id } })).ok).toBe(true);
    expect(db.menuItem.update.mock.calls[0][0].data).toMatchObject({ isCombo: false, comboImageUrl: null });
  });

  it("rejects an orphan second image and invalid category changes", async () => {
    expect((await createDish(request({ ...dish, imageUrl: null }))).status).toBe(400);
    db.category.findFirst.mockResolvedValue(null);
    expect((await editDish(request({ categoryId: "other" }), { params: { id: dish.id } })).status).toBe(400);
    expect(db.menuItem.update).not.toHaveBeenCalled();
  });

  it("prices both delivery sizes from this restaurant and applies its discount once", async () => {
    db.restaurant.findUnique.mockResolvedValue({ id: "shop", isActive: true, openNow: true, discountActive: true, discountPercent: 10 });
    const payload = { items, slug: "shop", customerName: "Guest", customerPhone: "1234567890",
      deliveryAddress: "Test street 42", idempotencyKey: "00000000-0000-4000-8000-000000000002" };
    expect((await delivery(request({ ...payload, items: [{ ...items[0], expectedPriceCents: 1 }] }))).status).toBe(409);
    expect(db.order.create).not.toHaveBeenCalled();
    expect((await delivery(request(payload))).status).toBe(201);
    expect(db.menuItem.findMany.mock.calls[0][0].where.restaurantId).toBe("shop");
    expect(db.order.create.mock.calls[0][0].data).toMatchObject({ subtotalCents: 48000, totalCents: 43200,
      items: { create: [{ nameSnapshot: "Combo • Snack box · 1 kg" }, { nameSnapshot: "Combo • Snack box · 250 g" }] } });
  });

  it("keeps the correct line when removing one size from a manual takeaway order", async () => {
    expect((await manual(request({ items, orderType: "TAKEAWAY" }))).status).toBe(201);
    const created = db.order.create.mock.calls[0][0].data;
    expect(created.totalCents).toBe(48000);
    db.order.findFirst.mockResolvedValue({ ...created, id: "o", items: created.items.create.map((line: object, id: number) => ({ ...line, id: String(id) })) });
    db.order.update.mockResolvedValue({ id: "o" });
    expect((await editOrder(request({ items: [items[1]] }), { params: { id: "o" } })).ok).toBe(true);
    expect(db.orderItem.update.mock.calls[0][0]).toMatchObject({ where: { id: "1" }, data: { priceCentsSnapshot: 10000 } });
    expect(db.orderItem.deleteMany.mock.calls[0][0].where).toEqual({ orderId: "o", id: { in: ["0"] } });
    expect(db.order.update.mock.calls[0][0].data.totalCents).toBe(10000);
  });
});
