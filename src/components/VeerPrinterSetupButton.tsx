"use client";

import { useEffect, useState } from "react";
import { Bluetooth, Check, Printer, RefreshCw, X } from "lucide-react";
import { getVeerPrinterSetup, selectVeerPrinter } from "@/lib/kotPrint";

type PrinterSetup = Awaited<ReturnType<typeof getVeerPrinterSetup>>;

export default function VeerPrinterSetupButton() {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [setup, setSetup] = useState<PrinterSetup | null>(null);
  const [address, setAddress] = useState("");
  const [transport, setTransport] = useState<"CLASSIC" | "BLE">("CLASSIC");
  const [paperWidthDots, setPaperWidthDots] = useState<384 | 576>(384);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setAvailable(typeof window !== "undefined" && Boolean(window.veerPrinter?.postMessage));
  }, []);

  async function refreshSetup() {
    setLoading(true);
    setError("");
    try {
      const result = await getVeerPrinterSetup();
      setSetup(result);
      setAddress(result.selectedAddress ?? result.devices[0]?.address ?? "");
      setTransport(result.transport ?? (result.devices[0]?.type === "BLE" ? "BLE" : "CLASSIC"));
      setPaperWidthDots(result.paperWidthDots);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not read Bluetooth printers.");
    } finally {
      setLoading(false);
    }
  }

  function openSetup() {
    setOpen(true);
    void refreshSetup();
  }

  async function savePrinter() {
    if (!address) return setError("Pair a printer in Android Bluetooth settings first.");
    setSaving(true);
    setError("");
    try {
      await selectVeerPrinter({ address, transport, paperWidthDots });
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the printer.");
    } finally {
      setSaving(false);
    }
  }

  if (!available) return null;

  const selectedDevice = setup?.devices.find((device) => device.address === address);
  const transports = selectedDevice?.type === "BLE"
    ? ["BLE"] as const
    : selectedDevice?.type === "DUAL"
      ? ["CLASSIC", "BLE"] as const
      : ["CLASSIC"] as const;

  return <>
    <button type="button" onClick={openSetup} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-emerald-700/20 bg-white px-3 text-sm font-bold text-emerald-950 transition hover:bg-emerald-50" aria-label="Configure Veer Bluetooth printer">
      <Printer size={16} /><span className="hidden sm:inline">Printer setup</span>
    </button>

    {open && <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/55 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="veer-printer-title" className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <header className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
          <div><h2 id="veer-printer-title" className="flex items-center gap-2 text-base font-extrabold text-slate-900"><Bluetooth size={18} className="text-emerald-800" />Veer Bluetooth printer</h2><p className="mt-1 text-xs text-slate-500">Pair the printer in Android settings, then select it here.</p></div>
          <button type="button" onClick={() => setOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Close printer setup"><X size={18} /></button>
        </header>
        <div className="space-y-4 p-5">
          <div className="flex items-center justify-between"><label htmlFor="veer-device" className="text-sm font-bold text-slate-800">Paired printer</label><button type="button" onClick={() => void refreshSetup()} disabled={loading} className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-800 disabled:opacity-50"><RefreshCw size={13} className={loading ? "animate-spin" : ""} />Refresh</button></div>
          <select id="veer-device" value={address} onChange={(event) => { setAddress(event.target.value); const next = setup?.devices.find((device) => device.address === event.target.value); setTransport(next?.type === "BLE" ? "BLE" : "CLASSIC"); }} disabled={loading || !setup?.devices.length} className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100">
            {!setup?.devices.length ? <option value="">No paired Bluetooth printers</option> : setup.devices.map((device) => <option key={device.address} value={device.address}>{device.name} · {device.address}</option>)}
          </select>
          {!setup?.devices.length && <p className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-950">Open Android Settings → Bluetooth, pair the Veer printer, then return and tap Refresh.</p>}
          {selectedDevice && <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1.5 text-xs font-bold text-slate-600">Bluetooth mode<select value={transport} onChange={(event) => setTransport(event.target.value as "CLASSIC" | "BLE")} className="min-h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm font-medium text-slate-900">{transports.map((mode) => <option key={mode} value={mode}>{mode === "BLE" ? "Bluetooth LE" : "Bluetooth Classic"}</option>)}</select></label>
            <label className="space-y-1.5 text-xs font-bold text-slate-600">Paper width<select value={paperWidthDots} onChange={(event) => setPaperWidthDots(Number(event.target.value) as 384 | 576)} className="min-h-10 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm font-medium text-slate-900"><option value={384}>58 mm</option><option value={576}>80 mm</option></select></label>
          </div>}
          {setup?.selectedName && <p className="flex items-center gap-2 text-xs font-semibold text-emerald-800"><Check size={15} />Currently configured: {setup.selectedName}</p>}
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        </div>
        <footer className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-4"><button type="button" onClick={() => setOpen(false)} className="min-h-10 rounded-xl px-4 text-sm font-bold text-slate-600 hover:bg-white">Cancel</button><button type="button" onClick={() => void savePrinter()} disabled={!address || saving || loading} className="min-h-10 rounded-xl bg-emerald-950 px-4 text-sm font-bold text-white transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">{saving ? "Saving…" : "Use this printer"}</button></footer>
      </section>
    </div>}
  </>;
}
