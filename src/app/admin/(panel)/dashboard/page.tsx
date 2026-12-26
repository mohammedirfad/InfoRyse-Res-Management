"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ShoppingBag, TrendingUp, Clock, CheckCircle, Plus, LayoutGrid, QrCode, BarChart2, ArrowRight
} from "lucide-react";
import { formatRupees } from "@/lib/utils";
import { peekCache, fetchJsonCached } from "@/lib/cachedFetch";
import type { DashboardData } from "@/lib/adminDashboard";
import { watchAdminChanges } from "@/lib/adminRefresh";
import { useAdminPanelContext } from "@/components/AdminPanelContext";

const DashboardCharts = dynamic(() => import("@/components/AdminDashboardCharts"), {
  ssr: false,
  loading: () => <div className="h-56 rounded-2xl bg-slate-100 animate-pulse" />,
});

const STATUS_COLORS: Record<string, string> = {
  NEW: "#EF4444", ACCEPTED: "#F59E0B", PREPARING: "#3B82F6",
  READY: "#8B5CF6", COMPLETED: "#10B981", CANCELLED: "#9CA3AF",
};

const QUICK_ACTIONS = [
  { href: "/admin/orders", label: "Live Orders",      icon: ShoppingBag, color: "bg-blue-50 text-blue-700 border-blue-200" },
  { href: "/admin/bill",   label: "Table Bill",       icon: Clock,       color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  { href: "/admin/menu",   label: "Add Menu Item",    icon: Plus,        color: "bg-green-50 text-green-700 border-green-200" },
  { href: "/admin/tables", label: "Manage Tables",    icon: LayoutGrid,  color: "bg-pink-50 text-pink-700 border-pink-200" },
  { href: "/admin/offers", label: "Create Offer",     icon: TrendingUp,  color: "bg-amber-50 text-amber-700 border-amber-200", ownerOnly: true },
  { href: "/admin/analytics", label: "View Reports",  icon: BarChart2,   color: "bg-indigo-50 text-indigo-700 border-indigo-200", ownerOnly: true },
];

const url = "/api/admin/orders?view=dashboard";
const key = "admin:dashboard-v2";

export default function DashboardPage() {
  const { restaurantId, restaurantName, userRole } = useAdminPanelContext();
  const [snapshot, setSnapshot] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const cached = peekCache<DashboardData>(key, 5 * 60_000);
    if (cached && cached.restaurantId === restaurantId) setSnapshot(cached);
    async function refresh() {
      try {
        const data = await fetchJsonCached<DashboardData>(key, url);
        if (cancelled) return;
        if (data.restaurantId !== restaurantId) {
          setSnapshot(null);
          throw new Error("Restaurant session changed");
        }
        setSnapshot(data);
        setFailed(false);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    const stop = watchAdminChanges(refresh, ({ type }) =>
      ["order_created", "order_updated", "bill_updated"].includes(type), 60_000, true);
    return () => { cancelled = true; stop(); };
  }, [restaurantId]);

  const now = new Date();
  const local = new Date(now.getTime() + 330 * 60000);
  const data = snapshot?.restaurantId === restaurantId && snapshot.day === local.toISOString().slice(0, 10) ? snapshot : null;
  const orders = data?.orders ?? [];
  const topDishes = data?.topDishes ?? [];
  const counts = data?.statusCounts ?? {};
  const todayCount = Object.values(counts).reduce((a, b) => a + b, 0);
  const pending = (counts.NEW ?? 0) + (counts.ACCEPTED ?? 0);
  const salesCents = Object.values(data?.hourlySales ?? {}).reduce((a, b) => a + b, 0);
  const changeText = (current: number, previous: number) => previous === 0 ? (current ? "New activity" : "No change") : `${current >= previous ? "+" : ""}${Math.round((current - previous) / previous * 100)}% vs yesterday`;
  const statusDistribution = Object.entries(counts).map(([name, value]) => ({
    name, value, color: STATUS_COLORS[name] ?? "#9CA3AF",
  }));
  const hourlyData = Array.from({ length: 24 }, (_, h) => ({
    time: `${h}:00`, sales: (data?.hourlySales[h] ?? 0) / 100,
  }));
  const hour = local.getUTCHours();
  const greeting = !snapshot ? "Welcome" : hour < 12 ? "Good Morning" : hour < 18 ? "Good Afternoon" : "Good Evening";

  return (
    <div className="p-6 space-y-6">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-[#132A1E] to-[#1C3C29] text-white px-6 py-5">
        <div className="absolute -top-6 -right-6 h-32 w-32 rounded-full bg-white/5" />
        <div className="absolute top-3 right-20 h-16 w-16 rounded-full bg-[#D4A94C]/10" />
        <div className="relative">
          <div className="mb-1 flex items-center gap-2 text-xs text-white/65" aria-live="polite">
            <span className={`h-2 w-2 rounded-full ${loading || failed || !data ? "bg-amber-300 animate-pulse" : "bg-emerald-300"}`} />
            {failed ? "Refresh failed · retrying automatically" : loading || !data ? "Refreshing dashboard" : "Dashboard up to date"}
          </div>
          <p className="text-white/60 text-sm">{snapshot && now.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "short", year: "numeric" })}</p>
          <h1 className="text-2xl font-display mt-0.5">{greeting}! 👋</h1>
          <p className="text-white/70 text-sm mt-1">Here's what's happening at {restaurantName} today.</p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          { label: "Total Orders", value: todayCount, icon: ShoppingBag, color: "text-[#132A1E]", bg: "bg-[#132A1E]/10", change: changeText(todayCount, data?.yesterdayCount ?? 0) },
          { label: "Total Sales", value: formatRupees(salesCents), icon: TrendingUp, color: "text-amber-600", bg: "bg-amber-50", change: `${changeText(salesCents, data?.yesterdaySales ?? 0)} · today` },
          { label: "Pending Orders", value: pending, icon: Clock, color: "text-orange-600", bg: "bg-orange-50", change: `${pending} awaiting` },
          { label: "Completed", value: counts.COMPLETED ?? 0, icon: CheckCircle, color: "text-green-600", bg: "bg-green-50", change: `${counts.PREPARING ?? 0} preparing` },
        ].map((c) => (
          <div key={c.label} className="card p-4 hover:shadow-md transition-shadow">
            <div className="flex items-center justify-between mb-3">
              <div className={`h-9 w-9 rounded-xl ${c.bg} flex items-center justify-center`}>
                <c.icon className={`h-5 w-5 ${c.color}`} />
              </div>
            </div>
            <p className="text-2xl font-bold text-gray-900">{data ? c.value : "—"}</p>
            <p className="text-xs text-gray-500 mt-0.5">{c.label}</p>
            <p className="text-xs text-green-600 mt-1">{data ? c.change : ""}</p>
          </div>
        ))}
      </div>

      <DashboardCharts hourlyData={hourlyData} statusDistribution={statusDistribution} />

      {/* Bottom row */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Recent Orders */}
        <div className="card xl:col-span-2">
          <div className="flex items-center justify-between p-5 border-b border-black/5">
            <h2 className="font-semibold text-gray-900">Recent Orders</h2>
            <Link href="/admin/orders" className="text-xs text-[#132A1E] font-medium flex items-center gap-1 hover:underline">
              View All <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="divide-y divide-black/5">
            {orders.slice(0, 6).map((o) => (
              <div key={o.id} className="flex items-center justify-between px-5 py-3">
                <div>
                  <p className="font-medium text-sm text-gray-900">#{o.orderNumber}</p>
                  <p className="text-xs text-gray-400">
                    {o.orderType === "DELIVERY" ? "Home delivery" : o.table ? `Table ${o.table.label}` : "Takeaway"}
                    {o.customerName ? ` · ${o.customerName}` : ""}
                  </p>
                </div>
                <span className="badge" style={{ background: STATUS_COLORS[o.status] + "20", color: STATUS_COLORS[o.status] }}>
                  {o.status}
                </span>
                <span className="text-sm font-semibold text-gray-900">{formatRupees(o.totalCents)}</span>
              </div>
            ))}
            {orders.length === 0 && (
              <div className="px-5 py-10 text-center text-gray-300">
                <ShoppingBag className="h-8 w-8 mx-auto mb-2" />
                <p className="text-sm">{data ? "No orders yet" : failed ? "Could not refresh orders" : "Loading orders…"}</p>
              </div>
            )}
          </div>
        </div>

        {/* Top selling + Quick actions */}
        <div className="space-y-4">
          {/* Top Selling */}
          <div className="card p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-gray-900">Top Selling Dishes</h2>
              <Link href="/admin/menu" className="text-xs text-[#132A1E] hover:underline">View All →</Link>
            </div>
            {topDishes.length > 0 ? (
              <div className="space-y-2.5">
                {topDishes.map(([name, count], i) => (
                  <div key={name} className="flex items-center gap-3">
                    <span className={`text-xs font-bold w-5 ${i === 0 ? "text-[#D4A94C]" : "text-gray-400"}`}>#{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-900 truncate">{name}</p>
                      <p className="text-xs text-gray-400">{count} sold</p>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-gray-400 text-center py-4">No sales data yet</p>
            )}
          </div>

          {/* Quick Actions */}
          <div className="card p-5">
            <h2 className="font-semibold text-gray-900 mb-3">Quick Actions</h2>
            <div className="grid grid-cols-3 gap-2">
              {QUICK_ACTIONS.filter(a => !(userRole === "STAFF" && a.ownerOnly)).slice(0, 6).map((a) => (
                <Link
                  key={a.href + a.label}
                  href={a.href}
                  prefetch={false}
                  className={`flex flex-col items-center gap-1.5 rounded-xl p-2.5 border text-center hover:opacity-80 transition-opacity ${a.color}`}
                >
                  <a.icon className="h-4 w-4" />
                  <span className="text-[10px] font-medium leading-tight">{a.label}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
