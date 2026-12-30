import { calculateTaxBreakdown, getTaxRates, taxSummary } from "./taxes";

export type CounterSettings = {
  taxName: string | null;
  taxPercent: number | null;
  additionalTaxes: unknown;
  discountActive: boolean;
  discountPercent: number | null;
  discountName: string | null;
};

export function counterTotals(subtotalCents: number, settings: CounterSettings) {
  const discountPercent = settings.discountActive ? settings.discountPercent ?? 0 : 0;
  const discountCents = Math.round(subtotalCents * discountPercent / 100);
  const taxable = subtotalCents - discountCents;
  const taxBreakdown = calculateTaxBreakdown(taxable, getTaxRates(settings.taxName, settings.taxPercent, settings.additionalTaxes));
  const taxes = taxSummary(taxBreakdown);
  return {
    subtotalCents, discountCents, discountPercent, discountName: discountCents ? settings.discountName || "Discount" : null,
    taxBreakdown, ...taxes, totalCents: taxable + taxes.taxCents,
  };
}
