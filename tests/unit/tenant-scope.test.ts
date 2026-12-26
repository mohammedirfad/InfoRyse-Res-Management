import { describe, expect, it } from "vitest";
import { isTenantRealtimeEvent, scopeAdminCacheKey } from "@/lib/tenantScope";

describe("admin tenant scope", () => {
  it("keeps admin cache keys separate for each restaurant", () => {
    const routeKey = "admin:/api/admin/orders?view=dashboard";
    expect(scopeAdminCacheKey(routeKey, "restaurant-a")).toBe("admin:restaurant-a:/api/admin/orders?view=dashboard");
    expect(scopeAdminCacheKey(routeKey, "restaurant-b")).toBe("admin:restaurant-b:/api/admin/orders?view=dashboard");
    expect(scopeAdminCacheKey(scopeAdminCacheKey(routeKey, "restaurant-a"), "restaurant-a")).toBe("admin:restaurant-a:/api/admin/orders?view=dashboard");
  });

  it("rejects missing or mismatched restaurant IDs on realtime events", () => {
    expect(isTenantRealtimeEvent({ type: "order_updated", restaurantId: "restaurant-a" }, "restaurant-a")).toBe(true);
    expect(isTenantRealtimeEvent({ type: "order_updated", restaurantId: "restaurant-b" }, "restaurant-a")).toBe(false);
    expect(isTenantRealtimeEvent({ type: "order_updated" }, "restaurant-a")).toBe(false);
    expect(isTenantRealtimeEvent({ type: "resync" }, "restaurant-a")).toBe(true);
  });
});
