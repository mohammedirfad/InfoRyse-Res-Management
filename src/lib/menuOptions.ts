export const sizeUnits = ["ml", "L", "g", "kg"] as const;
export type SizeUnit = typeof sizeUnits[number];
export type MenuSize = { amount: number; unit: SizeUnit; label?: string; priceCents: number };
export type MenuOptions = { sizes?: MenuSize[]; isCombo?: boolean; comboImageUrl?: string | null };
type Dish = MenuOptions & { id: string; name: string; priceCents: number };

// Use thousandths of a millilitre or gram. Editing a label or reordering the
// options must never change which size an existing cart line refers to.
export function sizeKey(size: Pick<MenuSize, "amount" | "unit">) {
  const weight = size.unit === "g" || size.unit === "kg";
  const scale = size.unit === "kg" || size.unit === "L" ? 1_000_000 : 1000;
  return (weight ? "w" : "v") + Math.round(size.amount * scale);
}

export function sizeLabel(size: MenuSize) {
  const measurement = `${size.amount} ${size.unit}`;
  return size.label ? `${size.label} (${measurement})` : measurement;
}

export function lineId(menuItemId: string, key?: string | null) {
  return key ? menuItemId + "~" + key : menuItemId;
}

export function orderLine(id: string, quantity: number, expectedPriceCents: number) {
  const [menuItemId, sizeKey] = id.split("~");
  return { menuItemId, sizeKey, quantity, expectedPriceCents };
}

export function orderName(item: { name: string; isCombo?: boolean }, size?: MenuSize) {
  const name = item.isCombo && !/\bcombo\b/i.test(item.name) ? "Combo • " + item.name : item.name;
  return size ? name + " · " + sizeLabel(size) : name;
}

export function portion<T extends Dish>(item: T, size?: MenuSize): T {
  return { ...item, id: lineId(item.id, size && sizeKey(size)), name: orderName(item, size),
    priceCents: size?.priceCents ?? item.priceCents, sizes: undefined };
}

export function portions<T extends Dish>(item: T): T[] {
  return item.sizes?.length ? item.sizes.map(size => portion(item, size)) : [portion(item)];
}

export function menuBadgeScore(item: MenuOptions & {
  isBestseller?: boolean; isPopular?: boolean; isChefsPick?: boolean; isTodaySpecial?: boolean;
}) {
  return Number(!!item.isCombo) * 5 + Number(!!item.isBestseller) * 4 + Number(!!item.isPopular) * 3
    + Number(!!item.isChefsPick) * 2 + Number(!!item.isTodaySpecial);
}

export function menuSearchText(item: MenuOptions & { name: string; description?: string | null }) {
  return [item.name, item.description, item.isCombo ? "combo" : "", ...(item.sizes ?? []).map(sizeLabel)]
    .join(" ").toLocaleLowerCase();
}
