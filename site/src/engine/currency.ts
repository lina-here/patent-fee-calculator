import type { Dataset } from "./types";

const EURO = "EUR"; // reference currency of per_eur (ECB reference rates)

// Units of `currency` per euro; EUR itself = 1; unknown -> undefined.
function perEuro(currency: string, rates: Dataset["rates"]): number | undefined {
  if (currency === EURO) return 1;
  return rates?.per_eur[currency];
}

// Display estimate only (never used for fee amounts): amount in `from` -> `to` through the euro. Same currency ->
// unchanged; a missing rate or no rates -> null. Not rounded: the page formats it.
export function convert(amount: number, from: string, to: string, rates: Dataset["rates"]): number | null {
  if (from === to) return amount;
  const fromRate = perEuro(from, rates);
  const toRate = perEuro(to, rates);
  if (!rates || fromRate === undefined || toRate === undefined) return null;
  return (amount / fromRate) * toRate;
}
