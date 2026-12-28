"use client";

import { Plus, Trash2 } from "lucide-react";
import { sizeUnits, type SizeUnit } from "@/lib/menuOptions";

export type SizeDraft = { amount: string; unit: SizeUnit; label: string; price: string };

export default function MenuSizeEditor({ rows, onChange, price }: {
  rows: SizeDraft[];
  onChange: (sizes: SizeDraft[]) => void;
  price: string;
}) {
  function update(index: number, patch: Partial<SizeDraft>) {
    onChange(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  function add() {
    onChange([...rows, { amount: "", unit: rows.at(-1)?.unit ?? "ml", label: "", price: rows.length ? "" : price }]);
  }
  return <section className="rounded-2xl border border-emerald-900/15 bg-[#f6faf7] p-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-sm font-bold text-emerald-950">Sizes & prices</h3>
      <button type="button" onClick={add} disabled={rows.length >= 20}
        className="inline-flex items-center gap-1 rounded-lg bg-emerald-950 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">
        <Plus size={14}/> Add size
      </button>
    </div>
    <p className="mt-1 text-xs leading-5 text-slate-600">{rows.length
      ? "Set the full price for each size. Remove all sizes to use one price."
      : "Optional for drinks and snacks. Try 250 ml, 1 L or 500 g."}</p>
    {rows.map((row, i) => <fieldset key={i} className="mt-3 min-w-0 border-t border-emerald-900/10 pt-2">
      <legend className="pr-2 text-xs font-semibold text-emerald-800">Size {i+1}</legend>
      <div className="flex items-center gap-2">
        <input className="input min-w-0 flex-1 bg-white" placeholder="Name (optional), e.g. Mini" aria-label={`Size ${i+1} name`}
          maxLength={30} value={row.label} onChange={e => update(i,{ label: e.target.value })} />
        <button type="button" aria-label={`Remove size ${i+1}`} className="rounded-lg p-2.5 text-rose-700 hover:bg-rose-50"
          onClick={() => onChange(rows.filter((_, n) => n !== i))}><Trash2 size={16}/></button>
      </div>
      <div className="mt-2 grid grid-cols-[1fr_4.5rem_1fr] gap-2 text-xs font-medium text-slate-600">
        <label className="min-w-0">Amount<input type="number" inputMode="decimal" min="0.001" step="0.001" className="input mt-1 min-w-0 bg-white" placeholder="250"
          value={row.amount} onChange={e => update(i,{amount:e.target.value})} /></label>
        <label>Unit<select className="input mt-1 bg-white" value={row.unit} onChange={e => update(i,{unit:e.target.value as SizeUnit})}>
          {sizeUnits.map(unit => <option key={unit}>{unit}</option>)}
        </select></label>
        <label className="min-w-0">Price (₹)<input className="input mt-1 min-w-0 bg-white" type="number" inputMode="decimal" min="0" step="0.01" placeholder="140"
          value={row.price} onChange={e => update(i,{price:e.target.value})} /></label>
      </div>
    </fieldset>)}
  </section>;
}
