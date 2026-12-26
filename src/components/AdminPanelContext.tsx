"use client";

import { createContext, useContext } from "react";
import { setAdminCacheRestaurantId } from "@/lib/cachedFetch";

type AdminPanelContextValue = { restaurantId: string; slug: string; restaurantName: string; userRole: string };
const AdminPanelContext = createContext<AdminPanelContextValue>({ restaurantId: "", slug: "", restaurantName: "Your Restaurant", userRole: "OWNER" });

export function AdminPanelContextProvider({
  value,
  children,
}: {
  value: AdminPanelContextValue;
  children: React.ReactNode;
}) {
  // This runs before child pages initialize their cache-backed state.
  if (typeof window !== "undefined") setAdminCacheRestaurantId(value.restaurantId);
  return <AdminPanelContext.Provider value={value}>{children}</AdminPanelContext.Provider>;
}

export function useAdminPanelContext() {
  return useContext(AdminPanelContext);
}
