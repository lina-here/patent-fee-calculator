import type { Dataset } from "./types";

const EURO = "EUR"; // reference currency of per_eur

// Units of `currency` per euro; EUR itself = 1; unknown -> undefined.
function perEuro(currency: string, rates: Dataset["rates"]): number | undefined {
  if (currency === EURO) return 1;
  return rates?.per_eur[currency] ?? rates?.other?.per_eur[currency];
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

// "ECB rates of <date>", naming the second source too when one of `currencies` is converted at its rate.
export function ratesText(data: Pick<Dataset, "settings" | "rates">, date: string, currencies: Iterable<string>): string {
  const { rates } = data;
  const first = `${data.settings.rates_source} rates of ${date}`;
  const other = rates?.other;
  return other && [...currencies].some((code) => code !== EURO && !(code in rates.per_eur) && code in other.per_eur)
    ? `${first} and ${other.name} rates of ${other.date}` : first;
}
