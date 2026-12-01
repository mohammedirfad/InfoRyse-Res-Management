"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, Check, Clock3, Phone, RefreshCw, Users, X } from "lucide-react";

type Reservation = { id: string; customerName: string; customerPhone: string; guestCount: number; startsAt: string; endsAt: string; status: "BOOKED" | "SEATED" | "COMPLETED" | "CANCELLED"; table: { label: string; section: string | null } };
const fmt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const statusStyle = { BOOKED: "bg-amber-50 text-amber-800", SEATED: "bg-emerald-50 text-emerald-800", COMPLETED: "bg-slate-100 text-slate-600", CANCELLED: "bg-red-50 text-red-700" };

export default function ReservationsPage() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/reservations", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load reservations.");
      setReservations(data.reservations ?? []); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load reservations."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 20_000);
    const onEvent = () => { void load(); };
    window.addEventListener("inforyse:restaurant-event", onEvent);
    return () => { clearInterval(timer); window.removeEventListener("inforyse:restaurant-event", onEvent); };
  }, [load]);
  async function update(reservation: Reservation, status: "SEATED" | "COMPLETED" | "CANCELLED") {
    setBusy(reservation.id); setError("");
    try {
      const response = await fetch(`/api/admin/reservations/${reservation.id}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update reservation.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update reservation."); }
    finally { setBusy(""); }
  }
  const active = reservations.filter((r) => r.status === "BOOKED" || r.status === "SEATED");
  const history = reservations.filter((r) => r.status === "COMPLETED" || r.status === "CANCELLED");
  return <div className="min-h-screen bg-slate-50">
    <header className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#132A1E] to-[#2D5A3D] px-5 py-5 text-white sm:px-7"><div><h1 className="flex items-center gap-2 text-xl font-black"><CalendarDays size={21} />Table Reservations</h1><p className="mt-1 text-sm text-white/70">Upcoming guest bookings, table times and contact details.</p></div><button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-xl border border-white/20 px-3 py-2 text-sm font-bold"><RefreshCw size={15} />Refresh</button></header>
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <section><div className="mb-3 flex items-center justify-between"><h2 className="font-black text-slate-800">Upcoming and active</h2><span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">{active.length}</span></div>
        {active.length === 0 && !loading && <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">No upcoming reservations.</div>}
        <div className="space-y-3">{active.map((r) => <article key={r.id} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-black/5 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><h3 className="font-black text-[#132A1E]">{r.customerName}</h3><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusStyle[r.status]}`}>{r.status.replaceAll("_", " ")}</span></div><p className="mt-1 text-sm text-slate-600">{r.table.label}{r.table.section ? ` · ${r.table.section}` : ""}</p></div><a href={`tel:${r.customerPhone}`} className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold text-slate-700"><Phone size={14} />{r.customerPhone}</a></div>
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-600"><span className="inline-flex items-center gap-1.5"><Clock3 size={15} />{fmt.format(new Date(r.startsAt))}</span><span className="inline-flex items-center gap-1.5"><Users size={15} />{r.guestCount} guests</span></div>
          {r.status === "BOOKED" && <div className="mt-4 flex flex-wrap gap-2"><button disabled={busy === r.id} onClick={() => void update(r, "SEATED")} className="inline-flex items-center gap-1.5 rounded-lg bg-[#132A1E] px-3 py-2 text-sm font-bold text-white disabled:opacity-50"><Check size={15} />Mark seated</button><button disabled={busy === r.id} onClick={() => void update(r, "CANCELLED")} className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 disabled:opacity-50"><X size={15} />Cancel</button></div>}
          {r.status === "SEATED" && <button disabled={busy === r.id} onClick={() => void update(r, "COMPLETED")} className="mt-4 rounded-lg border px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">Complete reservation</button>}
        </article>)}</div>
      </section>
      {history.length > 0 && <section><h2 className="mb-3 font-black text-slate-800">Recently closed</h2><div className="space-y-2">{history.map((r) => <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-4 text-sm"><span className="font-bold">{r.customerName} · {r.table.label} · {r.guestCount} guests</span><span className="text-slate-500">{fmt.format(new Date(r.startsAt))}</span><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusStyle[r.status]}`}>{r.status}</span></div>)}</div></section>}
      {loading && <p className="py-5 text-center text-sm text-slate-500">Loading reservations…</p>}
    </main>
  </div>;
}
