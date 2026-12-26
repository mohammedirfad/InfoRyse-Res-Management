import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as preview } from "@/app/api/admin/table-bill/[tableId]/route";
import { POST as generate } from "@/app/api/admin/table-bill/[tableId]/generate/route";
import { POST as prepare } from "@/app/api/admin/table-bill/[tableId]/prepare/route";
import { POST as settle } from "@/app/api/admin/bills/route";

const { tx, read, resolveRequests, user } = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(),
    tableSession: { update: vi.fn() },
    table: { update: vi.fn() },
    order: { findMany: vi.fn(async () => []) },
    bill: {
      findFirst: vi.fn(), create: vi.fn(),
      update: vi.fn(async ({ data }) => ({ ...data, id: "bill-1" })),
    },
  },
  read: vi.fn(), resolveRequests: vi.fn(async () => []),
  user: async () => ({ restaurantId: "restaurant-a" }),
}));

vi.mock("@/lib/tenant", () => ({
  requireRestaurantUser: user, requireFastRestaurantUser: user,
  tenantErrorResponse: (err: unknown) => { throw err; },
}));
vi.mock("@/lib/events", () => ({ emitOrderEvent: vi.fn() }));
vi.mock("@/lib/tableBillSnapshot", () => ({ readTableBill: read, resolveBillRequests: resolveRequests }));
vi.mock("@/lib/db", () => ({ db: { $transaction: (fn: Function) => fn(tx) } }));

const id = "00000000-0000-4000-8000-000000000001";
const params = { tableId: "t1" };
const request = () => new Request("http://localhost/api/admin/bills", {
  method: "POST",
  body: JSON.stringify({
    ...params, tableSessionId: id, tableLabel: "Table 1", customerPhone: "1234567890",
    subtotalCents: 1, taxCents: 0, packingCents: 0, totalCents: 1, items: [],
  }),
});

function snapshot() {
  return {
    table: { id: "t1", label: "Table 1" },
    restaurant: { taxName: "GST", taxPercent: 5, discountActive: true, discountPercent: 10 },
    session: {
      id, packingCents: 300,
      orders: [
        { id: "one", items: [{ nameSnapshot: "Tea", quantity: 3, servedQuantity: 1, priceCentsSnapshot: 1000 }] },
        { id: "two", items: [{ nameSnapshot: "Tea", quantity: 1, servedQuantity: 1, priceCentsSnapshot: 1000 }] },
      ],
    },
    preparedBill: { id: "bill-1", paymentStatus: "PENDING", shareToken: "test-only" },
  };
}

describe("Table billing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    read.mockResolvedValue(snapshot());
  });

  it("prices only served quantities identically at preview, generation, preparation and settlement", async () => {
    const expected = { subtotalCents: 2000, discountCents: 200, taxCents: 90, packingCents: 300, totalCents: 2190 };
    const { session } = await (await preview(request(), { params })).json();
    expect(session).toMatchObject(expected);
    for (const post of [generate, prepare]) {
      const res = await post(request(), { params });
      expect((await res.json()).bill).toMatchObject({ ...expected, paymentStatus: "PENDING" });
    }
    const { bill } = await (await settle(request())).json();
    expect(bill).toMatchObject({ ...expected, paymentStatus: "PAID" });
    expect(JSON.parse(bill.itemsJson)).toEqual([{ name: "Tea", unitPrice: 1000, quantity: 2, subtotal: 2000 }]);
    expect(tx.bill.create).not.toHaveBeenCalled();
    expect(tx.bill.update).toHaveBeenCalledTimes(3);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(3); // table lock only, no new bill numbers
    expect(read).toHaveBeenLastCalledWith(tx, "restaurant-a", "t1");
  });

  it("rejects stale sessions and paid bills before closing the table or writing another bill", async () => {
    const stale = snapshot();
    stale.session.id = "other";
    const paid = snapshot();
    paid.preparedBill.paymentStatus = "PAID";
    for (const state of [stale, paid]) {
      read.mockResolvedValue(state);
      expect((await settle(request())).status).toBe(409);
      expect((await prepare(request(), { params })).status).toBe(409);
    }
    expect(tx.tableSession.update).not.toHaveBeenCalled();
    expect(tx.bill.update).not.toHaveBeenCalled();
    expect(tx.bill.create).not.toHaveBeenCalled();
    expect(resolveRequests).not.toHaveBeenCalled();
  });
});
