import { convert } from "./currency";
import type { Line } from "./calculate";
import type { AttorneyFigure, AttorneyService, Dataset, Scenario } from "./types";

// Attorney and agent fees: ranges of published prices (data/attorney), an estimate kept apart from the official fees.
// Never guessed: a service with no usable figure is reported as missing and left out of the sum.

// What one price must buy to count for a service, first match wins. Units are never mixed in one range; hourly and
// per-claim prices are information only (hours would be invented).
const UNITS: Record<AttorneyService, AttorneyFigure["unit"][]> = {
  drafting: ["case"],
  entry: ["case"],
  prosecution: ["office_action", "case"],
  grant: ["case"],
  renewal: ["annuity"],
};
export const OFFICE_ACTIONS_ASSUMED = 1;

export interface PriceRange {
  low: number; // in the display currency, not rounded
  high: number | null; // null: every price is a "from" price, so no upper end is published
}
export interface ServiceEstimate extends PriceRange {
  service: AttorneyService;
  unit: AttorneyFigure["unit"];
  times: number; // low and high already include it
  figures: AttorneyFigure[];
}
export interface OfficeEstimate {
  office: string;
  services: ServiceEstimate[];
  missing: AttorneyService[]; // wanted, no published figure
  quote?: { amount: number; currency: string }; // visitor's own: replaces the services
  total: PriceRange | null; // null: nothing published
}
export interface AttorneyEstimate {
  currency: string;
  offices: OfficeEstimate[];
  total: PriceRange | null;
  drafting: string | null; // office whose drafting prices count; null: not chosen
}

export function addRanges(ranges: PriceRange[]): PriceRange | null {
  if (ranges.length === 0) return null;
  return ranges.reduce((sum, range) => ({
    low: sum.low + range.low,
    high: sum.high === null || range.high === null ? null : sum.high + range.high,
  }));
}

// Lowest to highest published price in `currency`. An open "from" price lowers the low end only; with no closed price
// at all the range stays open.
export function serviceRange(
  figures: AttorneyFigure[], service: AttorneyService, currency: string, rates: Dataset["rates"], times = 1,
): ServiceEstimate | null {
  for (const unit of UNITS[service]) {
    const used = figures.filter((figure) =>
      figure.service === service && figure.unit === unit && convert(figure.low, figure.currency, currency, rates) !== null);
    if (used.length === 0) continue;
    const inCurrency = (amount: number, from: string) => convert(amount, from, currency, rates)! * times;
    const lows = used.map((figure) => inCurrency(figure.low, figure.currency));
    const highs = used.flatMap((figure) => (figure.high === null ? [] : [inCurrency(figure.high, figure.currency)]));
    return { service, unit, times, figures: used, low: Math.min(...lows), high: highs.length > 0 ? Math.max(...highs, ...lows) : null };
  }
  return null;
}

// Prices are per year, so years count: years paid together (India's at grant) are several, an office's base and
// per-claim fees for one year are one. EP also carries the Unitary Patent's.
function renewalYears(lines: Line[], codes: string[], data: Dataset): number {
  const renewals = lines.filter((line) => line.stage === "renewal" && codes.includes(line.office));
  return new Set(renewals.map((line) => {
    const due = data.files?.[line.office]?.fees.find((fee) => fee.id === line.fee_id)?.due;
    return due && "renewal_year" in due ? due.renewal_year : line.due;
  })).size;
}

export function attorneyEstimate(s: Scenario, data: Dataset, lines: Line[]): AttorneyEstimate | null {
  if (!s.attorney) return null;
  const currency = s.display_currency;
  const unitary = data.offices.find((office) => office.kind === "unitary")?.code;
  const first = s.route === "direct" ? s.ro : undefined; // filed there first: drafted text, no foreign filing
  const drafting = s.attorney.drafted_in ?? first ?? null;
  const codes = drafting !== null && !s.offices.includes(drafting) ? [drafting, ...s.offices] : [...s.offices];
  const offices = codes.map((office): OfficeEstimate => {
    const chosen = s.offices.includes(office);
    const quote = s.attorney!.quotes[office];
    const quoted = quote ? convert(quote.amount, quote.currency, currency, data.rates) : null;
    if (quote && quoted !== null) return { office, services: [], missing: [], quote, total: { low: quoted, high: quoted } };
    const figures = data.attorney?.[office]?.figures ?? [];
    const years = renewalYears(lines, office === "EP" && unitary ? [office, unitary] : [office], data);
    const wanted: [AttorneyService, number][] = [];
    if (office === drafting) wanted.push(["drafting", 1]);
    if (chosen) {
      if (office !== first || office !== drafting) wanted.push(["entry", 1]); // drafting prices include the first filing
      wanted.push(["prosecution", OFFICE_ACTIONS_ASSUMED], ["grant", 1]);
      if (years > 0) wanted.push(["renewal", years]);
    }
    const services: ServiceEstimate[] = [];
    const missing: AttorneyService[] = [];
    for (const [service, times] of wanted) {
      const range = serviceRange(figures, service, currency, data.rates, times);
      if (range) services.push(range);
      else missing.push(service);
    }
    return { office, services, missing, total: addRanges(services) };
  });
  return { currency, offices, drafting, total: addRanges(offices.flatMap((office) => (office.total ? [office.total] : []))) };
}

// Whether every chosen office's work has a price (or a quote).
export const isComplete = (estimate: AttorneyEstimate): boolean =>
  estimate.offices.every((office) => office.total !== null && office.missing.length === 0);
