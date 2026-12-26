"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import {
  ArrowDown, ArrowRight, BarChart3, Check, ChefHat, CircleDollarSign,
  CheckCircle2, ClipboardList, Clock3, CreditCard, Gamepad2, Headset, Mail, Menu, QrCode,
  ShieldCheck, ShoppingCart, Smartphone, Sparkles, Store, UtensilsCrossed, Volume2, VolumeX, X,
} from "lucide-react";

gsap.registerPlugin(ScrollTrigger);

const features = [
  {
    icon: QrCode,
    number: "01",
    title: "A menu guests can use",
    description: "Guests scan a table or delivery QR, explore the live menu, add notes, and place an order from their phone.",
    tag: "Guest experience",
  },
  {
    icon: ChefHat,
    number: "02",
    title: "Orders reach the kitchen",
    description: "Dine in, takeaway, and delivery orders arrive on the kitchen display with clear status and handoff steps.",
    tag: "Kitchen display",
  },
  {
    icon: CircleDollarSign,
    number: "03",
    title: "Your team stays in control",
    description: "Manage tables, reservations, bills, payments, deliveries, staff, and restaurant performance from one workspace.",
    tag: "Operations",
  },
];

const guestJourney = [
  { icon: QrCode, title: "Scan the table or delivery QR", description: "Guests open the restaurant menu directly on their phone. No app install or account setup gets in the way.", accent: "from-emerald-100 to-lime-50", micro: "Camera ready · Menu opens" },
  { icon: Store, title: "Explore the menu", description: "Browse dishes by category, check descriptions and prices, and find the right meal for the moment.", accent: "from-amber-100 to-orange-50", micro: "Categories · Dish details" },
  { icon: ShoppingCart, title: "Build an order", description: "Choose items, adjust quantities, add preferences, and review the order before sending it.", accent: "from-sky-100 to-cyan-50", micro: "Your cart · Special notes" },
  { icon: CreditCard, title: "Choose how to pay", description: "Continue with the available option, such as cash on delivery or settling the table bill at the restaurant.", accent: "from-violet-100 to-fuchsia-50", micro: "Checkout · Payment choice" },
  { icon: ChefHat, title: "The kitchen gets the order", description: "The order appears in the kitchen queue with its items and service type, ready for the team to prepare.", accent: "from-rose-100 to-orange-50", micro: "Kitchen ticket · Accepted" },
  { icon: Smartphone, title: "Follow order progress", description: "Guests can see the order move through the kitchen stages and know when it is ready.", accent: "from-teal-100 to-emerald-50", micro: "Live status · Ready" },
  { icon: Gamepad2, title: "Play while you wait", description: "At participating tables, guests can open the table games while the kitchen prepares their meal.", accent: "from-indigo-100 to-blue-50", micro: "Table games · Your group" },
  { icon: CheckCircle2, title: "Enjoy and settle up", description: "The team serves the meal or completes delivery, and the guest can review the bill and payment details.", accent: "from-yellow-100 to-amber-50", micro: "Served · Bill ready" },
];

export default function MarketingLanding() {
  const pageRef = useRef<HTMLDivElement>(null);
  const roadmapRef = useRef<HTMLElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [contactForm, setContactForm] = useState({ name: "", email: "", phone: "", restaurant: "", message: "", website: "" });
  const [contactSubmitting, setContactSubmitting] = useState(false);
  const [contactFeedback, setContactFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    video.muted = false;
    void video.play().then(() => {
      setSoundEnabled(true);
    }).catch(() => {
      // Audible autoplay is blocked by most browsers until the visitor interacts.
      video.muted = true;
      setSoundEnabled(false);
      void video.play().catch(() => undefined);
    });
  }, []);

  async function toggleVideoSound() {
    const video = videoRef.current;
    if (!video) return;
    const nextEnabled = !soundEnabled;
    video.muted = !nextEnabled;
    if (nextEnabled) {
      try { await video.play(); } catch { video.muted = true; return; }
    }
    setSoundEnabled(nextEnabled);
  }

  async function submitContact(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setContactSubmitting(true);
    setContactFeedback(null);
    try {
      const response = await fetch("/api/public/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(contactForm),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "We could not send your message. Please call us instead.");
      setContactFeedback({ type: "success", message: result.message || "Thanks. Your message was sent to the InfoRyse team." });
      setContactForm({ name: "", email: "", phone: "", restaurant: "", message: "", website: "" });
    } catch (error) {
      setContactFeedback({ type: "error", message: error instanceof Error ? error.message : "We could not send your message. Please call us instead." });
    } finally {
      setContactSubmitting(false);
    }
  }

  useLayoutEffect(() => {
    const root = pageRef.current;
    if (!root) return;

    const context = gsap.context(() => {
      const motion = gsap.matchMedia();
      motion.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from(".hero-enter", {
          opacity: 0,
          y: 24,
          duration: 0.8,
          stagger: 0.1,
          ease: "power3.out",
          clearProps: "all",
        });

        gsap.utils.toArray<HTMLElement>(".scroll-reveal").forEach((element) => {
          const reveal = gsap.timeline({ scrollTrigger: { trigger: element, start: "top 88%", once: true } });
          reveal.fromTo(element, { opacity: 0, y: 28 }, { opacity: 1, y: 0, duration: 0.65, ease: "power2.out" });
          const art = element.querySelector<HTMLElement>(".roadmap-art");
          if (art) reveal.fromTo(art, { scale: 0.78, rotate: -7 }, { scale: 1, rotate: 0, duration: 0.58, ease: "back.out(1.65)" }, "<0.12");
        });

        if (roadmapRef.current && progressRef.current) {
          gsap.fromTo(progressRef.current, { scaleY: 0 }, {
            scaleY: 1,
            ease: "none",
            scrollTrigger: {
              trigger: roadmapRef.current,
              start: "top 62%",
              end: "bottom 72%",
              scrub: 0.6,
            },
          });
        }

        gsap.to(".hero-orb", {
          y: -16,
          duration: 3.2,
          ease: "sine.inOut",
          repeat: -1,
          yoyo: true,
          stagger: 0.8,
        });
      });

      return () => motion.revert();
    }, root);

    return () => context.revert();
  }, []);

  const closeMenu = () => setMenuOpen(false);

  return (
    <main ref={pageRef} className="min-h-screen overflow-hidden bg-[#fbfaf7] text-[#14251d] selection:bg-[#f2bd4f]/40">
      <header className="sticky top-0 z-40 border-b border-[#14251d]/[0.08] bg-[#fbfaf7]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-[72px] max-w-7xl items-center justify-between px-5 sm:px-8 lg:px-12">
          <Link href="#home" onClick={closeMenu} aria-label="InfoRyse home" className="group flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-[14px] bg-[#123326] text-[#f5c44f] shadow-sm transition-transform duration-300 group-hover:rotate-[-7deg]">
              <UtensilsCrossed className="h-5 w-5" />
            </span>
            <span className="font-display text-lg font-extrabold tracking-[-0.05em]">InfoRyse<span className="text-[#ba7a10]">.</span></span>
          </Link>

          <nav aria-label="Main navigation" className="hidden items-center gap-8 md:flex">
            <Link className="text-sm font-semibold text-slate-600 transition-colors hover:text-[#123326]" href="#about">About</Link>
            <Link className="text-sm font-semibold text-slate-600 transition-colors hover:text-[#123326]" href="#how-it-works">How it works</Link>
            <Link className="text-sm font-semibold text-slate-600 transition-colors hover:text-[#123326]" href="#contact">Contact</Link>
          </nav>

          <div className="hidden items-center gap-2 md:flex">
            <Link href="/admin/login" className="rounded-full px-4 py-2.5 text-sm font-bold text-[#123326] transition-colors hover:bg-[#123326]/[0.06]">Sign in</Link>
            <Link href="#contact" className="group inline-flex items-center gap-2 rounded-full bg-[#123326] px-5 py-2.5 text-sm font-bold text-white shadow-[0_8px_24px_rgba(18,51,38,.18)] transition-all hover:-translate-y-0.5 hover:bg-[#194632]">
              Talk to our team <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>

          <button type="button" aria-label={menuOpen ? "Close navigation" : "Open navigation"} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)} className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white md:hidden">
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
        {menuOpen && (
          <nav aria-label="Mobile navigation" className="border-t border-slate-200 bg-[#fbfaf7] px-5 py-4 md:hidden">
            <div className="mx-auto flex max-w-7xl flex-col gap-1">
              <Link onClick={closeMenu} className="rounded-xl px-3 py-3 text-sm font-semibold hover:bg-white" href="#about">About</Link>
              <Link onClick={closeMenu} className="rounded-xl px-3 py-3 text-sm font-semibold hover:bg-white" href="#how-it-works">How it works</Link>
              <Link onClick={closeMenu} className="rounded-xl px-3 py-3 text-sm font-semibold hover:bg-white" href="#contact">Contact</Link>
              <Link onClick={closeMenu} className="mt-2 rounded-xl border border-[#123326]/15 px-4 py-3 text-center text-sm font-bold text-[#123326] hover:bg-white" href="/admin/login">Sign in</Link>
              <Link onClick={closeMenu} className="mt-2 rounded-xl bg-[#123326] px-4 py-3 text-center text-sm font-bold text-white" href="#contact">Talk to our team</Link>
            </div>
          </nav>
        )}
      </header>

      <section id="home" className="relative isolate">
        <div aria-hidden="true" className="hero-orb pointer-events-none absolute -right-28 top-8 -z-10 h-80 w-80 rounded-full bg-[#e7ba5c]/20 blur-3xl sm:right-[-8rem] sm:top-12 sm:h-[30rem] sm:w-[30rem]" />
        <div aria-hidden="true" className="hero-orb pointer-events-none absolute left-[-10rem] top-64 -z-10 h-72 w-72 rounded-full bg-[#b9d2bd]/35 blur-3xl" />

        <div className="mx-auto grid max-w-7xl items-center gap-12 px-5 pb-16 pt-14 sm:px-8 sm:pb-20 sm:pt-20 lg:grid-cols-[1.02fr_.98fr] lg:gap-16 lg:px-12 lg:pb-24 lg:pt-24">
          <div className="hero-copy">
            <div className="hero-enter inline-flex items-center gap-2 rounded-full border border-[#123326]/10 bg-white/75 px-3.5 py-2 text-[11px] font-extrabold uppercase tracking-[0.16em] text-[#34614d] shadow-sm sm:text-xs">
              <span className="h-2 w-2 rounded-full bg-[#c18b1f] shadow-[0_0_0_4px_rgba(193,139,31,.12)]" />
              Restaurant operations, made simple
            </div>
            <h1 className="hero-enter mt-6 max-w-3xl font-display text-[clamp(2.7rem,7vw,5.7rem)] font-extrabold leading-[.99] tracking-[-0.075em] text-[#14251d]">
              A better way to <span className="relative inline-block text-[#ba7a10]">serve<span aria-hidden="true" className="absolute -bottom-1 left-1 h-2 w-[90%] -rotate-2 rounded-full bg-[#efca6c]/55" /></span> every table.
            </h1>
            <p className="hero-enter mt-6 max-w-xl text-base leading-7 text-slate-600 sm:text-lg sm:leading-8">
              Bring QR ordering, kitchen flow, table bookings, billing, and delivery operations together in one calm, connected workspace.
            </p>
            <div className="hero-enter mt-8 flex flex-col gap-3 sm:flex-row">
              <Link href="#contact" className="group inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-[#123326] px-6 py-3 text-sm font-bold text-white shadow-[0_12px_28px_rgba(18,51,38,.2)] transition-all hover:-translate-y-0.5 hover:bg-[#194632]">
                Get started with InfoRyse <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </Link>
              <Link href="#product-video" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-[#123326]/15 bg-white/70 px-6 py-3 text-sm font-bold text-[#123326] transition-all hover:border-[#123326]/30 hover:bg-white">
                Watch the product overview <ArrowDown className="h-4 w-4" />
              </Link>
            </div>
            <div className="hero-enter mt-9 flex flex-wrap items-center gap-x-6 gap-y-3 text-xs font-semibold text-slate-500 sm:text-sm">
              <span className="inline-flex items-center gap-2"><Check className="h-4 w-4 text-[#36805b]" /> Table and delivery orders</span>
              <span className="inline-flex items-center gap-2"><Check className="h-4 w-4 text-[#36805b]" /> Live kitchen updates</span>
              <span className="inline-flex items-center gap-2"><Check className="h-4 w-4 text-[#36805b]" /> One restaurant workspace</span>
            </div>
          </div>

          <div id="product-video" className="hero-enter relative mx-auto w-full max-w-[740px] lg:ml-auto">
            <div aria-hidden="true" className="absolute -inset-4 -z-10 rounded-[2.5rem] bg-gradient-to-br from-[#e8d8ae]/60 via-white to-[#b8d2c0]/50 blur-xl sm:-inset-6" />
            <div className="overflow-hidden rounded-[1.8rem] border border-white/80 bg-[#153428] p-2 shadow-[0_28px_80px_rgba(29,47,38,.2)] sm:rounded-[2rem] sm:p-3">
              <div className="relative">
                <video ref={videoRef} autoPlay loop className="aspect-video w-full rounded-[1.25rem] bg-[#0e2118] object-cover sm:rounded-[1.5rem]" controls playsInline preload="auto" aria-label="InfoRyse QR restaurant ordering product video">
                <source src="/videos/qr-restaurant-ordering.mp4" type="video/mp4" />
                Your browser does not support embedded video.
                </video>
                <button type="button" onClick={() => void toggleVideoSound()} aria-label={soundEnabled ? "Mute video" : "Turn video sound on"} className="absolute right-3 top-3 inline-flex items-center gap-2 rounded-full border border-white/20 bg-[#10271d]/85 px-3 py-2 text-xs font-bold text-white shadow-lg backdrop-blur transition-colors hover:bg-[#10271d]">
                  {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                  {soundEnabled ? "Sound on" : "Enable sound"}
                </button>
              </div>
              <div className="flex items-center justify-between gap-3 px-2 pb-1 pt-3 sm:px-3 sm:pb-2 sm:pt-4">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-white sm:text-sm">From QR scan to kitchen service</p>
                  <p className="mt-0.5 text-[10px] text-white/55 sm:text-xs">A quick look at the guest ordering journey</p>
                </div>
                <span className="shrink-0 rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-1 text-[10px] font-bold tracking-wide text-white/75 sm:px-3 sm:text-xs">30 SEC</span>
              </div>
            </div>
            <div className="absolute -left-3 top-[15%] hidden items-center gap-2.5 rounded-2xl border border-white/80 bg-white px-3.5 py-3 shadow-xl sm:flex lg:-left-12">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eef5ef] text-[#276746]"><QrCode className="h-4 w-4" /></span>
              <span><span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">Guest starts</span><span className="block text-xs font-extrabold text-slate-800">Scan & order</span></span>
            </div>
            <div className="absolute -bottom-4 right-2 hidden items-center gap-2.5 rounded-2xl border border-white/80 bg-white px-3.5 py-3 shadow-xl sm:flex lg:-right-7">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fff5db] text-[#aa7410]"><ChefHat className="h-4 w-4" /></span>
              <span><span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">Kitchen sees</span><span className="block text-xs font-extrabold text-slate-800">New order</span></span>
            </div>
          </div>
        </div>
      </section>

      <section id="about" className="scroll-mt-24 border-y border-[#14251d]/[0.06] bg-white py-16 sm:py-20 lg:py-24">
        <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-12">
          <div className="scroll-reveal mx-auto max-w-2xl text-center">
            <span className="text-[11px] font-black uppercase tracking-[0.2em] text-[#a57418]">One flow, from guest to kitchen</span>
            <h2 className="mt-4 font-display text-3xl font-extrabold tracking-[-0.05em] text-[#14251d] sm:text-5xl">The moving parts, finally moving together.</h2>
            <p className="mx-auto mt-4 max-w-xl text-sm leading-7 text-slate-600 sm:text-base">Give guests a smooth way to order and give your team the tools to keep service moving.</p>
          </div>
          <div className="mt-10 grid gap-4 md:grid-cols-3 lg:mt-14 lg:gap-5">
            {features.map(({ icon: Icon, number, title, description, tag }) => (
              <article key={number} className="scroll-reveal group rounded-[1.6rem] border border-slate-200/80 bg-[#fbfaf7] p-6 transition-all duration-300 hover:-translate-y-1 hover:border-[#c6d7ca] hover:bg-white hover:shadow-[0_20px_50px_rgba(25,49,35,.09)] sm:p-7">
                <div className="flex items-start justify-between">
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#123326] text-[#f2c14f] transition-transform duration-300 group-hover:rotate-[-6deg] group-hover:scale-105"><Icon className="h-5 w-5" /></span>
                  <span className="font-mono text-xs font-bold text-slate-400">{number}</span>
                </div>
                <span className="mt-7 inline-flex rounded-full bg-[#eaf2eb] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-[#34614d]">{tag}</span>
                <h3 className="mt-3 font-display text-xl font-extrabold tracking-tight text-[#14251d]">{title}</h3>
                <p className="mt-3 text-sm leading-6 text-slate-600">{description}</p>
              </article>
            ))}
          </div>
          <div className="scroll-reveal mt-5 grid gap-3 rounded-[1.5rem] bg-[#123326] p-5 text-white sm:grid-cols-3 sm:items-center sm:p-6">
            <div className="flex items-center gap-3"><Smartphone className="h-5 w-5 text-[#f2c14f]" /><span className="text-sm font-bold">Guests order from their phones</span></div>
            <div className="flex items-center gap-3"><ClipboardList className="h-5 w-5 text-[#f2c14f]" /><span className="text-sm font-bold">Orders reach the right team</span></div>
            <div className="flex items-center gap-3"><BarChart3 className="h-5 w-5 text-[#f2c14f]" /><span className="text-sm font-bold">Owners see the whole operation</span></div>
          </div>
        </div>
      </section>

      <section id="how-it-works" ref={roadmapRef} className="scroll-mt-20 bg-[#f3f1eb] py-16 sm:py-20 lg:py-24">
        <div className="mx-auto grid max-w-7xl gap-12 px-5 sm:px-8 lg:grid-cols-[.82fr_1.18fr] lg:gap-20 lg:px-12">
          <div className="scroll-reveal lg:sticky lg:top-32 lg:h-fit">
            <span className="text-[11px] font-black uppercase tracking-[0.2em] text-[#a57418]">The guest journey</span>
            <h2 className="mt-4 max-w-lg font-display text-3xl font-extrabold leading-tight tracking-[-0.05em] text-[#14251d] sm:text-5xl">From first scan to a meal enjoyed.</h2>
            <p className="mt-5 max-w-md text-sm leading-7 text-slate-600 sm:text-base">Follow each part of a digital restaurant visit: discover the menu, choose and pay, track the kitchen, and enjoy the time at the table.</p>
            <Link href="#getting-started" className="group mt-7 inline-flex items-center gap-2 text-sm font-extrabold text-[#123326]">See how restaurants get started <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" /></Link>
            <div className="mt-10 hidden max-w-xs rounded-2xl border border-[#123326]/10 bg-white/70 p-4 lg:block">
              <div className="flex items-center gap-3"><Clock3 className="h-5 w-5 text-[#ad7b1c]" /><div><p className="text-xs font-extrabold text-[#14251d]">A guided setup</p><p className="mt-0.5 text-xs text-slate-500">Real people help you get ready.</p></div></div>
            </div>
          </div>

          <div className="relative pl-1 sm:pl-2">
            <div aria-hidden="true" className="absolute bottom-10 left-[27px] top-10 w-px bg-[#d3d9d0] sm:left-[31px]" />
            <div ref={progressRef} aria-hidden="true" className="absolute bottom-10 left-[27px] top-10 w-px origin-top bg-gradient-to-b from-[#ba7a10] to-[#286849] sm:left-[31px]" />
            <div className="space-y-3 sm:space-y-4">
              {guestJourney.map(({ icon: Icon, title, description, accent, micro }, index) => (
                <article key={title} className="scroll-reveal relative grid grid-cols-[76px_1fr] gap-3 rounded-[1.35rem] border border-white/70 bg-white/85 p-3 shadow-[0_8px_22px_rgba(29,47,38,.035)] transition-shadow duration-300 hover:shadow-[0_16px_36px_rgba(29,47,38,.1)] sm:grid-cols-[104px_1fr] sm:gap-5 sm:p-4">
                  <div className={`roadmap-art relative flex min-h-[82px] items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br ${accent} text-[#183b2b] sm:min-h-[104px]`}>
                    <div aria-hidden="true" className="absolute -right-3 -top-4 h-14 w-14 rounded-full border border-white/60" />
                    <div aria-hidden="true" className="absolute -bottom-6 -left-5 h-16 w-16 rounded-full bg-white/30" />
                    <span className="relative z-10 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/70 bg-white/75 shadow-sm sm:h-14 sm:w-14"><Icon className="h-5 w-5 sm:h-6 sm:w-6" /></span>
                    <span className="absolute bottom-1.5 right-1.5 rounded-md bg-white/75 px-1.5 py-0.5 text-[8px] font-black text-[#315440] sm:bottom-2 sm:right-2 sm:text-[9px]">STEP {index + 1}</span>
                  </div>
                  <div className="self-center py-1 pr-1">
                    <div className="flex flex-wrap items-center gap-2"><h3 className="font-display text-sm font-extrabold tracking-tight text-[#14251d] sm:text-base">{title}</h3><span className="rounded-full bg-[#edf3ee] px-2 py-0.5 text-[9px] font-bold text-[#487058]">{micro}</span></div>
                    <p className="mt-1.5 text-xs leading-5 text-slate-600 sm:text-sm sm:leading-6">{description}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section id="getting-started" className="scroll-mt-20 bg-white py-16 sm:py-20 lg:py-24">
        <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-12">
          <div className="scroll-reveal mx-auto max-w-2xl text-center">
            <span className="text-[11px] font-black uppercase tracking-[0.2em] text-[#a57418]">For restaurant teams</span>
            <h2 className="mt-4 font-display text-3xl font-extrabold leading-tight tracking-[-0.05em] text-[#14251d] sm:text-5xl">Getting started is a team effort.</h2>
            <p className="mt-4 text-sm leading-7 text-slate-600 sm:text-base">Contact us, receive your restaurant workspace, then set up the menu and QR codes with your team.</p>
          </div>
          <div className="mt-9 grid gap-4 md:grid-cols-3 lg:mt-12">
            {[
              { icon: Headset, step: "01 · CONTACT", title: "Tell us about your restaurant", description: "Call or send the form below. We’ll learn about your tables, menu, and delivery setup.", color: "bg-[#fff2d5] text-[#9b6913]" },
              { icon: Store, step: "02 · ACCOUNT", title: "Receive your sign-in details", description: "Our team registers your restaurant and sends its secure account setup instructions.", color: "bg-[#eaf3ec] text-[#286849]" },
              { icon: QrCode, step: "03 · GO LIVE", title: "Add your menu and share QR", description: "Set up dishes, prices, and tables. Then place your QR codes and welcome guests.", color: "bg-[#eaf0fb] text-[#456b9b]" },
            ].map(({ icon: Icon, step, title, description, color }) => (
              <article key={step} className="scroll-reveal group rounded-[1.5rem] border border-slate-200 bg-[#fbfaf7] p-5 transition-all duration-300 hover:-translate-y-1 hover:border-[#c9d9cd] hover:bg-white hover:shadow-[0_20px_48px_rgba(25,49,35,.1)] sm:p-6">
                <div className="flex items-center justify-between"><span className={`flex h-12 w-12 items-center justify-center rounded-2xl transition-transform duration-300 group-hover:rotate-[-7deg] group-hover:scale-110 ${color}`}><Icon className="h-5 w-5" /></span><span className="text-[10px] font-black tracking-[0.12em] text-slate-400">{step}</span></div>
                <h3 className="mt-6 font-display text-lg font-extrabold tracking-tight text-[#14251d]">{title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">{description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="contact" className="scroll-mt-20 bg-[#123326] py-16 text-white sm:py-20 lg:py-24">
        <div className="mx-auto max-w-7xl px-5 sm:px-8 lg:px-12">
          <div className="scroll-reveal relative overflow-hidden rounded-[2rem] border border-white/10 bg-gradient-to-br from-[#173c2c] via-[#123326] to-[#0d261b] p-6 sm:p-10 lg:p-14">
            <div aria-hidden="true" className="absolute -right-20 -top-24 h-72 w-72 rounded-full bg-[#f0bd48]/10 blur-3xl" />
            <div className="relative grid gap-10 lg:grid-cols-[1fr_.82fr] lg:items-end">
              <div className="min-w-0">
                <span className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[10px] font-extrabold uppercase leading-4 tracking-[0.12em] text-[#f2c14f] sm:tracking-[0.17em]"><ShieldCheck className="h-3.5 w-3.5 shrink-0" /> Let’s get your restaurant ready</span>
                <h2 className="mt-5 w-full max-w-2xl break-words font-display text-[clamp(1.65rem,8vw,3rem)] font-extrabold leading-[1.08] tracking-[-0.045em] text-pretty sm:text-5xl">Let’s make your next service run smoother.</h2>
                <p className="mt-4 max-w-xl break-words text-sm leading-7 text-white/65 sm:text-base">Talk to our team about your restaurant. We’ll help you through account setup, menu onboarding, and launch.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                <a href="tel:+918073003070" className="group flex min-w-0 items-center gap-3 rounded-2xl border border-white/12 bg-white/[0.07] p-4 transition-all hover:-translate-y-0.5 hover:bg-white/[0.11]">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#f2c14f] text-[#123326]"><Headset className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1"><span className="block text-[10px] font-bold uppercase tracking-wider text-white/50">Call our team</span><span className="mt-1 block break-words text-sm font-extrabold text-white">+91 80730 03070</span></span><ArrowRight className="h-4 w-4 shrink-0 text-white/50 transition-transform group-hover:translate-x-1" />
                </a>
                <a href="#contact-form" className="group flex min-w-0 items-center gap-3 rounded-2xl border border-white/12 bg-white/[0.07] p-4 transition-all hover:-translate-y-0.5 hover:bg-white/[0.11]">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 text-[#f2c14f]"><Mail className="h-5 w-5" /></span>
                  <span className="min-w-0 flex-1"><span className="block text-[10px] font-bold uppercase tracking-wider text-white/50">Write to our team</span><span className="mt-1 block break-all text-xs font-extrabold leading-5 text-white sm:text-sm">superadmin@inforyse.com</span></span><ArrowRight className="h-4 w-4 shrink-0 text-white/50 transition-transform group-hover:translate-x-1" />
                </a>
              </div>
            </div>
            <div className="relative mt-8 border-t border-white/10 pt-7 sm:mt-10 sm:pt-9">
              <p className="mb-4 text-xs font-bold uppercase tracking-[0.15em] text-white/55">Send us your details and we’ll follow up</p>
              <form id="contact-form" onSubmit={submitContact} className="rounded-[1.5rem] bg-[#fffdf8] p-4 text-[#14251d] shadow-xl sm:p-6">
                {contactFeedback && <p role={contactFeedback.type === "error" ? "alert" : "status"} aria-live="polite" className={`mb-4 rounded-xl border px-4 py-3 text-sm font-semibold ${contactFeedback.type === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800"}`}>{contactFeedback.message}</p>}
                <input tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[10000px] h-px w-px opacity-0" value={contactForm.website} onChange={(event) => setContactForm((current) => ({ ...current, website: event.target.value }))} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-bold text-slate-700">Your name *<input required minLength={2} maxLength={100} autoComplete="name" className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-medium text-slate-900 outline-none transition focus:border-[#4b7a5d] focus:ring-4 focus:ring-[#4b7a5d]/10" value={contactForm.name} onChange={(event) => setContactForm((current) => ({ ...current, name: event.target.value }))} placeholder="Name" /></label>
                  <label className="text-xs font-bold text-slate-700">Work email *<input required type="email" maxLength={254} autoComplete="email" className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-medium text-slate-900 outline-none transition focus:border-[#4b7a5d] focus:ring-4 focus:ring-[#4b7a5d]/10" value={contactForm.email} onChange={(event) => setContactForm((current) => ({ ...current, email: event.target.value }))} placeholder="you@restaurant.com" /></label>
                  <label className="text-xs font-bold text-slate-700">Phone number<input type="tel" maxLength={30} autoComplete="tel" className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-medium text-slate-900 outline-none transition focus:border-[#4b7a5d] focus:ring-4 focus:ring-[#4b7a5d]/10" value={contactForm.phone} onChange={(event) => setContactForm((current) => ({ ...current, phone: event.target.value }))} placeholder="Your best contact number" /></label>
                  <label className="text-xs font-bold text-slate-700">Restaurant name<input maxLength={120} className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-medium text-slate-900 outline-none transition focus:border-[#4b7a5d] focus:ring-4 focus:ring-[#4b7a5d]/10" value={contactForm.restaurant} onChange={(event) => setContactForm((current) => ({ ...current, restaurant: event.target.value }))} placeholder="Your restaurant" /></label>
                  <label className="text-xs font-bold text-slate-700 sm:col-span-2">How can we help? *<textarea required minLength={10} maxLength={3000} rows={4} className="mt-1.5 w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-medium text-slate-900 outline-none transition focus:border-[#4b7a5d] focus:ring-4 focus:ring-[#4b7a5d]/10" value={contactForm.message} onChange={(event) => setContactForm((current) => ({ ...current, message: event.target.value }))} placeholder="Tell us a little about your restaurant and what you need." /></label>
                </div>
                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[11px] leading-5 text-slate-500">Your message will be emailed to the InfoRyse team.</p>
                  <button type="submit" disabled={contactSubmitting} className="group inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#123326] px-5 py-3 text-sm font-extrabold text-white transition-all hover:-translate-y-0.5 hover:bg-[#194632] disabled:cursor-wait disabled:opacity-60">{contactSubmitting ? "Sending message…" : "Send message"}<ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" /></button>
                </div>
              </form>
              <p className="mt-4 text-xs leading-5 text-white/50">We’ll register your restaurant, email the account setup instructions, then help your team add menus, tables, and QR codes before launch.</p>
            </div>
          </div>
        </div>
      </section>

      <footer className="bg-[#0c2419] text-white/65">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 px-5 py-7 sm:px-8 md:flex-row md:items-center md:justify-between lg:px-12">
          <Link href="#home" className="flex items-center gap-2 text-sm font-black tracking-tight text-white"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-[#f2c14f]"><UtensilsCrossed className="h-4 w-4" /></span>InfoRyse</Link>
          <p className="text-xs">Restaurant ordering and operations, connected.</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-semibold">
            <a className="transition-colors hover:text-white" href="tel:+918073003070">+91 80730 03070</a>
            <a className="transition-colors hover:text-white" href="#contact-form">Send a message</a>
          </div>
        </div>
      </footer>
    </main>
  );
}
