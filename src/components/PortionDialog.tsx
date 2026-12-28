"use client";

import { useEffect, useRef } from "react";
import { Minus, Plus, X } from "lucide-react";
import { formatRupees, type MenuItem } from "@/components/CartContext";
import { portion, sizeLabel } from "@/lib/menuOptions";
import { ComboPhotos } from "./ComboPhotos";

export default function PortionDialog({ item, quantity, onChange, close, discount = 0 }: {
  item: MenuItem;
  quantity: (lineId: string) => number;
  onChange: (line: MenuItem, qty: number) => void;
  close: () => void;
  discount?: number;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    return () => { dialog.close(); document.body.style.overflow = old; };
  }, []);
  const options = (item.sizes ?? []).map(size => {
    const line = portion(item, size);
    return { line, label: sizeLabel(size), count: quantity(line.id) };
  });
  const count = options.reduce((n, row) => n + row.count, 0);
  const subtotal = options.reduce((sum, row) => sum + row.line.priceCents * row.count, 0);
  const price = (value: number) => formatRupees(value - Math.round(value * discount / 100));
  return <dialog ref={ref} aria-labelledby="portion-title" onCancel={close}
    onClick={e => { if (e.target === ref.current) close(); }}
    className="fixed inset-x-0 bottom-0 top-auto mx-auto mb-0 max-h-[90dvh] w-full max-w-md overflow-hidden rounded-t-3xl bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-black/55 sm:inset-y-0 sm:my-auto sm:rounded-3xl">
    <div className="flex max-h-[90dvh] flex-col">
      <header className="flex shrink-0 items-start gap-3 border-b border-slate-100 p-5">
        {item.imageUrl && <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-xl">
          {item.isCombo ? <ComboPhotos item={item}/> : <img src={item.imageUrl} alt="" className="h-full w-full object-cover"/>}
        </div>}
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-700">{item.isCombo ? "Combo offer" : "Choose your size"}</p>
          <h2 id="portion-title" className="line-clamp-3 break-words text-lg font-bold">{item.name}</h2>
        </div>
        <button onClick={close} aria-label="Close sizes" className="rounded-full bg-gray-100 p-2.5"><X size={18}/></button>
      </header>
      <div className="overflow-y-auto px-5">
        {item.description && <p className="mt-3 break-words text-sm text-slate-600">{item.description}</p>}
        <p className="py-3 text-xs text-slate-500">Add one or more sizes{discount > 0 ? ` · ${discount}% off` : ""}</p>
        <ul className="divide-y divide-gray-100">
          {options.map(({line,label,count}) => <li key={line.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0 break-words"><p className="text-sm font-semibold">{label}</p>
              <span className="text-sm font-bold text-emerald-900">{price(line.priceCents)}</span>
              {discount > 0 && <del className="ml-2 text-xs text-gray-400">{formatRupees(line.priceCents)}</del>}
            </div>
            {count ? <div className="flex shrink-0 items-center rounded-xl bg-emerald-950 text-white">
              <button aria-label={`Remove one ${label}`} onClick={() => onChange(line,count-1)} className="p-3"><Minus size={16}/></button>
              <span className="w-6 text-center text-sm font-bold">{count}</span>
              <button aria-label={`Add one ${label}`} disabled={!item.isAvailable || count >= 20} onClick={() => onChange(line,count+1)} className="p-3 disabled:opacity-40"><Plus size={16}/></button>
            </div> : <button aria-label={`Add ${label}`} disabled={!item.isAvailable} onClick={() => onChange(line,1)}
              className="w-[104px] shrink-0 rounded-xl border border-emerald-800 bg-emerald-50 py-2.5 text-sm font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50">{item.isAvailable ? "Add +" : "Sold out"}</button>}
          </li>)}
        </ul>
      </div>
      <footer className="shrink-0 border-t border-gray-100 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <button onClick={close} className="w-full rounded-xl bg-amber-400 px-4 py-3 font-bold text-emerald-950 hover:bg-amber-300">
          {count ? `Done · ${count} in cart · ${price(subtotal)}` : "Back to menu"}
        </button>
      </footer>
    </div>
  </dialog>;
}
