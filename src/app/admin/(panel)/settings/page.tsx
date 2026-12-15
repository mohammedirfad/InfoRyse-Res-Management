"use client";

import { useEffect, useState } from "react";
import { Save, Bell, Shield, Trash2, AlertTriangle, Key, Percent, Plus, X } from "lucide-react";
import { cachedJson, invalidateCache } from "@/lib/cachedFetch";

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" aria-pressed={checked} onClick={() => onChange(!checked)}
      className={`relative h-6 w-10 rounded-full transition-colors flex-shrink-0 ${checked ? "bg-[#132A1E]" : "bg-gray-200"}`}>
      <div className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? "left-[18px]" : "left-0.5"}`} />
    </button>
  );
}

// ── MenuQrSettings must be its own component — hooks can't be used inside .map()
function MenuQrSettings() {
  const [showVegBadges,      setShowVegBadges]      = useState(true);
  const [showDescriptions,   setShowDescriptions]   = useState(true);
  const [allowInstructions,  setAllowInstructions]  = useState(true);
  const [showPrices,         setShowPrices]         = useState(true);
  const [showUnavailable,    setShowUnavailable]    = useState(true);

  const items = [
    { label:"Show Veg/Non-Veg Badges",       desc:"Display dietary indicators on menu items.", val:showVegBadges,     set:setShowVegBadges     },
    { label:"Show Item Descriptions",        desc:"Show descriptions below item names.",        val:showDescriptions,  set:setShowDescriptions  },
    { label:"Allow Special Instructions",   desc:"Let customers add notes per order.",          val:allowInstructions, set:setAllowInstructions },
    { label:"Show Prices",                   desc:"Display prices on the public menu.",          val:showPrices,        set:setShowPrices        },
    { label:"Show Unavailable Items",        desc:"Show unavailable items greyed out.",          val:showUnavailable,   set:setShowUnavailable   },
  ];
  return (
    <div className="card p-5 max-w-2xl space-y-1">
      <h2 className="font-semibold text-gray-900 mb-3">Menu & QR Settings</h2>
      {items.map(({ label, desc, val, set }) => (
        <div key={label} className="flex items-center justify-between py-3.5 border-t border-black/5 gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-gray-900">{label}</p>
            <p className="text-xs text-gray-400">{desc}</p>
          </div>
          <Toggle checked={val} onChange={set} />
        </div>
      ))}
    </div>
  );
}

export default function SettingsPage() {
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [tab, setTab] = useState("general");

  // Restaurant settings (from API)
  const [restName, setRestName]       = useState("");
  const [openNow, setOpenNow]         = useState(true);
  const [taxName, setTaxName]         = useState("GST");
  const [taxPercent, setTaxPercent]   = useState("5");
  const [additionalTaxes, setAdditionalTaxes] = useState<Array<{ name: string; percent: number }>>([]);
  const [upiPaymentId, setUpiPaymentId] = useState("");

  const [sessionTimeout, setSessionTimeout] = useState("720");
  const [notifs, setNotifs] = useState({
    newOrder: true, lowStock: false, customerReview: true, dailySales: false,
  });

  const [accessDenied, setAccessDenied] = useState(false);
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [deactivationName, setDeactivationName] = useState("");
  const [deactivationError, setDeactivationError] = useState("");
  const [deactivating, setDeactivating] = useState(false);

  useEffect(() => {
    cachedJson<{ role?: string; restaurant?: any }>("admin:/api/admin/me", "/api/admin/me")
      .then(({ data: d }) => {
        if (d.role === "STAFF") {
          setAccessDenied(true);
          return;
        }
        if (d.restaurant) {
          setRestName(d.restaurant.name ?? "");
          setOpenNow(d.restaurant.openNow ?? true);
          setTaxName(d.restaurant.taxName ?? "GST");
          setTaxPercent(String(d.restaurant.taxPercent ?? 5));
          setAdditionalTaxes(Array.isArray(d.restaurant.additionalTaxes) ? d.restaurant.additionalTaxes : []);
          setUpiPaymentId(d.restaurant.upiPaymentId ?? "");
        }
      })
      .catch(() => {});
    fetch("/api/admin/security-settings", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Could not load security settings.");
        setSessionTimeout(String(result.sessionTimeoutMinutes ?? 720));
      })
      .catch((error) => setFeedback({ type: "error", message: error instanceof Error ? error.message : "Could not load security settings." }));
  }, []);

  async function save() {
    setSaving(true);
    setFeedback(null);
    try {
      if (tab === "security") {
        const response = await fetch("/api/admin/security-settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionTimeoutMinutes: Number(sessionTimeout) }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Could not save security settings.");
        setSaved(true);
        setFeedback({ type: "success", message: result.message || "Security settings saved." });
        setTimeout(() => setSaved(false), 2500);
        return;
      }
      const response = await fetch("/api/admin/restaurant", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: restName, openNow,
          taxName, taxPercent: Number(taxPercent), additionalTaxes, upiPaymentId,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || result.message || "Could not save settings.");
      invalidateCache("admin:/api/admin/restaurant");
      invalidateCache("admin:/api/admin/me");
      setSaved(true);
      setFeedback({ type: "success", message: "Restaurant settings saved." });
      setTimeout(() => setSaved(false), 2500);
    } catch (error) {
      setSaved(false);
      setFeedback({ type: "error", message: error instanceof Error ? error.message : "Could not save settings." });
    } finally {
      setSaving(false);
    }
  }

  async function changePassword() {
    setPasswordSaving(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/admin/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(passwordForm),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not update password.");
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setFeedback({ type: "success", message: result.message || "Password updated successfully." });
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : "Could not update password." });
    } finally {
      setPasswordSaving(false);
    }
  }

  async function deactivateAccount() {
    setDeactivating(true);
    setDeactivationError("");
    try {
      const response = await fetch("/api/admin/restaurant", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmationName: deactivationName.trim() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not deactivate this account.");
      window.location.assign("/admin/login?accountDeactivated=1");
    } catch (error) {
      setDeactivationError(error instanceof Error ? error.message : "Could not deactivate this account.");
      setDeactivating(false);
    }
  }

  const TABS = [
    { id: "general",       label: "General Settings",     icon: "⚙️" },
    { id: "tax",           label: "Tax & Billing",        icon: "🧾" },
    { id: "menu",          label: "Menu & QR Settings",   icon: "🍽️" },
    { id: "notifications", label: "Notification Settings", icon: "🔔" },
    { id: "security",      label: "Security Settings",    icon: "🔒" },
    { id: "danger",        label: "Danger Zone",          icon: "⚠️" },
  ];

  if (accessDenied) {
    return (
      <div className="p-8 max-w-lg mx-auto text-center space-y-4 pt-16">
        <div className="h-16 w-16 mx-auto bg-amber-100 text-amber-700 rounded-2xl flex items-center justify-center">
          <Shield className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-bold text-slate-900">Owner Access Required</h2>
        <p className="text-sm text-slate-500">
          Restaurant Settings and Configuration can only be modified by the restaurant owner.
        </p>
        <div className="pt-2">
          <a href="/admin/orders" className="btn-primary bg-[#132A1E] text-white py-2.5 px-5 rounded-xl inline-flex text-xs font-bold">
            ← Return to Orders Queue
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col lg:flex-row h-full lg:h-screen overflow-hidden">
      {/* Settings sidebar nav — horizontal scroll on mobile, vertical on desktop */}
      <div className="lg:w-52 flex-shrink-0 border-b lg:border-b-0 lg:border-r border-black/5 bg-white p-3 flex flex-row lg:flex-col gap-1.5 overflow-x-auto lg:overflow-x-hidden no-scrollbar">
        <p className="hidden lg:block text-xs font-semibold text-gray-400 uppercase tracking-wide px-3 mb-1">Settings</p>
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`flex-shrink-0 lg:w-full flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-left transition-all whitespace-nowrap
              ${tab === t.id ? "bg-[#132A1E] text-white" : "text-gray-600 hover:bg-gray-50 border border-black/5 lg:border-0"}`}>
            <span>{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <div className="flex items-center justify-between px-4 lg:px-6 py-3.5 border-b border-black/5 bg-white flex-shrink-0">
          <h1 className="text-base lg:text-lg font-semibold text-gray-900">Settings 🌿</h1>
          <button onClick={() => void save()} disabled={saving || (tab !== "general" && tab !== "tax" && tab !== "security")}
            className="btn-primary bg-[#132A1E] text-white text-sm px-4 py-2 rounded-xl disabled:opacity-60">
            <Save className="h-4 w-4" /> {saving ? "Saving…" : saved ? "Saved ✓" : "Save Changes"}
          </button>
        </div>

        {feedback && (
          <div role={feedback.type === "error" ? "alert" : "status"} aria-live="polite"
            className={`mx-4 mt-3 rounded-xl border px-4 py-3 text-sm lg:mx-6 ${feedback.type === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-700"}`}>
            {feedback.message}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {tab === "general" && (
            <div className="card p-6 space-y-4 max-w-2xl">
              <h2 className="font-semibold text-gray-900">General Settings</h2>
              <div className="grid grid-cols-2 gap-4">
                <div className="col-span-2">
                  <label className="text-xs font-medium text-gray-600 mb-1 block">Restaurant Name</label>
                  <input className="input" value={restName} onChange={e => setRestName(e.target.value)} placeholder="Your restaurant name" />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 mb-1 block">Time Zone</label>
                  <select className="input"><option>(GMT+5:30) Asia/Kolkata</option></select>
                </div>
              </div>
              <div className="flex items-center justify-between py-3.5 border-t border-black/5">
                <div>
                  <p className="text-sm font-medium text-gray-900">Restaurant Open Now</p>
                  <p className="text-xs text-gray-400">Toggle to open or close your restaurant for orders</p>
                </div>
                <Toggle checked={openNow} onChange={setOpenNow} />
              </div>
            </div>
          )}

          {tab === "tax" && (
            <div className="card p-6 max-w-2xl space-y-5">
              <div className="flex items-center gap-2 mb-2">
                <Percent className="h-5 w-5 text-[#132A1E]" />
                <h2 className="font-semibold text-gray-900">Tax & Billing Configuration</h2>
              </div>
              <p className="text-sm text-gray-500">Add the tax rates your restaurant applies. Each rate is calculated on the discounted subtotal and shown as its own line on bills.</p>
              <div className="rounded-2xl border border-black/5 p-4 space-y-3">
                <div className="grid grid-cols-[1fr_130px] gap-3">
                  <div>
                    <label className="text-xs font-medium text-gray-600 mb-1 block">Primary tax</label>
                    <input className="input" placeholder="GST" value={taxName} onChange={e => setTaxName(e.target.value)} />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-gray-600 mb-1 block">Rate (%)</label>
                    <input className="input" type="number" min="0" max="30" step="0.01" value={taxPercent} onChange={e => setTaxPercent(e.target.value)} />
                  </div>
                </div>
                {additionalTaxes.map((tax, index) => (
                  <div key={index} className="grid grid-cols-[1fr_130px_40px] items-end gap-3 border-t border-black/5 pt-3">
                    <div>
                      <label className="text-xs font-medium text-gray-600 mb-1 block">Additional tax name</label>
                      <input className="input" placeholder="Service tax" value={tax.name} onChange={e => setAdditionalTaxes(current => current.map((item, i) => i === index ? { ...item, name: e.target.value } : item))} />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-gray-600 mb-1 block">Rate (%)</label>
                      <input className="input" type="number" min="0" max="30" step="0.01" value={tax.percent} onChange={e => setAdditionalTaxes(current => current.map((item, i) => i === index ? { ...item, percent: Number(e.target.value) } : item))} />
                    </div>
                    <button type="button" aria-label={`Remove ${tax.name || "tax"}`} onClick={() => setAdditionalTaxes(current => current.filter((_, i) => i !== index))} className="mb-1 flex h-10 items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
                <button type="button" onClick={() => setAdditionalTaxes(current => [...current, { name: "", percent: 0 }])} className="inline-flex items-center gap-2 rounded-xl border border-emerald-700/20 px-3 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50"><Plus className="h-4 w-4" /> Add another tax</button>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 mb-1 block">Optional UPI ID for bill payment QR</label>
                <input className="input" value={upiPaymentId} onChange={(e) => setUpiPaymentId(e.target.value)} placeholder="restaurant@upi" />
                <p className="text-xs text-gray-400 mt-1">Leave blank to omit the QR. Staff must confirm payment manually.</p>
              </div>

              {/* Preview */}
              <div className="bg-gray-50 rounded-2xl p-4 border border-black/5">
                <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-3">Bill Preview</p>
                <div className="space-y-1.5 text-sm font-mono">
                  {[{ name: taxName || "GST", percent: Number(taxPercent || 0) }, ...additionalTaxes].filter((tax) => tax.name.trim() && tax.percent > 0).map((tax, index) => (
                    <div key={index} className="flex justify-between text-gray-600">
                      <span>{tax.name} ({tax.percent}%)</span>
                      <span>Rs {((500 * tax.percent) / 100).toFixed(2)}</span>
                    </div>
                  ))}
                  <div className="flex justify-between font-bold text-gray-900 pt-1.5 border-t border-black/5">
                    <span>Total</span>
                    <span>Rs {(500 + ([{ name: taxName, percent: Number(taxPercent || 0) }, ...additionalTaxes].reduce((sum, tax) => sum + (tax.name.trim() ? tax.percent : 0), 0) * 5)).toFixed(2)}</span>
                  </div>
                </div>
              </div>
            </div>
          )}


          {tab === "notifications" && (
            <div className="card p-6 space-y-4 max-w-2xl">
              <div className="flex items-center gap-2 mb-2">
                <Bell className="h-5 w-5 text-[#132A1E]" />
                <h2 className="font-semibold text-gray-900">Notification Settings</h2>
              </div>
              <p className="text-sm text-gray-400">Manage your alerts and notifications.</p>
              {[
                { key: "newOrder",      label: "New Order Notification",   desc: "Get notified when a new order is received."     },
                { key: "lowStock",      label: "Low Stock Alert",          desc: "Get notified when items are low in stock."      },
                { key: "customerReview",label: "Customer Review Alert",    desc: "Get notified for new customer reviews."         },
                { key: "dailySales",    label: "Daily Sales Report",       desc: "Receive daily sales summary via email."         },
              ].map(({ key, label, desc }) => (
                <div key={key} className="flex items-center justify-between py-3 border-t border-black/5">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{label}</p>
                    <p className="text-xs text-gray-400">{desc}</p>
                  </div>
                  <Toggle checked={(notifs as any)[key]} onChange={(v) => setNotifs((prev) => ({ ...prev, [key]: v }))} />
                </div>
              ))}
            </div>
          )}

          {tab === "security" && (
            <div className="space-y-4 max-w-2xl">
              <div className="card p-6 space-y-4">
                <div className="flex items-center gap-2 mb-2">
                  <Shield className="h-5 w-5 text-[#132A1E]" />
                  <h2 className="font-semibold text-gray-900">Security Settings</h2>
                </div>
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  Two-factor authentication and login alerts are not enabled for this account yet. They are shown as unavailable instead of offering switches that do not take effect.
                </div>
                <div className="pt-3 border-t border-black/5">
                  <div>
                    <label className="text-xs font-medium text-gray-600 mb-1 block">Session Timeout</label>
                    <select className="input" value={sessionTimeout} onChange={(e) => setSessionTimeout(e.target.value)}>
                      <option value="15">15 Minutes</option>
                      <option value="30">30 Minutes</option>
                      <option value="60">1 Hour</option>
                      <option value="240">4 Hours</option>
                      <option value="720">12 Hours</option>
                    </select>
                    <p className="mt-1 text-xs text-gray-400">Sets the maximum sign-in duration. Changes apply after the next sign-in.</p>
                  </div>
                </div>
              </div>
              <div className="card p-6">
                <div className="flex items-center gap-2 mb-4">
                  <Key className="h-5 w-5 text-[#132A1E]" />
                  <h2 className="font-semibold text-gray-900">Change Password</h2>
                </div>
                <div className="space-y-3">
                  <input className="input" type="password" autoComplete="current-password" placeholder="Current password" value={passwordForm.currentPassword} onChange={(event) => setPasswordForm((form) => ({ ...form, currentPassword: event.target.value }))} />
                  <input className="input" type="password" autoComplete="new-password" minLength={8} placeholder="New password (at least 8 characters)" value={passwordForm.newPassword} onChange={(event) => setPasswordForm((form) => ({ ...form, newPassword: event.target.value }))} />
                  <input className="input" type="password" autoComplete="new-password" minLength={8} placeholder="Confirm new password" value={passwordForm.confirmPassword} onChange={(event) => setPasswordForm((form) => ({ ...form, confirmPassword: event.target.value }))} />
                  <button type="button" disabled={passwordSaving || !passwordForm.currentPassword || !passwordForm.newPassword || !passwordForm.confirmPassword} onClick={() => void changePassword()} className="btn-primary bg-[#132A1E] text-white text-sm px-5 py-2.5 disabled:cursor-not-allowed disabled:opacity-60">{passwordSaving ? "Updating…" : "Update Password"}</button>
                </div>
              </div>
            </div>
          )}

          {tab === "danger" && (
            <div className="card p-6 border-2 border-red-100 max-w-2xl">
              <div className="flex items-center gap-2 mb-4">
                <AlertTriangle className="h-5 w-5 text-red-500" />
                <h2 className="font-semibold text-red-600">Danger Zone</h2>
              </div>
              <p className="text-sm text-gray-500 mb-5">Review each action carefully before confirming it.</p>
              <div className="space-y-4">
                <div className="flex items-center justify-between p-4 rounded-2xl border border-red-100 bg-red-50/50">
                  <div>
                    <p className="text-sm font-semibold text-gray-900">Clear All Menu Items</p>
                    <p className="text-xs text-gray-400">Remove all menu items from this restaurant. Orders history is preserved.</p>
                  </div>
                  <button className="btn-primary border-2 border-red-200 text-red-500 text-sm px-4 py-2 hover:bg-red-50">Clear Menu</button>
                </div>
                <div className="flex items-center justify-between p-4 rounded-2xl border border-red-100 bg-red-50/50">
                  <div>
                    <p className="text-sm font-semibold text-gray-900">Deactivate Restaurant Account</p>
                    <p className="text-xs text-gray-400">Hide the restaurant from customers and block new logins. Existing records are retained and a Super Admin can reactivate it.</p>
                  </div>
                  <button type="button" onClick={() => { setDeactivationName(""); setDeactivationError(""); setShowDeactivateModal(true); }} className="btn-primary bg-red-500 text-white text-sm px-4 py-2">
                    <Trash2 className="h-4 w-4" /> Deactivate Account
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === "menu" && (
            <MenuQrSettings />
          )}
        </div>
      </div>
      {showDeactivateModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !deactivating) setShowDeactivateModal(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="deactivate-title" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600"><AlertTriangle className="h-5 w-5" /></span>
                <div>
                  <h2 id="deactivate-title" className="text-lg font-bold text-gray-900">Deactivate this restaurant?</h2>
                  <p className="mt-1 text-sm text-gray-600">The customer menu will be disabled and you will be signed out. Order and billing history will be kept.</p>
                </div>
              </div>
              <button type="button" aria-label="Close confirmation" disabled={deactivating} onClick={() => setShowDeactivateModal(false)} className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 disabled:opacity-50"><X className="h-5 w-5" /></button>
            </div>
            <label htmlFor="confirm-restaurant-name" className="mt-5 block text-sm font-semibold text-gray-800">Type <span className="select-all">{restName}</span> to confirm</label>
            <input id="confirm-restaurant-name" autoFocus autoComplete="off" value={deactivationName} onChange={(event) => setDeactivationName(event.target.value)} className="input mt-2 w-full" placeholder={restName} />
            {deactivationError && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{deactivationError}</p>}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" disabled={deactivating} onClick={() => setShowDeactivateModal(false)} className="rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50">Cancel</button>
              <button type="button" disabled={deactivating || deactivationName.trim().toLocaleLowerCase() !== restName.trim().toLocaleLowerCase()} onClick={() => void deactivateAccount()} className="rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">{deactivating ? "Deactivating…" : "Confirm deactivation"}</button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
