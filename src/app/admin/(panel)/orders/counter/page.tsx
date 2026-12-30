"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Banknote, Check, ChefHat, CreditCard, Minus, Plus, Printer, QrCode, ReceiptText, Search, ShoppingBag, Utensils } from "lucide-react";
import { ComboPhotos } from "@/components/ComboPhotos";
import { counterTotals, type CounterSettings } from "@/lib/counterTotals";
import { orderLine, portions, sizeLabel, type MenuOptions } from "@/lib/menuOptions";
import { formatRupees as money } from "@/lib/utils";
import { invalidateCache } from "@/lib/cachedFetch";
import { printKotTicket } from "@/lib/kotPrint";

type Category = { id: string; name: string };
type Dish = MenuOptions & { id: string; name: string; imageUrl?: string; priceCents: number; category: Category };
type Line = { id: string; name: string; priceCents: number; quantity: number };
type Config = { restaurant: CounterSettings & { name: string }; categories: Category[] };
type Draft = {
  id: string; orderNumber: number; revision: number; lines: Line[]; customerName: string | null; notes: string | null;
  paidCents: number; paymentMethod: string; settings: CounterSettings;
};
type Receipt = { orderId: string; orderNumber: number; bill: { billNumber: number; createdAt: string; paymentMethod: string; shareToken: string; totalCents: number } };
const methods = [{ id: "CASH", label: "Cash", Icon: Banknote }, { id: "UPI", label: "UPI", Icon: QrCode }, { id: "CARD", label: "Card", Icon: CreditCard }];
const endpoint = "/api/admin/orders/counter";

function Catalog({ categories, lines, adjust }: {
  categories: Category[]; lines: Line[]; adjust: (dish: Pick<Line, "id" | "name" | "priceCents">, delta: number) => void;
}) {
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<Dish[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const end = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  function reset() {
    setItems([]); setMore(false); setPage(1); setLoading(true);
    list.current?.scrollTo(0, 0);
  }
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setLoading(true); setError("");
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    const start = window.setTimeout(async () => {
      const params = new URLSearchParams({ available: "1", page: String(page), limit: "20", categoryId: category, search: search.trim() });
      try {
        const res = await fetch("/api/admin/menu-items?" + params, { cache: "no-store", signal: controller.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        if (!current) return;
        setItems(prev => page === 1 ? data.items : [...prev, ...data.items.filter((d: Dish) => !prev.some(x => x.id === d.id))]);
        setMore(data.pagination.hasMore);
      } catch {
        if (current) setError("Couldn’t load the menu.");
      } finally {
        window.clearTimeout(timeout);
        if (current) setLoading(false);
      }
    }, search && page === 1 ? 220 : 0);
    return () => { current = false; controller.abort(); clearTimeout(timeout); clearTimeout(start); };
  }, [category, page, search, retry]);

  useEffect(() => {
    if (!more || loading || error || !end.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { observer.disconnect(); setPage(page + 1); }
    }, { root: list.current, rootMargin: "0px 0px 100px" });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [more, page, loading, error]);

  const quantities = new Map(lines.map(l => [l.id, l.quantity]));
  return <>
    <div className="border-b bg-white px-4 pt-3">
      <label className="flex items-center gap-2 rounded-xl border bg-slate-50 px-3 text-slate-500 focus-within:border-emerald-600">
        <Search size={18}/><input type="search" placeholder="Search dishes or categories" aria-label="Search menu" className="min-w-0 flex-1 bg-transparent py-3 text-sm text-slate-900 outline-none" value={search}
          onChange={e => { reset(); setSearch(e.target.value); }}/>
      </label>
      <div className="flex gap-2 overflow-x-auto py-3">
        {[{ id: "", name: "All dishes" }, ...categories].map(c => <button key={c.id} aria-pressed={c.id === category}
          onClick={() => { if (c.id !== category) { reset(); setCategory(c.id); } }}
          className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition ${category === c.id ? "bg-emerald-950 text-white" : "bg-slate-100 text-slate-600 hover:bg-emerald-50"}`}>{c.name}</button>)}
      </div>
    </div>
    <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
      <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 2xl:grid-cols-3">
        {items.map(item => <article key={item.id} className="overflow-hidden rounded-2xl border bg-white shadow-sm transition hover:border-emerald-700/40">
          <div className="flex items-center gap-3 p-3">
            <div className="relative grid h-14 w-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-amber-50 text-amber-800">
              {item.imageUrl ? <ComboPhotos item={item}/> : <Utensils size={20}/>}
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">{item.isCombo ? "Combo · " : ""}{item.category.name}</p>
              <h3 className="break-words font-bold">{item.name}</h3>
            </div>
          </div>
          {portions(item).map((choice, i) => {
            const qty = quantities.get(choice.id) ?? 0;
            return <div key={choice.id} className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2">
              <div className="min-w-0 break-words text-sm">{item.sizes?.[i] && <p className="text-xs text-slate-500">{sizeLabel(item.sizes[i])}</p>}<strong>{money(choice.priceCents)}</strong></div>
              <div className="flex shrink-0 items-center gap-2">
                {qty > 0 && <><button className="rounded-lg bg-slate-100 p-2.5" aria-label={"Remove " + choice.name} onClick={() => adjust(choice,-1)}><Minus size={16}/></button><b>{qty}</b></>}
                <button className="flex items-center gap-1 rounded-lg bg-emerald-950 p-2.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-40" aria-label={"Add " + choice.name} disabled={qty >= 50 || (!qty && lines.length >= 50)} onClick={() => adjust(choice,1)}>{!qty && "Add"}<Plus size={16}/></button>
              </div>
            </div>;
          })}
        </article>)}
      </div>
      <div className="py-4 text-center text-sm text-slate-600">
        {loading ? "Loading dishes…" : error ? <button onClick={() => setRetry(r => r + 1)}>{error} Retry</button> :
          more ? <button ref={end} onClick={() => setPage(page + 1)}>Load more dishes</button> : !items.length ? "No available dishes found." : null}
      </div>
    </div>
  </>;
}

export default function CounterPage() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [method, setMethod] = useState("CASH");
  const [error, setError] = useState("");
  const [review, setReview] = useState(false);
  const [pending, setPending] = useState(false);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [attempt, setAttempt] = useState("");
  const submitting = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    const editId = new URLSearchParams(window.location.search).get("edit");
    fetch(editId ? endpoint + "?edit=" + encodeURIComponent(editId) : endpoint, { cache: "no-store", signal: controller.signal }).then(async r => {
      const data = await r.json();
      if (!active) return;
      if (!r.ok || !data.restaurant || (editId && !data.draft)) {
        setError(data.error || "Couldn’t load this order.");
        return;
      }
      if (data.draft) {
        const ticket = data.draft as Draft;
        setDraft(ticket); setLines(ticket.lines); setMethod(ticket.paymentMethod);
        setName(ticket.customerName || ""); setNotes(ticket.notes || "");
      }
      setConfig(data);
    }).catch(() => { if (active) setError("Couldn’t open the counter. Check your connection and login."); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; controller.abort(); clearTimeout(timeout); };
  }, []);

  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const totals = config && counterTotals(lines.reduce((n, l) => n + l.priceCents * l.quantity, 0), draft?.settings ?? config.restaurant);
  const adjustment = draft && totals ? totals.totalCents - draft.paidCents : 0;
  const adjustmentLabel = adjustment > 0 ? "Collect" : adjustment < 0 ? "Refund" : "No balance due";
  const changed = !draft || name !== (draft.customerName ?? "") || notes !== (draft.notes ?? "")
    || draft.lines.length !== lines.length || lines.some(l => !draft.lines.some(old => old.id === l.id && old.quantity === l.quantity));
  function adjust(dish: Pick<Line, "id" | "name" | "priceCents">, delta: number) {
    if (review) return;
    setError("");
    setLines(current => {
      const old = current.find(l => l.id === dish.id);
      if (!old) return delta > 0 && current.length < 50 ? [...current, { ...dish, quantity: 1 }] : current;
      return current.map(l => l.id === dish.id ? { ...l, quantity: Math.min(50, l.quantity + delta) } : l).filter(l => l.quantity > 0);
    });
  }

  async function confirm() {
    if (submitting.current || !totals || !lines.length) return;
    const key = attempt || crypto.randomUUID();
    setAttempt(key);
    submitting.current = true;
    setPending(true); setError("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(draft ? "/api/admin/orders/" + draft.id : endpoint, {
        method: draft ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ idempotencyKey: key, customerName: name.trim(), notes: notes.trim(),
          ...(draft ? { revision: draft.revision, adjustmentCents: adjustment, adjustmentConfirmed: true }
            : { paymentMethod: method, paymentReceived: true }),
          expectedTotalCents: totals.totalCents,
          items: lines.map(l => orderLine(l.id, l.quantity, l.priceCents)) }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status >= 500) throw new Error();
        setError(data.error || "Couldn’t save this order.");
        setAttempt("");
        return;
      }
      if (!data.bill?.shareToken) throw new Error();
      setReceipt(data); setReview(false); setAttempt("");
      invalidateCache("admin:/api/admin/orders");
      invalidateCache("admin:/api/admin/bills");
    } catch {
      setError("Couldn’t confirm the result. Retry the same order here. Do not collect payment again.");
    } finally {
      clearTimeout(timeout);
      submitting.current = false;
      setPending(false);
    }
  }
  function reset() {
    if (draft) { window.location.assign("/admin/orders/counter"); return; }
    setReceipt(null); setName(""); setNotes(""); setLines([]); setMethod("CASH"); setError(""); setCartOpen(false);
  }

  if (!config || !totals) return <div className="p-10 text-center text-sm">{error || "Opening counter…"}
    {error && <button onClick={() => window.location.reload()} className="ml-2 underline">Retry</button>}</div>;

  if (receipt) return <main className="grid min-h-[calc(100dvh-3.5rem)] lg:min-h-[100dvh] place-items-center bg-slate-50 p-5">
    <section className="w-full max-w-md rounded-3xl border bg-white p-6 text-center shadow-sm">
      <Check className="mx-auto mb-4 rounded-full bg-emerald-100 p-3 text-emerald-800" size={52}/>
      <p className="text-xs font-bold uppercase tracking-widest text-emerald-800">{draft ? "Updated · Sent to kitchen" : "Paid · Sent to kitchen"}</p>
      <h1 className="my-3 text-4xl font-black text-slate-900">Pickup #{receipt.orderNumber}</h1>
      <p className="text-sm text-slate-600">Bill #{receipt.bill.billNumber} · {money(receipt.bill.totalCents)} · {receipt.bill.paymentMethod}</p>
      <p className="my-5 text-sm text-slate-500">Give the guest their receipt. They can scan its QR code to check when the order is ready.</p>
      <a href={"/bill/" + receipt.bill.shareToken} target="_blank" rel="noopener noreferrer"
        className="flex items-center justify-center gap-2 rounded-xl bg-amber-400 p-3 font-bold text-emerald-950"><ReceiptText size={18}/> Open receipt · Print / PDF</a>
      <button onClick={() => printKotTicket({ restaurantName: config.restaurant.name, serviceType: "COUNTER",
        orderNumber: receipt.orderNumber, createdAt: receipt.bill.createdAt, customerName: name, notes,
        items: lines.map(line => ({ name: line.name, quantity: line.quantity })) })}
        className="my-3 flex w-full items-center justify-center gap-2 rounded-xl border p-3 text-sm font-bold"><Printer size={16}/> Print kitchen ticket</button>
      <a className="mb-3 block rounded-xl border border-emerald-800 py-3 text-sm font-bold text-emerald-900" href={`/admin/orders/counter?edit=${receipt.orderId}`}>Edit order</a>
      <button onClick={reset} className="w-full rounded-xl bg-emerald-950 p-3 font-bold text-white">Next customer</button>
      <Link href="/admin/orders" className="mt-5 inline-block text-sm font-semibold text-emerald-800">Track in Orders →</Link>
    </section>
  </main>;

  return <main className="flex h-[calc(100dvh-3.5rem)] lg:h-[100dvh] min-w-0 flex-col overflow-hidden bg-slate-50 text-slate-900">
    <header className="flex items-center gap-3 border-b bg-white py-4 pl-4 pr-4 lg:pr-24 lg:pl-5">
      <Link href="/admin/orders" aria-label="Back to orders" className="rounded-xl border p-2"><ArrowLeft size={18}/></Link>
      <div className="min-w-0"><p className="truncate text-[10px] font-bold uppercase tracking-widest text-emerald-700">{config.restaurant.name}</p>
        <h1 className="text-lg font-bold">{draft ? `Edit pickup #${draft.orderNumber}` : "Counter order"}</h1></div>
    </header>
    <div className="flex min-h-0 flex-1">
      <section className={`min-w-0 flex-1 flex-col lg:flex ${cartOpen ? "hidden" : "flex"}`}>
        <Catalog categories={config.categories} lines={lines} adjust={adjust}/>
        {count > 0 && <button className="m-3 flex items-center justify-between rounded-xl bg-emerald-950 p-4 font-semibold text-white lg:hidden" onClick={() => setCartOpen(true)}>
          <span>Review order ({count})</span><span>{money(totals.totalCents)} →</span></button>}
      </section>
      <aside className={`w-full flex-col border-l bg-white lg:flex lg:w-[340px] xl:w-[370px] ${cartOpen ? "flex" : "hidden"}`}>
        <div className="flex items-center gap-2 border-b p-4 text-sm font-bold"><ShoppingBag size={18}/> Current order ({count})
          <button className="ml-auto text-emerald-800 lg:hidden" onClick={() => setCartOpen(false)}>Add dishes</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          {!count && <p className="py-10 text-center text-sm text-slate-500">Select a dish to start an order.</p>}
          {lines.map(line => <div key={line.id} className="border-b py-3">
            <div className="flex justify-between gap-3 text-sm font-bold"><span className="min-w-0 break-words">{line.name}</span><span>{money(line.priceCents * line.quantity)}</span></div>
            <div className="mt-2 flex items-center gap-3 text-sm"><button aria-label={"Decrease " + line.name} className="rounded-lg border p-2" onClick={() => adjust(line,-1)}><Minus size={14}/></button>
              {line.quantity}<button aria-label={"Increase " + line.name} className="rounded-lg border p-2" disabled={line.quantity >= 50} onClick={() => adjust(line,1)}><Plus size={14}/></button>
              <span className="text-xs text-slate-500">{money(line.priceCents)} each</span></div>
          </div>)}
          {lines.length === 50 && <p className="py-2 text-xs text-amber-800">Maximum 50 different items per order.</p>}
          <div className="space-y-2 py-4">
            <input aria-label="Guest name" className="input" placeholder="Guest name (optional)" value={name} onChange={e => setName(e.target.value)} maxLength={100}/>
            <input aria-label="Kitchen note" className="input" placeholder="Kitchen note (optional)" value={notes} onChange={e => setNotes(e.target.value)} maxLength={500}/>
          </div>
        </div>
        <div className="max-h-[55dvh] space-y-2 overflow-y-auto border-t p-4 text-sm">
          <div className="flex justify-between"><span>Subtotal</span>{money(totals.subtotalCents)}</div>
          {totals.discountCents > 0 && <div className="flex justify-between text-emerald-700"><span>{totals.discountName} ({totals.discountPercent}%)</span>−{money(totals.discountCents)}</div>}
          {totals.taxBreakdown.map((tax, i) => <div key={i} className="flex justify-between text-slate-600"><span>{tax.name} ({tax.percent}%)</span>{money(tax.amountCents)}</div>)}
          <div className="flex justify-between py-2 text-xl font-bold"><span>Total</span>{money(totals.totalCents)}</div>
          {draft ? <div className="rounded-xl bg-slate-50 p-3">
            <p className="flex justify-between text-slate-600">Already paid · {method}<span>{money(draft.paidCents)}</span></p>
            <p className="mt-1 flex justify-between font-bold">{adjustmentLabel}<span>{money(Math.abs(adjustment))}</span></p>
          </div> : <div className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2">
            {methods.map(({ id, label, Icon }) => <button key={id} aria-pressed={method === id} onClick={() => setMethod(id)}
              className={`flex flex-col items-center gap-1 rounded-xl border py-2 text-xs font-bold ${method === id ? "border-emerald-800 bg-emerald-50 text-emerald-900" : "text-slate-500"}`}>
              <Icon size={18}/>{label}</button>)}
          </div>}
          <button disabled={!count || !changed} onClick={() => { setError(""); setReview(true); }} className="w-full rounded-xl bg-amber-400 p-3.5 font-bold text-emerald-950 disabled:opacity-50">{draft ? "Review changes" : "Review payment"} · {money(totals.totalCents)}</button>
        </div>
      </aside>
    </div>
    {review && <dialog ref={node => { if (node && !node.open) node.showModal(); }} onCancel={e => { e.preventDefault(); if (!attempt) setReview(false); }}
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-3xl p-6 text-slate-900 shadow-xl backdrop:bg-slate-950/50">
      <h2 className="text-lg font-bold">{draft ? `Update pickup #${draft.orderNumber}` : "Confirm payment"}</h2>
      <p className="my-3 text-3xl font-bold">{draft ? adjustmentLabel + (adjustment ? " " + money(Math.abs(adjustment)) : "") : money(totals.totalCents)} · {method}</p>
      <p className="mb-4 text-sm text-slate-600">{draft ? <>Revised total {money(totals.totalCents)}. {adjustment !== 0 && "Complete the payment adjustment first. "}The kitchen will receive the updated ticket immediately.</> : <>Confirm only after receiving payment. This records a paid bill and sends {count} {count === 1 ? "item" : "items"} to the kitchen.</>}</p>
      {error && <p role="alert" className="mb-3 text-sm text-rose-800">{error}</p>}
      <button onClick={confirm} disabled={pending} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-950 p-3 text-sm font-bold text-white disabled:opacity-60">
        <ChefHat size={18}/>{pending ? "Saving…" : attempt ? "Retry same order" : draft ? (adjustment > 0 ? "Payment received · Update order" : adjustment < 0 ? "Refund given · Update order" : "Update order & kitchen") : "Payment received · Send to kitchen"}
      </button>
      {!attempt && <button onClick={() => setReview(false)} className="mt-2 w-full p-2 text-sm font-semibold">Back to order</button>}
    </dialog>}
  </main>;
}
