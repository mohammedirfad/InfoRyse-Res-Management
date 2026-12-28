import { describe, expect, it } from "vitest";
import { lineId, orderLine, portions, sizeKey, type MenuSize } from "../../src/lib/menuOptions";
import { priceSelections, sizesSchema } from "../../src/lib/menuPricing";

const mini: MenuSize = { label: "Mini", amount: 250, unit: "ml", priceCents: 14000 };
const large: MenuSize = { amount: 1, unit: "L", priceCents: 24050 };
const tea = { id: "tea", name: "Tea + toast", priceCents: 14000, isAvailable: true, isCombo: true, sizes: [mini, large] };

describe("Menu sizes and combos", () => {
  it("keeps differently priced portions independent across the cart and order snapshots", () => {
    const [small, big] = portions(tea);
    const cart = [orderLine(small.id, 2, small.priceCents), orderLine(big.id, 1, big.priceCents)];
    const priced = priceSelections([{ ...tea, sizes: [large, mini] }], cart);
    expect(priced).toEqual({ subtotalCents: 52050, lines: [
      { menuItemId: tea.id, sizeKey: sizeKey(mini), nameSnapshot: "Combo • Tea + toast · Mini (250 ml)", priceCentsSnapshot: 14000, quantity: 2 },
      { menuItemId: tea.id, sizeKey: sizeKey(large), nameSnapshot: "Combo • Tea + toast · 1 L", priceCentsSnapshot: 24050, quantity: 1 },
    ] });
    expect(small.id).toBe(lineId(tea.id, sizeKey(mini)));
    expect(big.id).not.toBe(small.id);
  });

  it("validates equivalent amounts, unit families and precision", () => {
    const snack = { ...mini, unit: "g" };
    expect(sizesSchema.safeParse([snack, { ...large, unit: "kg" }]).success).toBe(true);
    for (const invalid of [
      [mini, snack], [large, { ...mini, amount: 1000 }], [snack, { ...large, unit: "kg", amount: 0.25 }],
      [{ ...mini, amount: 0 }], [{ ...mini, amount: 0.0001 }], [{ ...mini, priceCents: -1 }],
      [{ ...mini, priceCents: 1.2 }], [{ ...mini, unit: "oz" }],
    ]) expect(sizesSchema.safeParse(invalid).success).toBe(false);
  });

  it("rejects stale, missing, unavailable or duplicate choices", () => {
    const line = { menuItemId: tea.id, sizeKey: sizeKey(large), quantity: 1 };
    for (const invalid of [[line, line], [{ ...line, expectedPriceCents: 100 }], [{ ...line, sizeKey: "w1" }], [{ ...line, sizeKey: undefined }]]) {
      expect(priceSelections([tea], invalid)).toHaveProperty("error");
    }
    expect(priceSelections([], [line])).toHaveProperty("error");
    expect(priceSelections([{ ...tea, isAvailable: false }], [line])).toHaveProperty("error");
    expect(priceSelections([{ ...tea, sizes: [] }], [line])).toHaveProperty("error");
  });

  it("keeps old single-price dishes unchanged and avoids a duplicate Combo label", () => {
    const dish = { ...tea, name: "Toast", sizes: [], isCombo: false };
    expect(portions(dish)[0].id).toBe(dish.id);
    expect(priceSelections([dish], [{ menuItemId: dish.id, quantity: 1 }])).toMatchObject({
      subtotalCents: dish.priceCents, lines: [{ nameSnapshot: "Toast", sizeKey: null }],
    });
    expect(portions({ ...dish, name: "Lunch Combo", isCombo: true })[0].name).toBe("Lunch Combo");
  });
});
