export function scopeAdminCacheKey(key: string, restaurantId: string | null) {
  if (!restaurantId || !key.startsWith("admin:")) return key;
  const prefix = `admin:${restaurantId}:`;
  return key.startsWith(prefix) ? key : `${prefix}${key.slice("admin:".length)}`;
}

export function isTenantRealtimeEvent(event: { type?: unknown; restaurantId?: unknown } | null | undefined, restaurantId: string) {
  if (!event || typeof event.type !== "string") return false;
  // Resync is a local reconciliation signal, never a server restaurant event.
  return event.type === "resync" || event.restaurantId === restaurantId;
}
