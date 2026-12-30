"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CheckCircle2, ChefHat } from "lucide-react";

const labels: Record<string, string> = {
  ACCEPTED: "Sent to the kitchen", PREPARING: "Preparing your order",
  READY: "Ready for pickup at the counter", COMPLETED: "Picked up", CANCELLED: "Order cancelled",
};

export default function CounterStatus({ token, initial, revision }: { token: string; initial: string; revision: number }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    if (["COMPLETED", "CANCELLED"].includes(status)) return;
    let active = true;
    let timer: number;
    let pending = false;
    let controller: AbortController;
    async function check() {
      if (pending || document.hidden) return;
      pending = true;
      window.clearTimeout(timer);
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      try {
        const res = await fetch("/api/public/counter-status", {
          headers: { Authorization: "Bearer " + token }, cache: "no-store", signal: controller.signal,
        });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (active) {
          setRetrying(false);
          setStatus(data.status);
          if (data.counterRevision > revision) router.refresh();
        }
      } catch {
        if (active) setRetrying(true);
      } finally {
        window.clearTimeout(timeout);
        pending = false;
        if (active) timer = window.setTimeout(check, 6000);
      }
    }
    timer = window.setTimeout(check, 6000);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [status, token, revision, router]);
  const ready = status === "READY" || status === "COMPLETED";
  return <div aria-live="polite" className={`flex items-center gap-3 rounded-2xl p-4 print:hidden ${ready ? "bg-emerald-100 text-emerald-950" : "bg-amber-100 text-amber-950"}`}>
    {ready ? <CheckCircle2 /> : <ChefHat />}
    <div><p className="font-bold">{labels[status] ?? status}</p>
      {retrying && <p className="text-xs">Reconnecting for updates…</p>}
    </div>
  </div>;
}
