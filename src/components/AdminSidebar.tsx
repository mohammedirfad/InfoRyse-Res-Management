"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard, ShoppingBag, UtensilsCrossed, LayoutGrid, QrCode, Truck, CalendarDays,
  Tag, Users, BarChart2, User, Settings, ChefHat, Bell, Menu, X, Receipt, History, HeadphonesIcon
} from "lucide-react";
import { prefetchAdminRoute } from "@/lib/adminPrefetch";
import LogoutButton from "./LogoutButton";
import { invalidateCache } from "@/lib/cachedFetch";

type BadgeKind = "orders" | "deliveries" | "bills";
const NAV = [
  { href: "/admin/dashboard",  label: "Dashboard",          icon: LayoutDashboard },
  { href: "/admin/orders",     label: "Orders",             icon: ShoppingBag, badge: "orders" as BadgeKind },
  { href: "/admin/deliveries", label: "Home Deliveries",    icon: Truck, badge: "deliveries" as BadgeKind },
  { href: "/admin/reservations", label: "Reservations", icon: CalendarDays },
  { href: "/admin/bill",       label: "Table Bill",         icon: Receipt, badge: "bills" as BadgeKind },
  { href: "/admin/payments",   label: "Payment History",    icon: History },
  { href: "/admin/menu",       label: "Menu Management",    icon: UtensilsCrossed },
  { href: "/admin/tables",     label: "Table Management",   icon: LayoutGrid },
  { href: "/admin/qr-menu",    label: "QR Menu",            icon: QrCode },
  { href: "/admin/customers",  label: "Customers",          icon: Users },
  { href: "/admin/offers",     label: "Offers & Promotions",icon: Tag,           ownerOnly: true },
  { href: "/admin/analytics",  label: "Analytics",          icon: BarChart2,     ownerOnly: true },
  { href: "/admin/staff",      label: "Staff Management",   icon: ChefHat,       ownerOnly: true },
  { href: "/admin/profile",    label: "Restaurant Profile", icon: User,          ownerOnly: true },
  { href: "/admin/settings",   label: "Settings",           icon: Settings,      ownerOnly: true },
  { href: "/admin/support",    label: "Help & Support",     icon: HeadphonesIcon },
];

interface Props {
  restaurant: { id: string; name: string; openNow: boolean; slug: string } | null;
  userRole?: string;
}

export default function AdminSidebar({ restaurant, userRole = "OWNER" }: Props) {
  const pathname    = usePathname();
  const router      = useRouter();
  const [open, setOpen] = useState(false);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [notificationCounts, setNotificationCounts] = useState({ newTableOrders: 0, awaitingDeliveries: 0, pendingBillRequests: 0 });

  useEffect(() => {
    const startNavigation = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || link.target || link.origin !== location.origin || link.pathname === pathname) return;
      prefetchAdminRoute(link.pathname);
    };
    document.addEventListener("click", startNavigation, true);
    return () => document.removeEventListener("click", startNavigation, true);
  }, [pathname]);

  // Close sidebar when route changes on mobile
  useEffect(() => { setOpen(false); setPendingHref(null); }, [pathname]);
  useEffect(() => {
    if (!pendingHref) return;
    const timeout = window.setTimeout(() => setPendingHref(null), 15_000);
    return () => window.clearTimeout(timeout);
  }, [pendingHref]);

  useEffect(() => {
    let disposed = false;
    let refreshTimer: number | null = null;
    const refreshCounts = async () => {
      if (disposed || document.visibilityState === "hidden") return;
      try {
        const response = await fetch("/api/admin/notification-summary", { headers: { "X-Admin-Restaurant": restaurant?.id ?? "" }, cache: "no-store", signal: AbortSignal.timeout(8000) });
        if (!response.ok) return;
        const counts = await response.json();
        if (!disposed) setNotificationCounts({
          newTableOrders: Number(counts.newTableOrders) || 0,
          awaitingDeliveries: Number(counts.awaitingDeliveries) || 0,
          pendingBillRequests: Number(counts.pendingBillRequests) || 0,
        });
      } catch { /* Keep the last known badges while the network reconnects. */ }
    };
    const scheduleRefresh = () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => { refreshTimer = null; void refreshCounts(); }, 250);
    };
    const onVisible = () => { if (document.visibilityState === "visible") void refreshCounts(); };
    void refreshCounts();
    const poll = window.setInterval(onVisible, 60_000);
    window.addEventListener("inforyse:restaurant-event", scheduleRefresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      window.clearInterval(poll);
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      window.removeEventListener("inforyse:restaurant-event", scheduleRefresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Close on Escape key
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  const visibleNav = NAV.filter((item) => {
    if (userRole === "STAFF" && item.ownerOnly) return false;
    return true;
  });

  // Next 14 does not intercept clicks inside an <aside> that sits outside the
  // router's client boundary reliably; navigate explicitly so the click always
  // lands on the prefetched route instead of a full page load.
  function go(href: string, event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    setOpen(false);
    if (href === pathname) return;
    setPendingHref(href);
    router.push(href);
  }

  const sidebarContent = (
    <>
      {/* Logo */}
      <div className="px-5 py-5 border-b border-white/10 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-[#1F4733] to-[#132A1E] border border-[#D4A94C]/30 p-1.5 flex items-center justify-center flex-shrink-0 shadow-sm">
            <img src="/icon.svg" alt="InfoRyse" className="h-full w-full object-contain" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-black text-white text-lg tracking-tight leading-tight">
              Info<span className="text-[#D4A94C]">Ryse</span>
            </p>
            <p className="text-[9px] font-bold text-[#D4A94C]/90 tracking-wider uppercase leading-tight">
              Restaurant OS
            </p>
          </div>
          {/* Close button — mobile only */}
          <button onClick={() => setOpen(false)} className="ml-auto lg:hidden p-1 text-white/60 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        {restaurant && (
          <div className="mt-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-white font-medium truncate max-w-[130px]">{restaurant.name}</p>
              <div className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold flex-shrink-0
                ${restaurant.openNow ? "bg-green-500/20 text-green-400" : "bg-red-500/20 text-red-400"}`}>
                <div className={`h-1.5 w-1.5 rounded-full ${restaurant.openNow ? "bg-green-400 animate-pulse" : "bg-red-400"}`} />
                {restaurant.openNow ? "Open" : "Closed"}
              </div>
            </div>
            <div className="flex items-center">
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                userRole === "STAFF" ? "bg-amber-400/20 text-amber-300 border border-amber-400/30" : "bg-emerald-400/20 text-emerald-300 border border-emerald-400/30"
              }`}>
                {userRole === "STAFF" ? "Staff Operations" : "Owner / Admin"}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
        {visibleNav.map(({ href, label, icon: Icon, badge }) => {
          const active = pathname === href || (href !== "/admin/dashboard" && pathname.startsWith(href));
          const pending = pendingHref === href;
          const badgeCount = badge === "orders" ? notificationCounts.newTableOrders : badge === "deliveries" ? notificationCounts.awaitingDeliveries : badge === "bills" ? notificationCounts.pendingBillRequests : 0;
          return (
            <Link
              key={href}
              href={href}
              prefetch={false}
              onClick={(event) => go(href, event)}
              className={`${
                active || pending ? "admin-nav-item-active" : "admin-nav-item"
              } active:scale-[0.98] transition-all`}
              aria-current={active ? "page" : undefined}
              aria-busy={pending || undefined}
            >
              <Icon className={`h-4 w-4 flex-shrink-0 ${pending ? "animate-pulse" : ""}`} />
              <span className="truncate text-sm font-medium">{label}</span>
              {badgeCount > 0 && <span aria-label={`${badgeCount} pending ${label.toLowerCase()}`} className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold leading-none text-white shadow-sm">{badgeCount > 99 ? "99+" : badgeCount}</span>}
            </Link>
          );
        })}
      </nav>

      {/* Bottom */}
      <div className="p-3 border-t border-white/10 flex-shrink-0 space-y-1">
        <Link
          href="/admin/dashboard"
          prefetch={false}
          onClick={(event) => go("/admin/dashboard", event)}
          className="admin-nav-item text-sm">
          <Bell className="h-4 w-4" />Notifications
        </Link>
        <LogoutButton onSignOut={() => invalidateCache()} />
      </div>
    </>
  );

  return (
    <>
      {/* ── Desktop sidebar ─────────────────────────────────────────────────── */}
      <aside className="hidden lg:flex w-64 flex-shrink-0 admin-sidebar flex-col h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {/* ── Mobile hamburger button ──────────────────────────────────────────── */}
      <button
        onClick={() => setOpen(true)}
        className="lg:hidden fixed top-3 left-3 z-40 p-2.5 rounded-xl bg-[#132A1E] text-white shadow-lg"
        aria-label="Open menu">
        <Menu className="h-5 w-5" />
      </button>

      {/* ── Mobile overlay sidebar ──────────────────────────────────────────── */}
      {open && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm animate-fade-in"
            onClick={() => setOpen(false)} />
          {/* Sidebar panel */}
          <aside className="relative w-72 admin-sidebar flex flex-col h-full animate-slide-in-right shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
