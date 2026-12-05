"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { CalendarDays, CheckCircle2, Clock3, Download, Phone, RefreshCw, Users } from "lucide-react";

type TableInfo = { id: string; label: string; section: string | null; capacity: number | null; status: "AVAILABLE" | "OCCUPIED" | "RESERVED" | "OUT_OF_SERVICE" };
type TableData = { restaurant: { name: string; contactPhone: string | null; logoUrl: string | null; location: string | null }; tables: TableInfo[] };
const statusStyles: Record<TableInfo["status"], { text: string; style: string }> = {
  AVAILABLE: { text: "Available", style: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  OCCUPIED: { text: "Occupied for this time", style: "border-rose-200 bg-rose-50 text-rose-800" },
  RESERVED: { text: "Already booked", style: "border-amber-200 bg-amber-50 text-amber-800" },
  OUT_OF_SERVICE: { text: "Unavailable", style: "border-slate-200 bg-slate-100 text-slate-500" },
};
const pad = (value: number) => String(value).padStart(2, "0");
function localDateTimeValue(date: Date) { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`; }
function toIndiaIso(value: string) { return `${value}:00+05:30`; }
function firstBookableSlot() {
  const now = new Date(Date.now() + 30 * 60_000);
  now.setMinutes(Math.ceil(now.getMinutes() / 30) * 30, 0, 0);
  return localDateTimeValue(now);
}

function TableIllustration() {
  return <svg aria-hidden="true" viewBox="0 0 120 90" className="h-20 w-24 text-emerald-800">
    <rect x="32" y="28" width="56" height="34" rx="12" fill="currentColor" opacity=".12" stroke="currentColor" strokeWidth="3" />
    <path d="M46 62v12m28-12v12M25 40h7m56 0h7M25 52h7m56 0h7" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
    <circle cx="60" cy="45" r="7" fill="currentColor" opacity=".65" />
  </svg>;
}

export default function PublicTableAvailabilityPage() {
  const { slug } = useParams<{ slug: string }>();
  const [data, setData] = useState<TableData | null>(null);
  const [filter, setFilter] = useState<"available" | "all">("available");
  const [slot, setSlot] = useState(firstBookableSlot);
  const [selected, setSelected] = useState<TableInfo | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [guests, setGuests] = useState(2);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<{ id: string; tableLabel: string; startsAt: string; endsAt: string; guestCount: number; phone: string; name: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/public/table-availability/${encodeURIComponent(slug)}?startsAt=${encodeURIComponent(toIndiaIso(slot))}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load table availability.");
      setData(result); setError(""); setLastUpdated(new Date());
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not load table availability."); }
  }, [slug, slot]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const available = useMemo(() => data?.tables.filter((table) => table.status === "AVAILABLE") ?? [], [data]);
  const visible = filter === "available" ? available : data?.tables ?? [];
  const selectedStart = slot ? new Date(toIndiaIso(slot)) : null;
  const slotIsValid = Boolean(selectedStart && Number.isFinite(selectedStart.getTime()) && selectedStart.getTime() >= Date.now() + 5 * 60_000 && selectedStart.getTime() <= Date.now() + 60 * 24 * 60 * 60_000);
  function downloadReceipt() {
    if (!success || !data) return;
    const escape = (value: string) => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
    const dateText = new Intl.DateTimeFormat("en-IN", { dateStyle: "full", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(success.startsAt));
    const logo = data.restaurant.logoUrl ? `<img src="${escape(data.restaurant.logoUrl)}" alt="" style="width:72px;height:72px;border-radius:18px;object-fit:cover">` : `<div style="width:72px;height:72px;border-radius:18px;background:#f6c844;color:#132a1e;display:grid;place-items:center;font-size:30px;font-weight:800">${escape(data.restaurant.name.slice(0, 1).toUpperCase())}</div>`;
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Table booking - ${escape(data.restaurant.name)}</title><style>*{box-sizing:border-box}body{margin:0;padding:28px;background:#f7f5ee;color:#17231c;font:16px Arial,sans-serif}.receipt{max-width:620px;margin:auto;background:white;border:1px solid #e4e8e3;border-radius:24px;overflow:hidden;box-shadow:0 14px 40px #10281d14}.brand{display:flex;gap:18px;align-items:center;padding:28px;background:#10281d;color:white}.brand h1{margin:0;font-size:24px}.brand p{margin:7px 0 0;color:#f6d675;font-size:13px}.body{padding:28px}.tag{display:inline-block;padding:7px 11px;border-radius:20px;background:#e7f6ed;color:#17613b;font-size:12px;font-weight:bold}.body h2{margin:14px 0 4px;font-size:26px}.muted{color:#647268}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:24px 0}.cell{padding:15px;background:#f7f8f5;border-radius:14px}.label{display:block;color:#78837b;font-size:11px;text-transform:uppercase;letter-spacing:.08em}.value{display:block;margin-top:7px;font-weight:bold}.code{padding:14px;border:1px dashed #cbd6cd;border-radius:14px;font-family:monospace;word-break:break-all}.foot{padding:18px 28px;background:#fbf8f1;color:#647268;font-size:12px}@media print{body{padding:0;background:white}.receipt{box-shadow:none;border:0}}</style></head><body><article class="receipt"><header class="brand">${logo}<div><h1>${escape(data.restaurant.name)}</h1>${data.restaurant.location ? `<p>${escape(data.restaurant.location)}</p>` : `<p>Table reservation confirmation</p>`}</div></header><section class="body"><span class="tag">RESERVATION CONFIRMED</span><h2>${escape(success.tableLabel)}</h2><p class="muted">Please show this receipt when you arrive.</p><div class="grid"><div class="cell"><span class="label">Guest name</span><span class="value">${escape(success.name)}</span></div><div class="cell"><span class="label">Phone number</span><span class="value">${escape(success.phone)}</span></div><div class="cell"><span class="label">Date and time</span><span class="value">${escape(dateText)}</span></div><div class="cell"><span class="label">Party size</span><span class="value">${success.guestCount} guests</span></div><div class="cell"><span class="label">Reservation length</span><span class="value">90 minutes</span></div><div class="cell"><span class="label">Restaurant contact</span><span class="value">${escape(data.restaurant.contactPhone || "—")}</span></div></div><span class="label">Booking reference</span><p class="code">${escape(success.id)}</p></section><footer class="foot">Please arrive on time. Contact the restaurant if you need to change your booking.</footer></article></body></html>`;
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `table-booking-${success.id.slice(0, 8)}.html`; document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  async function book(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    if (!slotIsValid) { setError("Choose a valid date and time at least 5 minutes from now and within the next 60 days."); return; }
    setSubmitting(true); setError(""); setSuccess(null);
    try {
      const response = await fetch("/api/public/table-reservations", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, tableId: selected.id, customerName: name, customerPhone: phone, guestCount: guests, startsAt: toIndiaIso(slot), idempotencyKey: crypto.randomUUID() }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not reserve the table.");
      setSuccess({ id: result.reservation.id, tableLabel: selected.label, startsAt: result.reservation.startsAt, endsAt: result.reservation.endsAt, guestCount: guests, phone, name });
      setSelected(null); setName(""); setPhone(""); await load();
    } catch (reason) { const message = reason instanceof Error ? reason.message : "Could not reserve the table."; await load(); setError(message); }
    finally { setSubmitting(false); }
  }

  return <main className="min-h-screen bg-[#fbf8f1] px-4 py-6 sm:py-8"><section className="mx-auto max-w-5xl">
    <header className="overflow-hidden rounded-3xl bg-[#132A1E] text-white shadow-lg">
      <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-5 py-4 sm:px-7">
        <div className="mr-auto"><p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-200">{data?.restaurant.name ?? "Restaurant"}</p><h1 className="mt-1 text-xl font-black">Book a table</h1></div>
        <Link href={`/r/${encodeURIComponent(slug)}/delivery`} className="rounded-xl border border-white/25 px-4 py-2.5 text-sm font-bold">Home delivery</Link>
        <span className="rounded-xl bg-emerald-400/15 px-4 py-2.5 text-sm font-bold text-emerald-100">Table booking</span>
      </div>
      <div className="grid gap-4 px-5 py-6 sm:grid-cols-[1fr_auto] sm:items-center sm:px-7"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-amber-300">Plan your visit</p><h2 className="mt-2 text-2xl font-black">Choose your table and time</h2><p className="mt-2 max-w-xl text-sm text-white/70">Select a date and time to see tables free for your 90-minute booking. We’ll confirm your reservation here.</p>
        {data?.restaurant.contactPhone && <a href={`tel:${data.restaurant.contactPhone}`} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-400 px-4 py-3 text-sm font-black text-[#132A1E]"><Phone size={16} />Call restaurant</a>}</div><TableIllustration /></div>
    </header>

    <div className="mt-5 grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-[1fr_auto] sm:items-end">
      <label className="block"><span className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-700"><CalendarDays size={16} />Date and time</span><input required type="datetime-local" value={slot} min={firstBookableSlot()} max={localDateTimeValue(new Date(Date.now() + 60 * 24 * 60 * 60_000))} step={1800} onChange={(event) => { setSlot(event.target.value); setSelected(null); setSuccess(null); setError(""); }} className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-800" />{!slotIsValid && <span className="mt-1 block text-xs font-medium text-rose-700">Select a time at least 5 minutes from now, within 60 days.</span>}</label>
      <div className="flex items-center gap-2"><button onClick={() => setFilter("available")} className={`rounded-xl px-4 py-3 text-sm font-bold ${filter === "available" ? "bg-[#132A1E] text-white" : "bg-slate-100 text-slate-600"}`}>Available ({available.length})</button><button onClick={() => setFilter("all")} className={`rounded-xl px-4 py-3 text-sm font-bold ${filter === "all" ? "bg-[#132A1E] text-white" : "bg-slate-100 text-slate-600"}`}>All ({data?.tables.length ?? 0})</button><button aria-label="Refresh availability" onClick={() => void load()} className="rounded-xl border p-3 text-slate-600"><RefreshCw size={16} /></button></div>
    </div>

    {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    {success && <div className="relative mt-4 overflow-hidden rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950 shadow-sm sm:p-5">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden">{Array.from({ length: 18 }, (_, index) => <span key={index} className="booking-confetti absolute top-0 h-2 w-2 rounded-sm" style={{ left: `${(index * 37) % 100}%`, backgroundColor: ["#f5c842", "#13a879", "#f27c5c", "#7c83fd"][index % 4], animationDelay: `${(index % 6) * 90}ms` }} />)}</div>
      <div role="status" aria-live="polite" className="relative flex flex-col gap-3 sm:flex-row sm:items-start"><CheckCircle2 className="shrink-0 text-emerald-700" size={24} /><div className="min-w-0 flex-1"><p className="text-lg font-black">Your table is booked!</p><p className="mt-1 text-sm font-semibold">{success.tableLabel} · {new Intl.DateTimeFormat("en-IN", { dateStyle: "full", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(success.startsAt))}</p><p className="mt-1 text-sm">{success.name} · {success.guestCount} guests · {success.phone}</p><p className="mt-1 text-xs text-emerald-800">Booking reference: {success.id.slice(0, 8).toUpperCase()} · Show your receipt when you arrive.</p></div><button onClick={downloadReceipt} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#132A1E] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-900"><Download size={16} />Download receipt</button></div>
      <style>{`@keyframes booking-confetti{0%{transform:translateY(-12px) rotate(0);opacity:0}12%{opacity:1}100%{transform:translateY(170px) rotate(540deg);opacity:0}}.booking-confetti{animation:booking-confetti 1.8s ease-out both}@media(prefers-reduced-motion:reduce){.booking-confetti{animation:none;display:none}}`}</style>
    </div>}
    {data && visible.length === 0 && <div className="mt-5 rounded-2xl bg-white p-8 text-center text-sm text-slate-500">{filter === "available" ? "No tables are available for this time. Try another slot or call the restaurant." : "No tables have been added yet."}</div>}
    <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{visible.map((table) => { const status = statusStyles[table.status]; const isAvailable = table.status === "AVAILABLE"; return <article key={table.id} className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ${selected?.id === table.id ? "ring-2 ring-amber-400" : "ring-black/5"}`}>
      <div className="flex items-center justify-between"><TableIllustration /><span className={`rounded-full border px-2.5 py-1 text-xs font-bold ${status.style}`}>{status.text}</span></div>
      <div className="mt-1 flex items-end justify-between gap-2"><div><h3 className="font-black text-[#132A1E]">{table.label}</h3><p className="mt-1 text-xs text-slate-500">{table.section || "General"}{table.capacity ? ` · Up to ${table.capacity} guests` : ""}</p></div>
      {isAvailable ? <button onClick={() => { setSelected(table); if (table.capacity && guests > table.capacity) setGuests(table.capacity); }} className="rounded-xl bg-[#132A1E] px-4 py-2.5 text-sm font-bold text-white">Book</button> : <span className="text-xs text-slate-400">Not bookable</span>}</div>
    </article>; })}</div>

    {selected && <section className="mt-5 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-amber-200 sm:p-6"><div className="flex items-start justify-between"><div><p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Reservation details</p><h2 className="mt-1 text-xl font-black text-[#132A1E]">{selected.label}</h2><p className="mt-1 flex items-center gap-1.5 text-sm text-slate-500"><Clock3 size={15} />90-minute reservation</p><p className="mt-2 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-bold text-amber-950"><CalendarDays size={16} />{selectedStart && Number.isFinite(selectedStart.getTime()) ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(selectedStart) : "Choose a date and time"}</p></div><button onClick={() => setSelected(null)} className="text-sm font-bold text-slate-500">Close</button></div>
      <form onSubmit={book} className="mt-4 grid gap-3 sm:grid-cols-2"><input required minLength={2} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" autoComplete="name" className="rounded-xl border border-slate-200 px-4 py-3 text-sm"/><input required type="tel" minLength={10} maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone number" autoComplete="tel" className="rounded-xl border border-slate-200 px-4 py-3 text-sm"/><label className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm"><Users size={17} className="text-slate-500"/><span className="text-slate-500">Guests</span><input aria-label="Number of guests" required type="number" min={1} max={selected.capacity ?? 30} value={guests} onChange={(e) => setGuests(Number(e.target.value))} className="ml-auto w-16 text-right font-bold outline-none"/></label><button disabled={submitting || !slotIsValid} type="submit" className="rounded-xl bg-amber-400 px-5 py-3 text-sm font-black text-[#132A1E] disabled:opacity-50">{submitting ? "Booking…" : "Confirm reservation"}</button></form>
    </section>}
    {lastUpdated && <p className="mt-4 text-center text-xs text-slate-400">Availability refreshed {lastUpdated.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })} · updates every 15 seconds</p>}
    <Link href={`/r/${encodeURIComponent(slug)}/delivery`} className="mt-6 block text-center text-sm font-bold text-emerald-800">Browse home delivery menu →</Link>
  </section></main>;
}
