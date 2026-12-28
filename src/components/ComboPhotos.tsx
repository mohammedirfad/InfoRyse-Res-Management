"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import type { MenuOptions } from "@/lib/menuOptions";

export function ComboPhotos({ item }: { item: MenuOptions & { name: string; imageUrl?: string | null } }) {
  const [failed, setFailed] = useState<string[]>([]);
  const images = [item.imageUrl, item.comboImageUrl].filter((src): src is string => !!src && !failed.includes(src));
  return <span role="img" aria-label={item.name} className="absolute inset-0 flex items-center justify-center gap-0.5 bg-white">
    {images.map((url, i) => <img key={url+i} src={url} alt="" loading="lazy" decoding="async"
      onError={() => setFailed(old => [...old, url])} className="h-full min-w-0 flex-1 object-cover transition-transform duration-300 group-hover:scale-[1.03]" />)}
    {images.length === 2 && <span className="absolute grid h-7 w-7 place-items-center rounded-full border-2 border-white bg-amber-400 text-emerald-950 shadow-md">
      <Plus size={16} strokeWidth={3}/>
    </span>}
    {!images.length && <span>🍽️</span>}
  </span>;
}
