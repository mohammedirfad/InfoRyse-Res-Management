"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { LayoutGrid, List, Plus, Search, X, Pencil, Trash2, Star, Flame, ChefHat, Sparkles } from "lucide-react";
import { formatRupees } from "@/lib/utils";
import MenuSizeEditor, { type SizeDraft } from "@/components/MenuSizeEditor";
import { ComboPhotos } from "@/components/ComboPhotos";
import { sizeLabel, type MenuOptions } from "@/lib/menuOptions";
import { sizesSchema } from "@/lib/menuPricing";
import ImageUpload from "@/components/ImageUpload";
import { fetchJsonCached, invalidateCache, peekCache } from "@/lib/cachedFetch";

type Category = { id: string; name: string };
type MenuItem = MenuOptions & {
  id: string; name: string; description?: string; priceCents: number;
  isAvailable: boolean; isVeg: boolean; category: Category; imageUrl?: string;
  isBestseller?: boolean; isPopular?: boolean; isChefsPick?: boolean; isTodaySpecial?: boolean;
};

type EditForm = {
  sizes: SizeDraft[]; isCombo: boolean; comboImageUrl: string;
  name: string; price: string; categoryId: string; isVeg: boolean; description: string;
  isAvailable: boolean; isBestseller: boolean; isPopular: boolean; isChefsPick: boolean;
  isTodaySpecial: boolean; imageUrl: string;
};

const BLANK_FORM: EditForm = {
  sizes: [], isCombo: false, comboImageUrl: "",
  name: "", price: "", categoryId: "", isVeg: true, description: "",
  isAvailable: true, isBestseller: false, isPopular: false, isChefsPick: false,
  isTodaySpecial: false, imageUrl: "",
};
const MENU_PAGE_SIZE = 30;

const FOOD_EMOJIS_BY_CAT: Record<string, string> = {
  breakfast: "🥞", starters: "🥗", "main course": "🍛", beverages: "🥤",
  desserts: "🍰", snacks: "🍿", lunch: "🍱", dinner: "🍽️",
};

function catEmoji(name: string) {
  const n = name.toLowerCase();
  for (const [k, v] of Object.entries(FOOD_EMOJIS_BY_CAT)) if (n.includes(k)) return v;
  return "🍽️";
}

export default function MenuManagementPage() {
  const [items, setItems]               = useState<MenuItem[]>([]);
  const [categories, setCategories]     = useState<Category[]>([]);
  const [loading, setLoading]           = useState(true);
  const [loadError, setLoadError]       = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<string>("all");
  const [search, setSearch]             = useState("");
  const [viewMode, setViewMode]         = useState<"grid" | "list">("grid");
  const [editItem, setEditItem]         = useState<MenuItem | null>(null);
  const [showAdd, setShowAdd]           = useState(false);
  const [form, setForm]                 = useState<EditForm>({
    ...BLANK_FORM,
    imageUrl: "",
  });
  const [newCatName, setNewCatName]     = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [categoryDraft, setCategoryDraft] = useState("");
  const [savingCategory, setSavingCategory] = useState(false);
  const [saving, setSaving]             = useState(false);
  const [saveError, setSaveError]       = useState<string | null>(null);
  const [loadingMore, setLoadingMore]   = useState(false);
  const [hasMore, setHasMore]           = useState(false);
  const [totalCount, setTotalCount]     = useState(0);
  const pageRef = useRef(1);
  const queryVersionRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  function pageUrl(page: number) {
    const params = new URLSearchParams({ page: String(page), limit: String(MENU_PAGE_SIZE) });
    if (search.trim()) params.set("search", search.trim());
    if (activeFilter !== "all") params.set("categoryId", activeFilter);
    return `/api/admin/menu-items?${params.toString()}`;
  }

  async function load() {
    const requestVersion = ++queryVersionRef.current;
    try {
      const [itemsPayload, categoriesPayload] = await Promise.all([
        fetchJsonCached<{ items?: MenuItem[]; pagination?: { hasMore: boolean; total: number }; error?: string }>(`admin:${pageUrl(1)}`, pageUrl(1)).catch((error): { items?: MenuItem[]; pagination?: { hasMore: boolean; total: number }; error?: string } => ({ error: error instanceof Error ? error.message : "Menu items could not be loaded." })),
        fetchJsonCached<{ categories?: Category[]; error?: string }>("admin:/api/admin/categories", "/api/admin/categories").catch((error): { categories?: Category[]; error?: string } => ({ error: error instanceof Error ? error.message : "Categories could not be loaded." })),
      ]);
      if (requestVersion !== queryVersionRef.current) return;
      const errors: string[] = [];
      if (itemsPayload.items) {
        const itemsData = itemsPayload.items ?? [];
        setItems(itemsData);
        setHasMore(itemsPayload.pagination?.hasMore ?? false);
        setTotalCount(itemsPayload.pagination?.total ?? itemsData.length);
        pageRef.current = 1;
      } else {
        errors.push(itemsPayload.error || "Menu items could not be loaded.");
      }
      if (categoriesPayload.categories) {
        const catsData = categoriesPayload.categories ?? [];
        setCategories(catsData);
        const firstCategoryId = catsData[0]?.id;
        if (firstCategoryId) setForm((f) => (f.categoryId ? f : { ...f, categoryId: firstCategoryId }));
      } else {
        errors.push(categoriesPayload.error || "Categories could not be loaded.");
      }
      setLoadError(errors.length ? errors.join(" ") : null);
    } catch (e) {
      console.error(e);
      setLoadError(e instanceof Error ? e.message : "Menu data could not be loaded. Please try again.");
    } finally {
      if (requestVersion === queryVersionRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    const cachedCats = peekCache<{ categories?: Category[] }>("admin:/api/admin/categories");
    if (cachedCats?.categories) {
      setCategories(cachedCats.categories);
      const firstCategoryId = cachedCats.categories[0]?.id;
      if (firstCategoryId) setForm((f) => (f.categoryId ? f : { ...f, categoryId: firstCategoryId }));
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    const cached = peekCache<{ items: MenuItem[]; pagination?: { total: number; hasMore: boolean } }>(`admin:${pageUrl(1)}`);
    setItems(cached?.items ?? []);
    setHasMore(cached?.pagination?.hasMore ?? false);
    setTotalCount(cached?.pagination?.total ?? 0);
    const timer = setTimeout(() => { void load(); }, search.trim() ? 250 : 0);
    return () => { queryVersionRef.current++; clearTimeout(timer); };
    // Query inputs intentionally define the server-side menu result set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeFilter, search]);

  async function loadMore() {
    if (!hasMore || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const requestVersion = queryVersionRef.current;
    const nextPage = pageRef.current + 1;
    const url = pageUrl(nextPage);
    try {
      const result = await fetchJsonCached<{ items?: MenuItem[]; pagination?: { hasMore: boolean; total: number } }>(`admin:${url}`, url);
      if (requestVersion !== queryVersionRef.current) return;
      const nextItems = result.items ?? [];
      setItems((current) => [...current, ...nextItems.filter((item) => !current.some((existing) => existing.id === item.id))]);
      pageRef.current = nextPage;
      setHasMore(result.pagination?.hasMore ?? false);
      setTotalCount(result.pagination?.total ?? totalCount);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "More menu items could not be loaded.");
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    const root = scrollRef.current;
    const target = root?.querySelector("[data-menu-load-more]");
    if (!root || !target || !hasMore || loading) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void loadMore(); }, { root, rootMargin: "300px" });
    observer.observe(target);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasMore, loading, loadingMore, items.length]);

  function openEdit(item: MenuItem) {
    setEditItem(item);
    setSaveError(null);
    setForm({
      sizes: (item.sizes ?? []).map(size => ({
        amount: String(size.amount), unit: size.unit, label: size.label ?? "", price: String(size.priceCents / 100),
      })),
      isCombo: !!item.isCombo, comboImageUrl: item.comboImageUrl ?? "",
      name: item.name, price: (item.priceCents / 100).toString(),
      categoryId: item.category.id, isVeg: item.isVeg, description: item.description ?? "",
      isAvailable: item.isAvailable, isBestseller: item.isBestseller ?? false,
      isPopular: item.isPopular ?? false, isChefsPick: item.isChefsPick ?? false,
      isTodaySpecial: item.isTodaySpecial ?? false,
      imageUrl: item.imageUrl ?? "",
    });
    setShowAdd(false);
  }

  function openAdd() {
    setEditItem(null);
    setSaveError(null);
    setForm({ ...BLANK_FORM, categoryId: categories[0]?.id ?? "" });
    setShowAdd(true);
  }

  async function save() {
    setSaveError(null);
    if (!form.name.trim()) {
      setSaveError("Item name is required.");
      return;
    }
    const validPrice = (price: string) => /^\d+(\.\d{1,2})?$/.test(price.trim());
    if (form.sizes.some(row => !validPrice(row.price))) {
      setSaveError("Enter a price for every size, with up to two decimal places.");
      return;
    }
    const parsed = sizesSchema.safeParse(form.sizes.map(row => ({
      label: row.label.trim(), amount: Number(row.amount), unit: row.unit, priceCents: Math.round(Number(row.price) * 100),
    })));
    if (!parsed.success) {
      setSaveError(parsed.error.issues[0].message);
      return;
    }
    const sizes = parsed.data;
    const parsedPrice = Number(form.price);
    if (!sizes.length && !validPrice(form.price)) {
      setSaveError("Please enter a valid price (₹).");
      return;
    }
    if (!form.categoryId) {
      setSaveError("Please select a category.");
      return;
    }

    setSaving(true);
    try {
      const body = {
        name: form.name.trim(),
        priceCents: sizes.length ? Math.min(...sizes.map(row => row.priceCents)) : Math.round(parsedPrice * 100),
        sizes, isCombo: form.isCombo, comboImageUrl: form.isCombo ? form.comboImageUrl || null : null,
        categoryId: form.categoryId,
        isVeg: form.isVeg,
        description: form.description.trim() || null,
        isAvailable: form.isAvailable,
        imageUrl: form.imageUrl.trim() || null,
        isBestseller: form.isBestseller,
        isPopular: form.isPopular,
        isChefsPick: form.isChefsPick,
        isTodaySpecial: form.isTodaySpecial,
      };

      const url = editItem ? `/api/admin/menu-items/${editItem.id}` : "/api/admin/menu-items";
      const method = editItem ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await res.json();
      if (!res.ok) {
        setSaveError(data.error || "Failed to save menu item");
        return;
      }

      // Bust cached items so the changes immediately reflect everywhere
      invalidateCache("admin:/api/admin/menu-items");

      setEditItem(null);
      setShowAdd(false);
      await load();
    } catch (err: any) {
      setSaveError(err.message || "Failed to save item. Please check network.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteItem(item: MenuItem) {
    if (!confirm(`Delete "${item.name}"?`)) return;
    await fetch(`/api/admin/menu-items/${item.id}`, { method: "DELETE" });
    invalidateCache("admin:/api/admin/menu-items");
    setEditItem(null); load();
  }

  async function toggleAvail(item: MenuItem) {
    await fetch(`/api/admin/menu-items/${item.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isAvailable: !item.isAvailable }),
    });
    invalidateCache("admin:/api/admin/menu-items");
    load();
  }

  async function addCategory(customName?: string) {
    const targetName = (customName || newCatName).trim();
    if (!targetName) return;
    try {
      const res = await fetch("/api/admin/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: targetName }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveError(data.error || "Could not add category");
        return;
      }
      setNewCatName("");
      if (data.category && !categories.some((category) => category.id === data.category.id)) {
        setCategories((prev) => [...prev, data.category]);
        setForm((f) => ({ ...f, categoryId: data.category.id }));
      }
      invalidateCache("admin:/api/admin/categories");
      await load();
    } catch {
      setSaveError("Could not add category. Please try again.");
    }
  }

  async function renameCategory(category: Category) {
    const name = categoryDraft.trim();
    if (!name) {
      setSaveError("Category name is required.");
      return;
    }
    setSavingCategory(true);
    setSaveError(null);
    try {
      const res = await fetch(`/api/admin/categories/${category.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveError(data.error || "Could not rename category.");
        return;
      }
      setCategories((current) => current.map((entry) => entry.id === category.id ? data.category : entry));
      setItems((current) => current.map((item) => item.category.id === category.id
        ? { ...item, category: data.category }
        : item));
      setEditingCategoryId(null);
      setCategoryDraft("");
      invalidateCache("admin:/api/admin/categories");
      invalidateCache("admin:/api/admin/menu-items");
      await load();
    } catch {
      setSaveError("Could not rename category. Please try again.");
    } finally {
      setSavingCategory(false);
    }
  }

  async function deleteCategory(category: Category) {
    const itemCount = items.filter((item) => item.category.id === category.id).length;
    if (itemCount > 0) {
      setSaveError(`This category still has ${itemCount} menu item${itemCount === 1 ? "" : "s"}. Rename it to keep those items together, or move items individually before deleting it.`);
      return;
    }
    if (!window.confirm(`Delete the empty category “${category.name}”?`)) return;
    try {
      const res = await fetch(`/api/admin/categories/${category.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        setSaveError(data.error || "Could not delete category");
        return;
      }
      if (activeFilter === category.id) setActiveFilter("all");
      if (form.categoryId === category.id) setForm((current) => ({ ...current, categoryId: categories.find((entry) => entry.id !== category.id)?.id ?? "" }));
      invalidateCache("admin:/api/admin/categories");
      await load();
    } catch {
      setSaveError("Could not delete category. Please try again.");
    }
  }

  const filtered = items.filter((i) => {
    const matchCat = activeFilter === "all" || i.category.id === activeFilter;
    const matchSearch = !search || i.name.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });

  const panelOpen = !!editItem || showAdd;

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] overflow-hidden lg:h-screen">
      {/* Main */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Hero banner */}
        <div className="relative overflow-hidden bg-gradient-to-r from-[#132A1E] to-[#2D5A3D] text-white px-4 py-4 sm:px-6 sm:py-5">
          <div className="absolute -top-4 -right-4 h-24 w-24 rounded-full bg-white/5" />
          <div className="relative flex items-center justify-between">
            <div>
              <h1 className="text-xl font-display">Menu Management 🌿</h1>
              <p className="text-white/60 text-sm mt-0.5">Create, update and organize your menu easily.</p>
            </div>
            <button onClick={openAdd} className="btn-primary bg-white text-[#132A1E] text-xs sm:text-sm px-3 sm:px-4 py-2 font-semibold whitespace-nowrap">
              <Plus className="h-4 w-4" /> Add New Item
            </button>
          </div>
        </div>

        <div className="p-3 sm:p-5 flex flex-col gap-3 flex-1 overflow-hidden">
          {loadError && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <p className="font-semibold">{items.length ? "Menu refresh failed" : "Menu could not be loaded"}</p>
              <p className="mt-1 break-words">{loadError}</p>
              <button type="button" onClick={() => { setLoading(true); void load(); }} className="mt-2 font-semibold underline">Retry</button>
            </div>
          )}
          {/* Category chips */}
          <div className="flex gap-2 overflow-x-auto pb-1">
            <button
              onClick={() => setActiveFilter("all")}
              className={`flex-shrink-0 flex items-center gap-2 rounded-2xl px-4 py-2 text-sm font-medium transition-all ${activeFilter === "all" ? "bg-[#132A1E] text-white" : "bg-white border border-black/8 text-gray-600"}`}
            >
              All Items
              {activeFilter === "all" && !search && <span className={`text-xs rounded-full px-1.5 ${activeFilter === "all" ? "bg-white/20" : "bg-gray-100 text-gray-400"}`}>{totalCount}</span>}
            </button>
                  {categories.map((c) => (
              <button
                key={c.id}
                onClick={() => setActiveFilter(c.id)}
                className={`flex-shrink-0 flex items-center gap-2 rounded-2xl px-4 py-2 text-sm font-medium transition-all ${activeFilter === c.id ? "bg-[#132A1E] text-white" : "bg-white border border-black/8 text-gray-600"}`}
              >
                <span>{catEmoji(c.name)}</span> {c.name}
              </button>
            ))}
          </div>

          {/* Controls */}
          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <input className="input pl-10 bg-white" placeholder="Search menu items..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="flex items-center bg-white border border-black/8 rounded-xl p-1 gap-0.5">
              <button onClick={() => setViewMode("grid")} className={`p-1.5 rounded-lg ${viewMode === "grid" ? "bg-[#132A1E] text-white" : "text-gray-400"}`}>
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button onClick={() => setViewMode("list")} className={`p-1.5 rounded-lg ${viewMode === "list" ? "bg-[#132A1E] text-white" : "text-gray-400"}`}>
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Items */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto">
            {loading && items.length === 0 ? (
              <div className="grid grid-cols-2 xl:grid-cols-3 gap-3 pb-4 animate-pulse">
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div key={n} className="card p-0 overflow-hidden border border-gray-100">
                    <div className="h-36 bg-gray-200/70" />
                    <div className="p-3 space-y-2">
                      <div className="h-4 bg-gray-200/80 rounded w-3/4" />
                      <div className="h-3 bg-gray-100 rounded w-1/2" />
                      <div className="h-4 bg-gray-200/60 rounded w-1/3 pt-2" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="py-14 text-center text-sm text-gray-500">{search ? "No dishes match your search." : "No dishes in this category yet."}</div>
            ) : viewMode === "grid" ? (
              <div className="grid grid-cols-2 xl:grid-cols-3 gap-3 pb-4">
                {filtered.map((item) => (
                  <div key={item.id} className={`card hover:shadow-md transition-all cursor-pointer ${!item.isAvailable ? "opacity-60" : ""}`} onClick={() => openEdit(item)}>
                    {/* Item image */}
                    <div className="relative h-36 bg-gradient-to-br from-gray-100 to-gray-200 rounded-t-2xl overflow-hidden flex items-center justify-center">
                      <span className="text-4xl">{catEmoji(item.category.name)}</span>
                      {item.isCombo && item.comboImageUrl ? <ComboPhotos item={item}/> : item.imageUrl && <Image src={item.imageUrl} alt={item.name} fill unoptimized sizes="(max-width: 768px) 50vw, 25vw" className="object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
                      {/* Badges */}
                      <div className="absolute top-2 left-2 right-2 flex flex-wrap gap-1">
                        {item.isCombo && <span className="badge bg-emerald-950 text-amber-300 text-[10px]">Combo</span>}
                        {item.isBestseller && <span className="badge bg-amber-500 text-white text-[10px]"><Star className="h-2.5 w-2.5" />Bestseller</span>}
                        {item.isPopular   && <span className="badge bg-red-500 text-white text-[10px]"><Flame className="h-2.5 w-2.5" />Popular</span>}
                        {item.isChefsPick && <span className="badge bg-blue-500 text-white text-[10px]"><ChefHat className="h-2.5 w-2.5" />Chef's Pick</span>}
                        {item.isTodaySpecial && <span className="badge bg-green-500 text-white text-[10px]"><Sparkles className="h-2.5 w-2.5" />Today's Special</span>}
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-gray-900 text-sm leading-tight break-words">{item.name}</p>
                          <p className="text-xs text-gray-400 mt-0.5">{item.category.name}</p>
                        </div>
                        <div className={`h-4 w-4 rounded-sm border-2 flex-shrink-0 mt-0.5 flex items-center justify-center ${item.isVeg ? "border-green-600" : "border-red-600"}`}>
                          <div className={`h-2 w-2 rounded-full ${item.isVeg ? "bg-green-600" : "bg-red-600"}`} />
                        </div>
                      </div>
                      {!!item.sizes?.length && <p className="mt-1 text-xs text-emerald-800">{item.sizes.map(sizeLabel).join(" · ")}</p>}
                      <div className="flex flex-wrap items-center justify-between mt-2">
                        <span className="font-bold text-gray-900">{(item.sizes?.length ?? 0) > 1 && "From "}{formatRupees(item.priceCents)}</span>
                        <button
                          onClick={(e) => { e.stopPropagation(); toggleAvail(item); }}
                          className={`text-xs rounded-full px-2.5 py-0.5 font-medium ${item.isAvailable ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"}`}
                        >
                          {item.isAvailable ? "● Available" : "○ Unavailable"}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="card overflow-x-auto">
                <table className="w-full min-w-[620px] data-table">
                  <thead>
                    <tr>
                      <th>Item</th><th>Category</th><th>Price</th><th>Status</th><th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((item) => (
                      <tr key={item.id} className="cursor-pointer" onClick={() => openEdit(item)}>
                        <td>
                          <div className="flex items-center gap-3">
                            <span className="relative h-9 w-9 rounded-xl overflow-hidden flex-shrink-0 border border-black/5 bg-gray-100 flex items-center justify-center text-sm">
                              <span>{catEmoji(item.category.name)}</span>
                              {item.isCombo && item.comboImageUrl ? <ComboPhotos item={item}/> : item.imageUrl && <Image src={item.imageUrl} alt="" fill unoptimized sizes="36px" className="object-cover" onError={(event) => { event.currentTarget.style.display = "none"; }} />}
                            </span>
                            <div className={`h-3.5 w-3.5 rounded-sm border-2 flex-shrink-0 ${item.isVeg ? "border-green-600" : "border-red-600"}`} />
                            <div>
                              <p className="font-medium text-gray-900">{item.isCombo && <span className="mr-1 rounded bg-amber-100 px-1 text-xs text-amber-900">Combo</span>}{item.name}</p>
                              {!!item.sizes?.length && <p className="text-xs text-emerald-800">{item.sizes.map(sizeLabel).join(" · ")}</p>}
                              {item.isBestseller && <span className="text-xs text-amber-600">★ Bestseller</span>}
                            </div>
                          </div>
                        </td>
                        <td className="text-gray-500">{item.category.name}</td>
                        <td className="font-semibold">{(item.sizes?.length ?? 0) > 1 && "From "}{formatRupees(item.priceCents)}</td>
                        <td>
                          <span className={`badge ${item.isAvailable ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"}`}>
                            {item.isAvailable ? "Available" : "Unavailable"}
                          </span>
                        </td>
                        <td>
                          <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                            <button onClick={() => openEdit(item)} className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-700"><Pencil className="h-3.5 w-3.5" /></button>
                            <button onClick={() => deleteItem(item)} className="p-1.5 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-500"><Trash2 className="h-3.5 w-3.5" /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hasMore && <div data-menu-load-more className="flex min-h-16 items-center justify-center text-xs font-medium text-slate-500">{loadingMore ? "Loading more menu items…" : "Scroll for more items"}</div>}
          </div>
        </div>
      </div>

      {/* Edit / Add side panel */}
      {panelOpen && (
        <div className="fixed inset-0 z-[100] flex justify-end bg-slate-950/45 lg:static lg:inset-auto lg:z-auto lg:bg-transparent">
          <button type="button" aria-label="Close menu editor" onClick={() => { setEditItem(null); setShowAdd(false); }} className="absolute inset-0 lg:hidden" />
          <section role="dialog" aria-modal="true" aria-labelledby="menu-editor-title" className="relative z-10 flex h-full w-full max-w-[min(100%,28rem)] flex-shrink-0 flex-col overflow-hidden border-l border-black/5 bg-white shadow-2xl animate-slide-in-right lg:w-[24rem] lg:max-w-none lg:shadow-none">
          <div className="flex min-h-16 items-center justify-between gap-3 border-b border-black/5 px-4 py-3 sm:p-5">
            <h2 id="menu-editor-title" className="font-semibold text-gray-900">{editItem ? "Edit Menu Item" : "Add Menu Item"}</h2>
            <button type="button" onClick={() => { setEditItem(null); setShowAdd(false); }} className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:bg-slate-50">
              <X className="h-4 w-4" /> <span>Cancel</span>
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
              <span><strong className="block text-sm text-amber-950">Combo offer</strong>
                <span className="text-xs text-amber-900">Bundle dishes at one price and show a Combo badge.</span>
              </span>
              <input type="checkbox" checked={form.isCombo} className="h-5 w-5 shrink-0 accent-emerald-900"
                onChange={e => setForm({ ...form, isCombo: e.target.checked })} />
            </label>
            <div className={form.isCombo ? "relative grid grid-cols-2 gap-3" : ""}>
              <ImageUpload value={form.imageUrl} onChange={url => setForm(f => ({ ...f, imageUrl: url }))}
                label={form.isCombo ? "Main photo" : "Upload dish photo"} hint="JPEG, PNG or WebP" aspectRatio={form.isCombo ? "square" : "landscape"}/>
              {form.isCombo && <>
                <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 z-10 grid h-7 w-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white bg-amber-400 font-bold">+</span>
                <ImageUpload value={form.comboImageUrl} onChange={url => setForm(f => ({ ...f, comboImageUrl: url }))}
                  label="Second photo" hint="Optional" />
              </>}
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-gray-600 mb-1 block">Item Name *</label>
                <input className="input" placeholder={form.isCombo ? "Burger + fries + cold drink" : "e.g. Truffle Mushroom Pasta"} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-600 mb-1 block">{form.isCombo ? "What’s included" : "Description"}</label>
                <textarea className="input resize-none" rows={2} placeholder={form.isCombo ? "1 burger, fries and a 250 ml drink" : "Short description..."} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                <p className="text-right text-[10px] text-gray-300 mt-0.5">{form.description.length}/300</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-gray-600 mb-1 block">Category *</label>
                  <select className="input" value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                {form.sizes.length ? <div className="self-end rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">Priced by size</div> : <div>
                  <label className="text-xs font-medium text-gray-600 mb-1 block">Price (₹) *</label>
                  <input className="input" type="number" placeholder="0.00" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
                </div>}
              </div>
              <MenuSizeEditor rows={form.sizes} price={form.price} onChange={sizes => setForm(f => ({ ...f, sizes }))}/>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-gray-600 mb-1 block">Type</label>
                  <div className="flex gap-2">
                    <button onClick={() => setForm({ ...form, isVeg: true })} className={`flex-1 rounded-xl py-2 text-xs font-medium border transition-all ${form.isVeg ? "bg-green-500 text-white border-green-500" : "border-black/10 text-gray-500"}`}>● Veg</button>
                    <button onClick={() => setForm({ ...form, isVeg: false })} className={`flex-1 rounded-xl py-2 text-xs font-medium border transition-all ${!form.isVeg ? "bg-red-500 text-white border-red-500" : "border-black/10 text-gray-500"}`}>● Non-Veg</button>
                  </div>
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-600 mb-1 block">Availability</label>
                  <button
                    onClick={() => setForm({ ...form, isAvailable: !form.isAvailable })}
                    className={`w-full rounded-xl py-2 text-xs font-medium border transition-all ${form.isAvailable ? "bg-green-50 text-green-700 border-green-200" : "bg-gray-50 text-gray-500 border-gray-200"}`}
                  >
                    {form.isAvailable ? "● Available" : "○ Unavailable"}
                  </button>
                </div>
              </div>

              {/* Badges */}
              <div>
                <label className="text-xs font-medium text-gray-600 mb-2 block">Badges</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { key: "isBestseller", label: "Bestseller", icon: "⭐", color: "amber" },
                    { key: "isPopular",    label: "Popular",    icon: "🔥", color: "red"   },
                    { key: "isChefsPick", label: "Chef's Pick", icon: "👨‍🍳", color: "blue" },
                    { key: "isTodaySpecial", label: "Today's Special", icon: "✨", color: "green" },
                  ].map(({ key, label, icon, color }) => (
                    <label key={key} className={`flex items-center gap-2 rounded-xl p-2.5 border cursor-pointer transition-all ${(form as any)[key] ? ({ amber: "border-amber-300 bg-amber-50", red: "border-red-300 bg-red-50", blue: "border-blue-300 bg-blue-50", green: "border-green-300 bg-green-50" } as Record<string, string>)[color] : "border-black/10"}`}>
                      <input type="checkbox" checked={(form as any)[key]} onChange={(e) => setForm((current) => ({ ...current, [key]: e.target.checked }))} className="sr-only" />
                      <span>{icon}</span>
                      <span className="text-xs font-medium text-gray-700">{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Add category */}
              <div className="bg-gray-50 rounded-2xl p-3 space-y-2">
                <div>
                  <p className="text-xs font-semibold text-gray-700">Categories</p>
                  <p className="mt-0.5 text-[10px] text-gray-500">Rename keeps every item in its current category. Delete is only available when it is empty.</p>
                </div>
                <div className="max-h-40 space-y-1.5 overflow-y-auto">
                  {categories.map((category) => {
                    const count = items.filter((item) => item.category.id === category.id).length;
                    return (
                      <div key={category.id} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2">
                        {editingCategoryId === category.id ? (
                          <>
                            <input autoFocus aria-label="New category name" className="input min-w-0 flex-1 text-xs py-2" value={categoryDraft} onChange={(event) => setCategoryDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void renameCategory(category); if (event.key === "Escape") setEditingCategoryId(null); }} />
                            <button type="button" disabled={savingCategory} onClick={() => void renameCategory(category)} className="rounded-lg bg-[#132A1E] px-2.5 py-2 text-[11px] font-semibold text-white disabled:opacity-50">Save</button>
                            <button type="button" onClick={() => { setEditingCategoryId(null); setCategoryDraft(""); }} aria-label="Cancel category rename" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
                          </>
                        ) : (
                          <>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-slate-800">{category.name}</p>
                              <p className="text-[10px] text-slate-500">{count} item{count === 1 ? "" : "s"}</p>
                            </div>
                            <button type="button" aria-label={`Rename ${category.name}`} onClick={() => { setEditingCategoryId(category.id); setCategoryDraft(category.name); setSaveError(null); }} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"><Pencil className="h-4 w-4" /></button>
                            <button type="button" aria-label={`Delete ${category.name}`} onClick={() => void deleteCategory(category)} className="rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
                <p className="text-xs font-semibold text-gray-700">Add a category</p>
                <div className="flex gap-2">
                  <input className="input flex-1 text-xs py-2 bg-white" placeholder="Type custom category name..." value={newCatName} onChange={(e) => setNewCatName(e.target.value)} />
                  <button type="button" onClick={() => addCategory()} className="btn-primary bg-[#132A1E] text-white text-xs px-3 py-2 rounded-xl font-bold">Add</button>
                </div>
                <div className="flex flex-wrap gap-1 pt-1">
                  {["Breakfast", "Snacks & Quick Bites", "Combos & Meals", "Breads & Rice", "Hot Beverages", "Cold Drinks", "Desserts"].map(cName => (
                    <button
                      key={cName}
                      type="button"
                      onClick={() => addCategory(cName)}
                      className="text-[10px] bg-white border border-gray-200 text-gray-600 hover:text-emerald-800 hover:border-emerald-300 px-2 py-0.5 rounded-md font-medium transition-colors"
                    >
                      + {cName}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {saveError && (
            <div className="px-5 py-2.5 bg-red-50 border-t border-red-100 text-red-600 text-xs font-medium flex items-center gap-2">
              <span>⚠️</span>
              <span>{saveError}</span>
            </div>
          )}

          <div className="p-5 border-t border-black/5 grid grid-cols-2 gap-2">
            {editItem && (
              <button disabled={saving} onClick={() => deleteItem(editItem)} className="btn-primary border-2 border-red-200 text-red-500 justify-center py-3 rounded-2xl text-sm disabled:opacity-50">
                <Trash2 className="h-4 w-4" /> Delete
              </button>
            )}
            <button disabled={saving} onClick={save} className={`btn-primary bg-[#132A1E] text-white justify-center py-3 rounded-2xl text-sm disabled:opacity-50 ${!editItem ? "col-span-2" : ""}`}>
              {saving ? "Saving..." : editItem ? "Update Item" : "Save Item"}
            </button>
          </div>
          </section>
        </div>
      )}
    </div>
  );
}
