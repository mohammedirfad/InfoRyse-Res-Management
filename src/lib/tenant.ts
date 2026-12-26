import { headers } from "next/headers";
import { getSession } from "./auth";
import { db } from "./db";
import { databaseUnavailableResponse } from "./databaseErrors";

const restaurantActiveCache = new Map<string, { active: boolean; expiresAt: number }>();
const RESTAURANT_ACTIVE_TTL_MS = 10_000;

export function invalidateRestaurantActiveCache(restaurantId: string) {
  restaurantActiveCache.delete(restaurantId);
}

/**
 * Session JWT verification only. Used by hot endpoints (notification polling,
 * dashboard counters) that must not spend an extra pooler round-trip on the
 * restaurant check on every poll — the admin layout already blocks suspended
 * restaurants, and mutations still go through `requireRestaurantUser`.
 */
export async function requireFastRestaurantUser() {
  const session = await getSession();
  if (!session) throw new UnauthorizedError("Not logged in");
  if (session.role !== "OWNER" && session.role !== "STAFF") {
    throw new ForbiddenError("Not a restaurant user");
  }
  if (!session.restaurantId) throw new ForbiddenError("No restaurant on session");
  // Another tab can change the shared login cookie. A client hint can only
  // reject a mismatch, never grant access or select the tenant.
  const expected = headers().get("x-admin-restaurant");
  if (expected && expected !== session.restaurantId) throw new UnauthorizedError("Restaurant session changed");
  const cached = restaurantActiveCache.get(session.restaurantId);
  if (cached && cached.expiresAt > Date.now() && !cached.active) {
    throw new ForbiddenError("Restaurant account is inactive");
  }
  return { userId: session.userId, role: session.role, restaurantId: session.restaurantId };
}

/**
 * TENANT ISOLATION — read this before touching any /api/admin/* route.
 *
 * Every admin API route MUST call one of these helpers FIRST, and MUST use
 * the returned restaurantId in every subsequent database query's `where`
 * clause. NEVER use a restaurantId that was sent by the client (body, query
 * string, header) for a WRITE or a scoped READ — always use the one that
 * came out of the signed session cookie. This is the one rule in this whole
 * codebase that has zero room for shortcuts.
 */

export class UnauthorizedError extends Error {}
export class ForbiddenError extends Error {}

/** For OWNER/STAFF routes — guarantees a restaurantId tied to this user's own session. */
export async function requireRestaurantUser() {
  const session = await getSession();
  if (!session) throw new UnauthorizedError("Not logged in");
  if (session.role !== "OWNER" && session.role !== "STAFF") {
    throw new ForbiddenError("Not a restaurant user");
  }
  if (!session.restaurantId) throw new ForbiddenError("No restaurant on session");
  // Another tab can change the shared login cookie. A client hint can only
  // reject a mismatch, never grant access or select the tenant.
  const expected = headers().get("x-admin-restaurant");
  if (expected && expected !== session.restaurantId) throw new UnauthorizedError("Restaurant session changed");
  const now = Date.now();
  let cached = restaurantActiveCache.get(session.restaurantId);
  if (!cached || cached.expiresAt <= now) {
    const restaurant = await db.restaurant.findUnique({ where: { id: session.restaurantId }, select: { isActive: true } });
    cached = { active: restaurant?.isActive === true, expiresAt: now + RESTAURANT_ACTIVE_TTL_MS };
    restaurantActiveCache.set(session.restaurantId, cached);
  }
  if (!cached.active) throw new ForbiddenError("Restaurant account is inactive");
  return { userId: session.userId, role: session.role, restaurantId: session.restaurantId };
}

/** Kitchen accounts receive access only to their restaurant's KDS APIs. */
export async function requireKitchenUser() {
  const session = await getSession();
  if (!session || session.role !== "KITCHEN" || !session.restaurantId) {
    throw new ForbiddenError("Kitchen access is required");
  }
  const user = await db.user.findFirst({
    where: { id: session.userId, role: "KITCHEN", restaurantId: session.restaurantId },
    select: { id: true, restaurant: { select: { isActive: true, name: true, location: true, contactPhone: true } } },
  });
  if (!user || !user.restaurant?.isActive) throw new ForbiddenError("Kitchen account is inactive");
  return {
    userId: user.id,
    role: "KITCHEN" as const,
    restaurantId: session.restaurantId,
    restaurant: user.restaurant,
  };
}

/** For /super/* routes only. */
export async function requireSuperAdmin() {
  const session = await getSession();
  if (!session) throw new UnauthorizedError("Not logged in");
  if (session.role !== "SUPER_ADMIN") throw new ForbiddenError("Not a super admin");
  return { userId: session.userId };
}

/** Standard error → HTTP response mapping for route handlers. */
export function tenantErrorResponse(err: unknown) {
  if (err instanceof UnauthorizedError) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (err instanceof ForbiddenError) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  const unavailable = databaseUnavailableResponse(err);
  if (unavailable) return unavailable;
  console.error(err); // goes to Sentry/logs — never leak internals to the client
  return Response.json({ error: "Internal error" }, { status: 500 });
}
