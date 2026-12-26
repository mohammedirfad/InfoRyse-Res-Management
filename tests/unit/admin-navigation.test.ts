import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prefetchAdminRoute } from "@/lib/adminPrefetch";
import { watchAdminChanges } from "@/lib/adminRefresh";
import {
  fetchJsonCached, invalidateCache, peekCache, setAdminCacheRestaurantId, writeCache,
} from "@/lib/cachedFetch";

const url = "/api/admin/tables";
const key = "admin:" + url;
const read = () => fetchJsonCached(key, url);
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, setInterval, clearInterval, clearTimeout }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal("fetch", request.mockReset());
  setAdminCacheRestaurantId("A");
});
afterEach(() => {
  invalidateCache();
  setAdminCacheRestaurantId(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Admin navigation", () => {
  it("keeps a snapshot after 35 minutes and shares the clicked route's in-flight refresh", async () => {
    writeCache(key, { version: 1 });
    vi.advanceTimersByTime(35 * 60_000);
    expect(peekCache(key)).toEqual({ version: 1 });
    request.mockResolvedValueOnce(Response.json({ version: 2 }));
    prefetchAdminRoute("/admin/tables");
    expect(await read()).toEqual({ version: 2 });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][1]?.headers).toEqual({ "X-Admin-Restaurant": "A" });
    expect(peekCache(key)).toEqual({ version: 2 });
  });

  it("reuses a completed click read only once and keeps explicit reloads fresh", async () => {
    request.mockResolvedValueOnce(Response.json(1)).mockResolvedValueOnce(Response.json(2));
    prefetchAdminRoute("/admin/bill");
    await vi.advanceTimersByTimeAsync(500);
    expect(await read()).toBe(1);
    expect(await read()).toBe(2);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("rejects late data after an account change and recovers after failed reads", async () => {
    request.mockResolvedValueOnce(Response.json("A"));
    const pending = read();
    setAdminCacheRestaurantId("B");
    await expect(pending).rejects.toThrow("superseded");
    expect(peekCache(key)).toBeNull();
    request.mockResolvedValueOnce(Response.json({ error: "Unauthorized" }, { status: 401 }));
    await expect(read()).rejects.toThrow("Unauthorized");
    request.mockResolvedValueOnce(Response.json("B"));
    expect(await read()).toBe("B");
    setAdminCacheRestaurantId("A");
    expect(peekCache(key)).toBeNull();
  });

  it("batches order bursts, catches changes during a read and resumes after idle", async () => {
    let finish!: () => void;
    const refresh = vi.fn(async () => {}).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const stop = watchAdminChanges(refresh, event => event.type === "order_created", 60_000);
    const burst = () => {
      for (let i = 0; i < 100; i++) {
        window.dispatchEvent(Object.assign(new Event("inforyse:restaurant-event"), { detail: { type: "order_created" } }));
      }
    };
    burst();
    await vi.advanceTimersByTimeAsync(500);
    burst();
    await vi.advanceTimersByTimeAsync(500);
    expect(refresh).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(500);
    expect(refresh).toHaveBeenCalledTimes(2);
    Object.assign(document, { hidden: true });
    await vi.advanceTimersByTimeAsync(35 * 60_000);
    expect(refresh).toHaveBeenCalledTimes(2);
    Object.assign(document, { hidden: false });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(500);
    expect(refresh).toHaveBeenCalledTimes(3);
    stop();
    burst();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });
});
