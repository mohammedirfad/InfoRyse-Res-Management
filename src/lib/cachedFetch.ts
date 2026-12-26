"use client";
import { fetchWithRetry } from "@/lib/fetchWithRetry";
import { getQueryClient } from "@/lib/queryClient";
import { scopeAdminCacheKey } from "@/lib/tenantScope";

/**
 * Tiny client-side cache used by every admin screen (and the guest pages that
 * need a warm menu).
 *
 * Why it exists: every admin tab is a client component that used to start from
 * an empty screen and wait for one (sometimes three) API round-trips before it
 * could paint anything. With a Supabase pooler + a serverless cold start that
 * meant 20–30 s of "did the click work?".
 *
 * With this layer:
 *  - data is kept in memory AND in sessionStorage, so a tab paints instantly
 *    from the previous snapshot (even right after a reload or an HMR refresh);
 *  - the network refresh happens in the background and replaces the snapshot;
 *  - concurrent callers share one in-flight request (4 pages never fire 4 copies
 *    of the same query);
 *  - `invalidate()` is called after every mutation so the next read is fresh.
 */

type Entry = { data: unknown; savedAt: number };

const queryClient = getQueryClient();

/** Prefix for every key we store so the namespace can be cleared in one go. */
const STORAGE_PREFIX = "inforyse:cache:";

export type CachedFetchOptions = {
  /** How long a snapshot may be used while a refresh runs in the background. */
  ttlMs?: number;
  /** Hard ceiling — never paint data older than this, even while offline. */
  maxStaleMs?: number;
  /** Start the request in the background without awaiting it. */
  prefetch?: boolean;
  /** Apply a background refresh to the mounted page that requested it. */
  onUpdate?: (data: unknown) => void;
};

const DEFAULT_TTL = 60_000;
const DEFAULT_MAX_STALE = 24 * 60 * 60_000;
let activeRestaurantId: string | null = null;

/** Set by the authenticated admin layout before its pages read cached data. */
export function setAdminCacheRestaurantId(restaurantId: string | null) {
  activeRestaurantId = restaurantId;
}

function scopedKey(key: string) {
  return scopeAdminCacheKey(key, activeRestaurantId);
}

function refreshInBackground<T>(key: string, url: string, onUpdate?: (data: T) => void) {
  void fetchJsonCached<T>(key, url).then((data) => onUpdate?.(data)).catch(() => {});
}

function readStorage(key: string): Entry | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Entry;
    if (typeof parsed?.savedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStorage(key: string, entry: Entry) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(entry));
  } catch { /* Storage may be full or disabled — memory cache still works. */ }
}

/** Last snapshot we have for a key, or null. Synchronous: safe in useState(). */
export function peekCache<T>(key: string, maxStaleMs = DEFAULT_MAX_STALE): T | null {
  key = scopedKey(key);
  const entry = queryClient.getQueryData<Entry>([key]) ?? readStorage(key);
  if (!entry) return null;
  if (Date.now() - entry.savedAt > maxStaleMs) return null;
  queryClient.setQueryData([key], entry);
  return entry.data as T;
}

/** Write a value that came back from the server (or from an optimistic update). */
export function writeCache<T>(key: string, data: T) {
  key = scopedKey(key);
  const entry: Entry = { data, savedAt: Date.now() };
  queryClient.setQueryData([key], entry);
  writeStorage(key, entry);
}

/** Drop every cached response (used by keys that start with the prefix). */
export function invalidateCache(prefix?: string) {
  if (!prefix) {
    queryClient.clear();
    if (typeof window !== "undefined") {
      try {
        for (const key of Object.keys(window.sessionStorage)) {
          if (key.startsWith(STORAGE_PREFIX)) window.sessionStorage.removeItem(key);
        }
      } catch { /* ignore */ }
    }
    return;
  }
  prefix = scopedKey(prefix);
  queryClient.removeQueries({ predicate: (query) => typeof query.queryKey[0] === "string" && query.queryKey[0].startsWith(prefix) });
  if (typeof window !== "undefined") {
    try {
      for (const key of Object.keys(window.sessionStorage)) {
        if (key.startsWith(STORAGE_PREFIX + prefix)) window.sessionStorage.removeItem(key);
      }
    } catch { /* ignore */ }
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetchWithRetry(url, { ...init, cache: "no-store" });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as { error?: string } | null)?.error ?? `Request failed (${response.status})`;
    throw new Error(message);
  }
  return payload as T;
}

/**
 * Cache-first JSON GET. Returns the cached snapshot immediately when it is warm
 * (and refreshes in the background), otherwise waits for the network.
 */
export async function cachedJson<T>(
  key: string,
  url: string,
  options: CachedFetchOptions = {},
): Promise<{ data: T; fromCache: boolean }> {
  key = scopedKey(key);
  const { ttlMs = DEFAULT_TTL, maxStaleMs = DEFAULT_MAX_STALE, prefetch = false, onUpdate } = options;
  const entry = queryClient.getQueryData<Entry>([key]) ?? readStorage(key);
  const fresh = entry && Date.now() - entry.savedAt < ttlMs;

  if (fresh) {
    if (entry) queryClient.setQueryData([key], entry);
    // Refresh on route entry even when the persisted value is still within its
    // paint TTL; observers receive the newer value without waiting for expiry.
    refreshInBackground<T>(key, url, onUpdate);
    return { data: entry!.data as T, fromCache: true };
  }

  // If the browser has a usable older snapshot, never make an idle-resume
  // navigation wait for the network before painting it. Refresh in the
  // background so the next visit starts with newer data. Mutations invalidate
  // these keys and therefore still require a fresh server response.
  if (entry && Date.now() - entry.savedAt <= maxStaleMs) {
    queryClient.setQueryData([key], entry);
    refreshInBackground<T>(key, url, onUpdate);
    return { data: entry.data as T, fromCache: true };
  }

  const data = await fetchJsonCached<T>(key, url, { maxStaleMs });
  return { data, fromCache: false };
}

/** Always hits the network (deduplicated) and updates the cache. */
export function fetchJsonCached<T>(
  key: string,
  url: string,
  options: { maxStaleMs?: number } = {},
): Promise<T> {
  key = scopedKey(key);
  return queryClient.fetchQuery({
    queryKey: [key],
    staleTime: 0,
    queryFn: async () => {
      const data = await requestJson<T>(url);
      const entry: Entry = { data, savedAt: Date.now() };
      writeStorage(key, entry);
      return entry;
    },
  }).then((entry) => entry.data as T);
}

/** Fire-and-forget warm-up. Failures are silent: the page will fetch on demand. */
export function prefetchJson(key: string, url: string) {
  key = scopedKey(key);
  const entry = queryClient.getQueryData<Entry>([key]) ?? readStorage(key);
  if (entry && Date.now() - entry.savedAt < 15_000) return;
  void fetchJsonCached(key, url).catch(() => {});
}

/** Small helper for admin endpoints — all keys share one namespace per route. */
export function adminCacheKey(restaurantScopedPath: string) {
  return `admin:${restaurantScopedPath}`;
}
