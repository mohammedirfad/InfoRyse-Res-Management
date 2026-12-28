"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { MapPin, Minus, Plus, ShoppingBag, LoaderCircle, CheckCircle2, Phone, Navigation, Clock3, Search, Leaf, Sparkles, ArrowLeft, ArrowDownWideNarrow, CalendarDays, ArrowRight } from "lucide-react";
import { subscribeBrowserRealtime } from "@/lib/browserRealtime";
import { capitalizeInitials } from "@/lib/nameFormat";
import { LandingPage } from "../[qrToken]/landing";

import { menuBadgeScore, menuSearchText, portions, orderLine, type MenuOptions } from "@/lib/menuOptions";
import PortionDialog from "@/components/PortionDialog";
import { ComboPhotos } from "@/components/ComboPhotos";

type Item = MenuOptions & { id: string; name: string; description: string | null; priceCents: number; imageUrl: string | null; isAvailable: boolean; isVeg: boolean; isBestseller?: boolean; isPopular?: boolean; isChefsPick?: boolean; isTodaySpecial?: boolean };
type Category = { id: string; name: string; menuItems: Item[] };
type DeliveryOrder = { orderNumber: number; status: string; deliveryStatus: string | null; totalCents: number; createdAt: string; restaurant: { name: string }; bill?: { billNumber: number; totalCents: number; paymentStatus: string; shareToken: string | null } | null };
type MenuPayload = { restaurant: { name: string; openNow: boolean; logoUrl: string | null; contactPhone: string | null; discountActive: boolean; discountPercent: number; discountName: string | null }; categories: Category[] };

const money = (cents: number) => `₹${(cents / 100).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const stages = [
  { key: "CONFIRMED", label: "Order confirmed", description: "The restaurant accepted your order." },
  { key: "PREPARING", label: "Being prepared", description: "The kitchen is preparing your food." },
  { key: "READY", label: "Ready for delivery", description: "Your order is ready to leave." },
  { key: "OUT_FOR_DELIVERY", label: "Out for delivery", description: "The delivery is on its way." },
  { key: "DELIVERED", label: "Delivered", description: "Enjoy your meal." },
];

export default function HomeDeliveryPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug;
  const [menu, setMenu] = useState<MenuPayload | null>(null);
  const [menuError, setMenuError] = useState("");
  const [phase, setPhase] = useState<"landing" | "menu">("landing");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState("");
  const [menuSearch, setMenuSearch] = useState("");
  const [vegOnly, setVegOnly] = useState(false);
  const [highlightsOnly, setHighlightsOnly] = useState(false);
  const [priceSort, setPriceSort] = useState<"recommended" | "low" | "high">("recommended");
  const [sizeItem, setSizeItem] = useState<Item | null>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [address, setAddress] = useState("");
  const [addressLookup, setAddressLookup] = useState<"idle" | "loading" | "found" | "failed">("idle");
  const [addressLookupError, setAddressLookupError] = useState("");
  const [coordinates, setCoordinates] = useState<{ latitude: number; longitude: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState("");
  const [trackingToken, setTrackingToken] = useState("");
  const [order, setOrder] = useState<DeliveryOrder | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/public/delivery-menu/${encodeURIComponent(slug)}`, { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load the menu.");
        return data as MenuPayload;
      })
      .then((data) => { if (active) { setMenu(data); setSelectedCategory(""); } })
      .catch((reason) => { if (active) setMenuError(reason instanceof Error ? reason.message : "Could not load the menu."); });
    try {
      const saved = localStorage.getItem(`inforyse:delivery:${slug}`);
      if (saved) setTrackingToken(saved);
    } catch { /* Private browsing may disable local storage. */ }
    return () => { active = false; };
  }, [slug]);

  useEffect(() => {
    if (!trackingToken) return;
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch("/api/public/delivery-status", { headers: { Authorization: `Bearer ${trackingToken}` }, cache: "no-store" });
        const data = await response.json();
        if (response.ok && active) setOrder(data.order as DeliveryOrder);
      } catch { /* A short poll is retained as a fallback to realtime. */ }
    };
    void refresh();
    const poll = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 20_000);
    let stopRealtime: (() => void) | null = null;
    void subscribeBrowserRealtime({ scope: "delivery", trackingToken }, () => { void refresh(); }).then((stop) => {
      if (!active) stop?.(); else stopRealtime = stop;
    });
    return () => { active = false; window.clearInterval(poll); stopRealtime?.(); };
  }, [trackingToken]);

  const allItems = useMemo(() => menu?.categories.flatMap((category) => category.menuItems) ?? [], [menu]);
  const itemById = useMemo(() => new Map(allItems.flatMap(item => portions(item)).map((item) => [item.id, item])), [allItems]);
  const cartLines = Object.entries(cart).flatMap(([id, quantity]) => {
    const item = itemById.get(id);
    return item && quantity > 0 ? [{ item, quantity }] : [];
  });
  const totalCents = cartLines.reduce((sum, line) => sum + line.item.priceCents * line.quantity, 0);
  const payableCents = menu?.restaurant.discountActive
    ? Math.max(0, totalCents - Math.round(totalCents * menu.restaurant.discountPercent / 100))
    : totalCents;
  const visibleCategory = menu?.categories.find((category) => category.id === selectedCategory);
  const catalogItems = useMemo(() => menu?.categories.flatMap((category) => category.menuItems.map((item) => ({ ...item, categoryName: category.name }))) ?? [], [menu]);
  const visibleItems = useMemo(() => {
    const query = menuSearch.trim().toLocaleLowerCase();
    return catalogItems.filter((item) => (!selectedCategory || menu?.categories.find((category) => category.id === selectedCategory)?.menuItems.some((entry) => entry.id === item.id))
      && (!query || `${menuSearchText(item)} ${item.categoryName}`.toLocaleLowerCase().includes(query))
      && (!vegOnly || item.isVeg)
      && (!highlightsOnly || item.isCombo || item.isBestseller || item.isPopular || item.isChefsPick || item.isTodaySpecial))
      .sort((a, b) => priceSort === "low" ? a.priceCents - b.priceCents : priceSort === "high" ? b.priceCents - a.priceCents : Number(b.isBestseller) - Number(a.isBestseller));
  }, [catalogItems, menu, menuSearch, selectedCategory, vegOnly, highlightsOnly, priceSort]);
  const featuredItems = useMemo(() => menu?.categories.flatMap((category) => category.menuItems.filter(item => item.isAvailable).map((item) => ({
    ...item,
    categoryName: category.name,
  }))).sort((a, b) => menuBadgeScore(b) - menuBadgeScore(a)).slice(0, 6) ?? [], [menu]);
  const cartCount = cartLines.reduce((sum, line) => sum + line.quantity, 0);

  if (!trackingToken && phase === "landing" && menu) return <LandingPage
    restaurantName={menu.restaurant.name}
    restaurantLogo={menu.restaurant.logoUrl}
    tableLabel=""
    isOccupied={false}
    isOpen={menu.restaurant.openNow}
    featuredItems={featuredItems}
    totalItems={allItems.length}
    categories={menu.categories.length}
    cartCount={cartCount}
    cartTotalCents={payableCents}
    slug={slug}
    qrToken=""
    discountActive={menu.restaurant.discountActive}
    discountPercent={menu.restaurant.discountPercent}
    discountName={menu.restaurant.discountName ?? undefined}
    deliveryMode
    onDish={id => {
      const item = allItems.find(dish => dish.id === id);
      if (item?.sizes?.length) setSizeItem(item);
      else if (item) setMenuSearch(item.name);
      setPhase("menu");
      window.scrollTo(0, 0);
    }}
    onEnterMenu={() => { setPhase("menu"); window.scrollTo({ top: 0, behavior: "smooth" }); }}
    onOpenCart={() => { setPhase("menu"); window.setTimeout(() => document.getElementById("delivery-details")?.scrollIntoView({ behavior: "smooth", block: "center" }), 80); }}
  />;

  function setQuantity(itemId: string, quantity: number) {
    setCart((current) => {
      const next = { ...current };
      if (quantity < 1) delete next[itemId]; else next[itemId] = Math.min(20, quantity);
      return next;
    });
  }

  function useLocation() {
    if (!navigator.geolocation) { setError("Location is not available in this browser. Enter your address below."); return; }
    setLocating(true);
    setError("");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const pin = { latitude: position.coords.latitude, longitude: position.coords.longitude };
        setCoordinates(pin);
        setLocating(false);
        setAddressLookup("loading");
        setAddressLookupError("");
        void fetch("/api/public/reverse-geocode", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pin),
        }).then(async (response) => {
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || "Could not find a street address for this pin.");
          if (result.address) { setAddress(result.address); setAddressLookup("found"); }
          else { setAddressLookup("failed"); setAddressLookupError("No nearby address was found. Please type your house, street, area and landmark."); }
        }).catch((reason) => {
          setAddressLookup("failed");
          setAddressLookupError(reason instanceof Error ? reason.message : "Address lookup failed. Please type your address.");
        });
      },
      () => { setError("Could not get your location. Allow location access or enter your address manually."); setLocating(false); },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
    );
  }

  async function placeOrder(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!menu?.restaurant.openNow) { setError("This restaurant is currently closed."); return; }
    if (!cartLines.length) { setError("Add at least one available item to your order."); return; }
    setPlacing(true); setError("");
    const idempotencyKey = crypto.randomUUID();
    try {
      const response = await fetch("/api/public/delivery-orders", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug, idempotencyKey, customerName, customerPhone, deliveryAddress: address,
          deliveryLatitude: coordinates?.latitude, deliveryLongitude: coordinates?.longitude,
          items: cartLines.map(({ item, quantity }) => orderLine(item.id, quantity, item.priceCents)),
          website: "",
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not place your order.");
      setTrackingToken(data.trackingToken);
      try { localStorage.setItem(`inforyse:delivery:${slug}`, data.trackingToken); } catch { /* Tracking still works until this tab closes. */ }
      setCart({});
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not place your order.");
    } finally { setPlacing(false); }
  }

  if (trackingToken) {
    const delivered = order?.deliveryStatus === "DELIVERED";
    const cancelled = order?.deliveryStatus === "CANCELLED" || order?.status === "CANCELLED";
    const activeIndex = order?.deliveryStatus === "AWAITING_CONFIRMATION" ? -1
      : order?.deliveryStatus === "DELIVERED" ? 4
      : order?.deliveryStatus === "OUT_FOR_DELIVERY" ? 3
      : order?.status === "READY" ? 2
      : order?.status === "PREPARING" ? 1
      : order?.status === "ACCEPTED" ? 0 : -1;
    return <main className="min-h-screen bg-[#fbf8f1] px-4 py-8"><section className="mx-auto max-w-xl rounded-3xl bg-white p-6 shadow-lg sm:p-8">
      <p className="text-xs font-bold uppercase tracking-[.22em] text-emerald-700">{order?.restaurant.name ?? menu?.restaurant.name ?? "Home delivery"}</p>
      <h1 className="mt-2 text-2xl font-black text-[#132A1E]">{delivered ? "Order delivered" : cancelled ? "Order cancelled" : "Your delivery order"}</h1>
      <p className="mt-2 text-sm text-slate-600">{order ? `Order #${order.orderNumber} · ${money(order.bill?.totalCents ?? order.totalCents)}` : "Loading your order status…"}</p>
      {order && !cancelled && <div className="mt-7 space-y-5">{stages.map((stage, index) => {
        const done = delivered || index <= activeIndex;
        return <div key={stage.key} className="flex gap-3">
          <span className={`mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${done ? "bg-[#132A1E] text-white" : "bg-slate-100 text-slate-400"}`}>{done ? <CheckCircle2 size={17} /> : index + 1}</span>
          <div><p className={`font-bold ${done ? "text-[#132A1E]" : "text-slate-400"}`}>{stage.label}</p><p className="text-sm text-slate-500">{stage.description}</p></div>
        </div>;
      })}</div>}
      {order?.deliveryStatus === "AWAITING_CONFIRMATION" && <p className="mt-5 rounded-xl bg-amber-50 p-4 text-sm text-amber-800">Your order is waiting for the restaurant to confirm. Keep your phone available.</p>}
      <div className="mt-6 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900"><strong>Cash on delivery:</strong> Pay {money(order?.bill?.totalCents ?? order?.totalCents ?? totalCents)} when your order arrives.</div>
      {order?.bill?.shareToken && <a href={`/bill/${encodeURIComponent(order.bill.shareToken)}`} target="_blank" rel="noreferrer" className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-white p-4 text-sm font-bold text-emerald-900 shadow-sm transition hover:bg-emerald-50"><span>View bill #{order.bill.billNumber} · {money(order.bill.totalCents)}</span><span>Open bill →</span></a>}
      <p className="mt-4 flex items-center gap-2 text-xs text-slate-400"><Clock3 size={14} />Live updates enabled. This page checks again if the connection drops.</p>
      {menu?.restaurant.contactPhone && <a className="mt-6 inline-flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-semibold text-[#132A1E]" href={`tel:${menu.restaurant.contactPhone}`}><Phone size={16} /> Call restaurant</a>}
      <button onClick={() => { setTrackingToken(""); setOrder(null); }} className="mt-6 block text-sm font-bold text-emerald-800">Back to menu</button>
    </section></main>;
  }

  if (checkoutOpen && cartLines.length > 0) return <main className="min-h-screen bg-[#f4f6f1] pb-32">
    <header className="sticky top-0 z-20 border-b border-white/10 bg-[#10281d] px-4 py-4 text-white shadow-lg"><div className="mx-auto flex max-w-3xl items-center gap-3"><button onClick={() => setCheckoutOpen(false)} aria-label="Back to menu" className="rounded-xl border border-white/20 p-2.5"><ArrowLeft size={18} /></button><div className="min-w-0 flex-1"><p className="text-xs font-bold uppercase tracking-wider text-amber-200">{menu?.restaurant.name}</p><h1 className="text-lg font-black">Delivery checkout</h1></div><span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold">Step 2 of 2</span></div></header>
    <form onSubmit={placeOrder} className="mx-auto max-w-3xl space-y-4 px-4 py-5">
      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5"><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Delivery contact</p><h2 className="mt-1 text-lg font-black text-[#132A1E]">Who should we contact?</h2></div><Phone className="text-emerald-800" size={20} /></div><div className="mt-4 grid gap-3 sm:grid-cols-2"><label className="text-sm font-semibold text-slate-700">Full name<input required minLength={2} maxLength={100} value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Name for the order" autoComplete="name" className="mt-1.5 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-emerald-700" /></label><label className="text-sm font-semibold text-slate-700">Phone number<input required type="tel" minLength={10} maxLength={20} value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="10-digit mobile number" autoComplete="tel" className="mt-1.5 w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-emerald-700" /></label></div></section>
      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5"><div><p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Drop-off location</p><h2 className="mt-1 text-lg font-black text-[#132A1E]">Where should we deliver?</h2><p className="mt-1 text-sm text-slate-500">Add a full address and pin so the driver can find you.</p></div><button type="button" disabled={locating} onClick={useLocation} className="mt-4 inline-flex items-center gap-2 rounded-xl border border-emerald-800 px-4 py-3 text-sm font-bold text-emerald-900 disabled:opacity-60">{locating ? <LoaderCircle className="animate-spin" size={17} /> : <Navigation size={17} />}{locating ? "Finding your location…" : coordinates ? "Update my location pin" : "Use my current location"}</button>
        {coordinates && <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-900"><span><strong>Pin saved:</strong> {coordinates.latitude.toFixed(6)}, {coordinates.longitude.toFixed(6)}</span><a className="font-bold underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${coordinates.latitude},${coordinates.longitude}`}>Open map</a></div>}
        <label className="mt-4 block text-sm font-semibold text-slate-700">Complete address<textarea required minLength={8} maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="House or flat, street, area, city and nearby landmark" autoComplete="street-address" rows={3} className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 px-4 py-3 font-normal outline-none focus:border-emerald-700" />{addressLookup === "loading" && <span className="mt-1 block text-xs text-slate-500">Finding an address from your pin…</span>}{addressLookup === "found" && <span className="mt-1 block text-xs text-emerald-700">Address found via OpenStreetMap. Please check it before placing the order.</span>}{addressLookupError && <span role="status" className="mt-1 block text-xs text-amber-800">{addressLookupError}</span>}</label>
      </section>
      <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-black/5"><div className="flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-wider text-emerald-700">Your order</p><h2 className="mt-1 text-lg font-black text-[#132A1E]">Order summary</h2></div><button type="button" onClick={() => setCheckoutOpen(false)} className="text-sm font-bold text-emerald-800">Edit items</button></div><ul className="mt-4 divide-y divide-slate-100">{cartLines.map(({ item, quantity }) => <li key={item.id} className="flex items-center justify-between gap-3 py-3"><div><p className="font-bold text-slate-800">{quantity} × {capitalizeInitials(item.name)}</p><p className="text-xs text-slate-500">{money(item.priceCents)} each</p></div><p className="font-bold text-slate-900">{money(quantity * item.priceCents)}</p></li>)}</ul><div className="space-y-2 border-t border-slate-100 pt-4 text-sm"><p className="flex justify-between text-slate-500"><span>Subtotal</span><span>{money(totalCents)}</span></p>{menu?.restaurant.discountActive && <p className="flex justify-between text-emerald-700"><span>{menu.restaurant.discountName || "Discount"}</span><span>−{money(totalCents - payableCents)}</span></p>}<p className="flex justify-between pt-1 text-base font-black text-[#132A1E]"><span>Total · cash on delivery</span><span>{money(payableCents)}</span></p></div></section>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
      <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900"><strong>Pay when your order arrives.</strong> This order is cash on delivery.</div>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 p-3 shadow-[0_-8px_30px_rgba(15,23,42,.1)] backdrop-blur"><div className="mx-auto flex max-w-3xl items-center justify-between gap-3"><div><p className="text-xs text-slate-500">Total · cash on delivery</p><p className="text-lg font-black text-[#132A1E]">{money(payableCents)}</p></div><button type="submit" disabled={placing || !menu?.restaurant.openNow} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#132A1E] px-5 py-3.5 text-sm font-black text-white disabled:opacity-50">{placing && <LoaderCircle className="animate-spin" size={17} />}{placing ? "Placing order…" : "Place delivery order"}</button></div></div>
    </form>
  </main>;

  return <main className="min-h-screen bg-[#fbf8f1] pb-24">
    <header className="relative isolate overflow-hidden bg-[#10281d] px-4 py-5 text-white shadow-lg sm:py-7">
      <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-24 -z-10 h-64 w-64 rounded-full bg-emerald-400/15 blur-3xl" />
      <div className="mx-auto max-w-5xl">
        <div className="flex items-start gap-3 sm:items-center">
          {menu?.restaurant.logoUrl ? <img src={menu.restaurant.logoUrl} alt={`${menu.restaurant.name} logo`} className="h-12 w-12 shrink-0 rounded-2xl border border-white/15 object-cover shadow-md sm:h-14 sm:w-14" /> : <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-amber-300 text-xl font-black text-[#132A1E] sm:h-14 sm:w-14">{(menu?.restaurant.name ?? "R").slice(0, 1).toUpperCase()}</span>}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2"><h1 className="break-words text-xl font-black leading-tight tracking-tight sm:text-2xl">{menu?.restaurant.name ?? "Home delivery"}</h1><span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${menu?.restaurant.openNow ? "bg-emerald-300/15 text-emerald-100" : "bg-rose-300/15 text-rose-100"}`}><span className="mr-1" aria-hidden="true">●</span>{menu?.restaurant.openNow ? "Open now" : "Closed"}</span></div>
            <p className="mt-1 text-sm font-medium text-amber-200 sm:text-base">Welcome — choose something delicious.</p>
            <p className="mt-1 text-xs text-white/65">Home delivery <span className="px-1.5 text-amber-300">·</span> Pay by cash on delivery</p>
          </div>
        </div>
        <div className="mt-4 grid gap-2 sm:mt-5 sm:grid-cols-[1fr_auto] sm:items-center">
          <p className="text-xs text-white/65 sm:text-sm">Freshly prepared by {menu?.restaurant.name ?? "your restaurant"}</p>
          <Link href={`/r/${encodeURIComponent(slug)}/tables`} className="group inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl bg-amber-300 px-5 py-3 text-sm font-black text-[#132A1E] shadow-md shadow-black/15 transition duration-200 hover:-translate-y-0.5 hover:bg-amber-200 hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200 active:translate-y-0 sm:min-w-48"><CalendarDays size={18} /><span>Book a table</span><ArrowRight size={16} className="transition-transform group-hover:translate-x-1" /></Link>
        </div>
      </div>
    </header>
    <div className="mx-auto max-w-5xl px-4 py-6">
      {menuError && <div className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{menuError}</div>}
      {!menu && !menuError && <div className="flex items-center justify-center py-20 text-slate-500"><LoaderCircle className="mr-2 animate-spin" />Loading menu…</div>}
      {menu && <>
        <section className="rounded-3xl bg-gradient-to-br from-[#132A1E] to-[#28543b] p-5 text-white shadow-md sm:p-7"><div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-amber-200">Made fresh for you</p><h2 className="mt-2 text-2xl font-black sm:text-3xl">Discover the menu</h2><p className="mt-1 text-sm text-white/70">{allItems.length} dishes across {menu.categories.length} categories · Cash on delivery</p></div><div className="rounded-2xl border border-white/10 bg-white/10 px-4 py-3 text-sm"><span className="block text-xs text-white/60">Order from</span><strong>{menu.restaurant.name}</strong></div></div></section>
        <div className="sticky top-0 z-10 -mx-4 mt-4 border-b border-slate-200/70 bg-[#fbf8f1]/95 px-4 py-3 backdrop-blur">
          <label className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"><Search size={18} className="text-slate-400" /><input value={menuSearch} onChange={(e) => setMenuSearch(e.target.value)} placeholder="Search dishes or categories" className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400" /><span className="text-xs text-slate-400">{visibleItems.length}</span></label>
          <nav className="mt-3 flex gap-2 overflow-x-auto pb-1"><button onClick={() => setSelectedCategory("")} className={`shrink-0 rounded-full px-4 py-2 text-sm font-bold ${selectedCategory === "" ? "bg-[#132A1E] text-white" : "bg-white text-slate-600 shadow-sm"}`}>All items</button>{menu.categories.map((category) => <button key={category.id} onClick={() => setSelectedCategory(category.id)} className={`shrink-0 rounded-full px-4 py-2 text-sm font-bold ${selectedCategory === category.id ? "bg-[#132A1E] text-white" : "bg-white text-slate-600 shadow-sm"}`}>{category.name}</button>)}</nav>
          <div className="mt-2 flex flex-wrap items-center gap-2"><button onClick={() => setVegOnly((value) => !value)} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold ${vegOnly ? "border-emerald-700 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-white text-slate-600"}`}><Leaf size={14} />Veg only</button><button onClick={() => setHighlightsOnly((value) => !value)} className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold ${highlightsOnly ? "border-amber-400 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-600"}`}><Sparkles size={14} />Highlights</button><label className="ml-auto inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600"><ArrowDownWideNarrow size={14} /><select aria-label="Sort menu" value={priceSort} onChange={(e) => setPriceSort(e.target.value as "recommended" | "low" | "high")} className="bg-transparent outline-none"><option value="recommended">Recommended</option><option value="low">Price: low to high</option><option value="high">Price: high to low</option></select></label></div>
        </div>
        <div className="mb-4 mt-5 flex items-center justify-between"><h2 className="text-xl font-black text-[#132A1E]">{visibleCategory?.name ?? "All dishes"}</h2><p className="text-xs font-semibold text-slate-500">{visibleItems.length} found</p></div>
        {visibleItems.length === 0 ? <div className="rounded-2xl bg-white p-10 text-center shadow-sm"><Search className="mx-auto text-slate-300" size={28} /><p className="mt-3 font-bold text-slate-700">No dishes match those filters</p><button onClick={() => { setMenuSearch(""); setVegOnly(false); setHighlightsOnly(false); setSelectedCategory(""); }} className="mt-2 text-sm font-bold text-emerald-800">Clear filters</button></div> : <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">{visibleItems.map((item) => {
          const added = item.sizes?.length ? cartLines.reduce((sum, line) => sum + (line.item.id.startsWith(item.id+"~") ? line.quantity : 0), 0) : cart[item.id] ?? 0;
          const badge = item.isCombo ? "Combo" : item.isBestseller ? "Bestseller" : item.isTodaySpecial ? "Today’s special" : item.isChefsPick ? "Chef’s pick" : item.isPopular ? "Popular" : null;
          return <article key={item.id} className="group flex flex-col overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5 transition hover:-translate-y-0.5 hover:shadow-md">
            <div className="relative aspect-[16/10] overflow-hidden bg-gradient-to-br from-emerald-50 to-amber-50">{item.isCombo && item.comboImageUrl ? <ComboPhotos item={item}/> : item.imageUrl ? <img src={item.imageUrl} alt={item.name} loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-105" /> : <div className="flex h-full items-center justify-center text-4xl">🍽️</div>}{badge && <span className="absolute left-3 top-3 rounded-full bg-[#132A1E]/90 px-3 py-1 text-xs font-bold text-amber-200">{badge}</span>}<span className={`absolute bottom-3 left-3 rounded-lg border-2 bg-white p-1 ${item.isVeg ? "border-emerald-700" : "border-rose-700"}`}><span className={`block h-2 w-2 rounded-full ${item.isVeg ? "bg-emerald-700" : "bg-rose-700"}`} /></span></div>
            <div className="flex flex-1 flex-col p-3 sm:p-4">
              <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">{item.categoryName}</p>
              <h3 className="mt-1 break-words font-bold text-slate-900">{capitalizeInitials(item.name)}</h3>
              {item.description && <p className={`mt-1 break-words text-xs leading-relaxed text-slate-500 ${item.isCombo ? "" : "line-clamp-2"}`}>{item.description}</p>}
              {!!item.sizes?.length && <p className="mt-1 text-xs font-semibold text-emerald-800">{item.sizes.map(size => `${size.amount} ${size.unit}`).join(" · ")}</p>}
              <div className="mt-auto pt-3">
                <p className="font-bold text-emerald-950">{(item.sizes?.length ?? 0) > 1 && "From "}{money(item.priceCents)}</p>
                {!item.isAvailable ? <p className="mt-2 text-xs font-semibold text-rose-600">Currently unavailable</p>
                  : item.sizes?.length ? <button onClick={() => setSizeItem(item)} className="mt-2 w-full rounded-xl bg-[#132A1E] py-2.5 text-sm font-bold text-white hover:bg-emerald-800">{added ? `${added} added · Edit` : "Choose size"}</button>
                  : added ? <div className="mt-2 flex items-center justify-between rounded-xl bg-emerald-50 text-emerald-950">
                    <button onClick={() => setQuantity(item.id, added - 1)} className="p-3" aria-label={`Remove one ${item.name}`}><Minus size={16}/></button>
                    <span className="text-sm font-bold">{added}</span>
                    <button disabled={added >= 20} onClick={() => setQuantity(item.id, added + 1)} className="p-3 disabled:opacity-40" aria-label={`Add one ${item.name}`}><Plus size={16}/></button>
                  </div> : <button onClick={() => setQuantity(item.id,1)} className="mt-2 w-full rounded-xl bg-[#132A1E] py-2.5 text-sm font-bold text-white hover:bg-emerald-800">Add +</button>}
              </div>
            </div>
          </article>;
        })}</div>}
      </>}
    </div>
    {sizeItem && <PortionDialog item={sizeItem} quantity={id => cart[id] ?? 0}
      discount={menu?.restaurant.discountActive ? menu.restaurant.discountPercent : 0}
      onChange={(line, qty) => setQuantity(line.id, qty)} close={() => setSizeItem(null)}/>}
    {cartLines.length > 0 && <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 p-3 shadow-xl backdrop-blur"><div className="mx-auto flex max-w-5xl items-center justify-between gap-3"><div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800"><ShoppingBag size={18} /></span><div><p className="text-sm font-black text-slate-800">{cartCount} item{cartCount === 1 ? "" : "s"}</p><p className="text-xs font-semibold text-slate-500">{money(payableCents)} · Cash on delivery</p></div></div><button onClick={() => { setCheckoutOpen(true); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="rounded-xl bg-[#132A1E] px-5 py-3 text-sm font-black text-white shadow-sm">Review order <span className="ml-2">→</span></button></div></div>}
  </main>;
}
