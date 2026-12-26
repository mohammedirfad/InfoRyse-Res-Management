"use client";

import { adminCacheKey, prefetchJson } from "@/lib/cachedFetch";

// Start only the clicked page's reads alongside App Router navigation.
export const ADMIN_ROUTE_ENDPOINTS: Record<string, string[]> = {
  "/admin/dashboard": ["/api/admin/orders?view=dashboard"],
  "/admin/orders": ["/api/admin/orders?page=1&limit=25&status=all&search="],
  "/admin/bill": ["/api/admin/tables"],
  "/admin/deliveries": ["/api/admin/deliveries?page=1&filter=ALL&view=active"],
  "/admin/reservations": ["/api/admin/reservations"],
  "/admin/payments": [
    "/api/admin/bills?page=1&limit=10&search=&paymentMethod=all&paymentStatus=all",
  ],
  "/admin/menu": ["/api/admin/menu-items?page=1&limit=30", "/api/admin/categories"],
  "/admin/tables": ["/api/admin/tables"],
  "/admin/qr-menu": ["/api/admin/tables"],
  "/admin/customers": ["/api/admin/customers?page=1&limit=10&search="],
  "/admin/offers": ["/api/admin/me", "/api/admin/restaurant"],
  // Analytics pulls the full order and bill history; keep that heavy query
  // scoped to the page itself instead of firing it on a sidebar hover.
  "/admin/analytics": ["/api/admin/me"],
  "/admin/staff": ["/api/admin/staff"],
  "/admin/profile": ["/api/admin/restaurant", "/api/admin/me"],
  "/admin/settings": ["/api/admin/me"],
};

export function prefetchAdminRoute(pathname: string) {
  for (const url of ADMIN_ROUTE_ENDPOINTS[pathname] ?? []) {
    const key = pathname === "/admin/dashboard" ? "admin:dashboard-v2" : adminCacheKey(url);
    prefetchJson(key, url);
  }
}
