"use client";

// Coalesce a burst without postponing the refresh indefinitely. If a change
// lands during a read, follow it with one more read after that request finishes.
export function watchAdminChanges(
  refresh: () => Promise<void>,
  matches: (event: { type: string; data?: any }) => boolean,
  intervalMs?: number,
  initial = false,
) {
  let disposed = false;
  let running = false;
  let dirty = false;
  let timer: number | undefined;
  const schedule = () => {
    if (disposed || document.hidden) return;
    dirty = true;
    if (!running && timer === undefined) timer = window.setTimeout(run, 400);
  };
  async function run() {
    timer = undefined;
    if (disposed || document.hidden) return;
    dirty = false;
    running = true;
    try { await refresh(); }
    finally {
      running = false;
      if (dirty) schedule();
    }
  }
  const onEvent = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (detail && (matches(detail) || detail.type === "resync")) schedule();
  };
  const onResume = () => {
    if (!document.hidden) {
      matches({ type: "resync" });
      schedule();
    }
  };
  if (initial) void run();
  const interval = intervalMs ? window.setInterval(schedule, intervalMs) : undefined;
  window.addEventListener("inforyse:restaurant-event", onEvent);
  document.addEventListener("visibilitychange", onResume);
  window.addEventListener("online", onResume);
  return () => {
    disposed = true;
    window.clearInterval(interval);
    window.clearTimeout(timer);
    window.removeEventListener("inforyse:restaurant-event", onEvent);
    document.removeEventListener("visibilitychange", onResume);
    window.removeEventListener("online", onResume);
  };
}
