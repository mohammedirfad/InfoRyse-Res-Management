import { z } from "zod";
import { lineId, orderName, sizeKey, sizeUnits } from "./menuOptions";

const size = z.object({
  amount: z.number().positive("Enter a positive size.").max(100000).multipleOf(0.001, "Use at most three decimal places for size."),
  unit: z.enum(sizeUnits),
  label: z.string().trim().max(30).optional(),
  priceCents: z.number().int().min(0).max(2147483647),
});

export const sizesSchema = z.array(size).max(20).superRefine((sizes, ctx) => {
  const keys = sizes.map(sizeKey);
  if (new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", message: "Each size must be unique. For example, 1 L equals 1000 ml." });
  if (new Set(keys.map(key => key[0])).size > 1) ctx.addIssue({ code: "custom", message: "Use either weight or volume for all sizes of a dish." });
});

export const menuOptionFields = {
  sizes: sizesSchema.optional(),
  isCombo: z.boolean().optional(),
  comboImageUrl: z.string().trim().max(2048).refine(url => /^https:\/\//i.test(url) || /^\/uploads\//.test(url), "Upload a valid second photo.").nullable().optional(),
};

export const orderOptionFields = {
  sizeKey: z.string().regex(/^[vw]\d{1,12}$/, "Choose a valid size.").optional(),
  expectedPriceCents: z.number().int().nonnegative().optional(),
};

type Dish = { id: string; name: string; priceCents: number; isCombo: boolean; sizes: unknown; isAvailable: boolean };
type Selection = { menuItemId: string; sizeKey?: string; quantity: number; expectedPriceCents?: number };
type Snapshot = { menuItemId: string; sizeKey: string | null; quantity: number; nameSnapshot: string; priceCentsSnapshot: number };

// All callers fetch the menu scoped to their authenticated restaurant or QR.
export function priceSelections(menu: Dish[], selections: Selection[]) {
  const byId = new Map(menu.map(item => [item.id, item]));
  const seen = new Set<string>();
  const lines: Snapshot[] = [];
  let subtotalCents = 0;
  for (const selection of selections) {
    const item = byId.get(selection.menuItemId);
    if (!item?.isAvailable) return { error: "A dish is unavailable. Refresh the menu and choose another item." } as const;
    const id = lineId(item.id, selection.sizeKey);
    if (seen.has(id)) return { error: "Combine duplicate items of the same size into one quantity." } as const;
    seen.add(id);
    const sizes = sizesSchema.parse(item.sizes ?? []);
    const selected = sizes.find(option => sizeKey(option) === selection.sizeKey);
    if (!selected && (sizes.length || selection.sizeKey)) {
      return { error: `Choose a current size for ${item.name}. Remove the old item and add it again.` } as const;
    }
    const price = selected?.priceCents ?? item.priceCents;
    if (selection.expectedPriceCents !== undefined && selection.expectedPriceCents !== price) {
      return { error: `The price of ${item.name} changed. Remove it and add it again at the new price.` } as const;
    }
    subtotalCents += price * selection.quantity;
    if (subtotalCents > 2147483647) return { error: "This order exceeds the maximum total." } as const;
    lines.push({ menuItemId: item.id, sizeKey: selection.sizeKey ?? null,
      nameSnapshot: orderName(item, selected), priceCentsSnapshot: price, quantity: selection.quantity });
  }
  return { lines, subtotalCents } as const;
}
