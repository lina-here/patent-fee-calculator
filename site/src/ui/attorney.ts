import { type AttorneyEstimate, attorneyEstimate, type OfficeEstimate, OFFICE_ACTIONS_ASSUMED, type PriceRange, type ServiceEstimate } from "../engine/attorney";
import type { Result } from "../engine/calculate";
import type { AttorneyFigure, AttorneyService, Dataset, Scenario } from "../engine/types";
import { type Child, element, estimateTotal, formatAmount, officeName } from "./results";

// Attorney and agent fees as shown, printed and exported: a range of published prices, never part of the official totals.

export const ATTORNEY_HEADING = "Attorney and agent fees (estimate)";
export const ATTORNEY_INTRO =
  "Range of prices published by public bodies, universities and law firms, without official fees. Your own attorney may charge more or less.";
export const NO_FIGURE = "No published price found";
const SERVICE_TEXT: Record<AttorneyService, string> = {
  drafting: "writing and filing the first application",
  entry: "filing in this office",
  prosecution: "examination",
  grant: "grant",
  renewal: "yearly renewals",
};
const KIND: Record<AttorneyFigure["source"]["kind"], string> = { office: "public body", university: "university", law_firm: "law firm" };

const whole = (amount: number, currency: string): string => formatAmount(Math.round(amount), currency);

// "1,200 to 3,400 EUR"; one price -> "1,200 EUR"; no upper end -> "from 1,200 EUR".
export function rangeText(range: PriceRange, currency: string): string {
  if (range.high === null) return `from ${whole(range.low, currency)}`;
  const [low, high] = [whole(range.low, currency), whole(range.high, currency)];
  return low === high ? low : `${low.slice(0, -currency.length - 1)} to ${high}`;
}

export function serviceText(item: ServiceEstimate): string {
  if (item.service === "prosecution" && item.unit === "office_action") {
    return `${SERVICE_TEXT.prosecution} (reply to ${OFFICE_ACTIONS_ASSUMED === 1 ? "one office action" : `${OFFICE_ACTIONS_ASSUMED} office actions`})`;
  }
  return item.service === "renewal" ? `${item.times} ${item.times === 1 ? "yearly renewal" : SERVICE_TEXT.renewal}` : SERVICE_TEXT[item.service];
}

const joined = (parts: string[]): string => new Intl.ListFormat("en", { type: "conjunction" }).format(parts);

export function missingText(office: OfficeEstimate): string {
  return office.missing.length > 0 ? `Not counted, no published price found: ${joined(office.missing.map((service) => SERVICE_TEXT[service]))}.` : "";
}

// What the sum leaves out that a visitor would expect in it.
export function attorneyNotes(estimate: AttorneyEstimate, s: Scenario): string[] {
  const notes = [];
  if (estimate.drafting === null) notes.push("Writing the application is not counted: choose where it is written under Attorney and agent fees.");
  if (s.route === "pct") notes.push("Agent work during the international phase is not counted.");
  if (s.ep_states.length > 0 || s.ext_states.length > 0) notes.push("Agent fees in the states where the European patent is validated or extended are not counted.");
  if (estimate.offices.some((office) => office.services.some((item) => item.unit === "office_action"))) {
    notes.push("Most applications get more than one office action: each further reply costs about the same again.");
  }
  return notes;
}

function sourceItem(figure: AttorneyFigure): HTMLElement {
  const price = figure.high === null ? `from ${formatAmount(figure.low, figure.currency)}`
    : figure.low === figure.high ? formatAmount(figure.low, figure.currency)
      : `${formatAmount(figure.low, figure.currency)} to ${formatAmount(figure.high, figure.currency)}`;
  const { source } = figure;
  const dated = source.published ? `published ${source.published}` : "undated";
  return element("li", {}, [
    `${price}: `, element("a", { href: source.url, textContent: source.publisher }),
    ` (${KIND[source.kind]}, ${dated}, checked ${source.checked_on}). ${figure.basis}`,
  ]);
}

function officeRow(office: OfficeEstimate, data: Dataset, currency: string): HTMLTableRowElement {
  const cell = element("th", { scope: "row" }, [officeName(data, office.office)]);
  const note = (text: string) => cell.append(element("span", { className: "line-note", textContent: text }));
  if (office.quote) note(office.quote.currency === currency ? "Your own quote" : `Your own quote: ${formatAmount(office.quote.amount, office.quote.currency)}`);
  if (office.services.length > 0) note(`Covers ${joined(office.services.map(serviceText))}.`);
  if (office.total && office.missing.length > 0) note(missingText(office));
  if (office.services.length > 0) {
    cell.append(element("details", { className: "attorney-sources" }, [
      element("summary", { textContent: "Prices and sources" }),
      ...office.services.flatMap((item): Child[] => [
        element("p", { textContent: `${serviceText(item)}: ${rangeText(item, currency)}`.replace(/^./, (letter) => letter.toUpperCase()) }),
        element("ul", {}, item.figures.map(sourceItem)),
      ]),
    ]));
  }
  const row = element("tr", {}, [cell, element("td", { className: "amount", textContent: office.total ? rangeText(office.total, currency) : NO_FIGURE })]);
  row.dataset.office = office.office;
  return row;
}

// Official estimate plus the range, in the display currency; null while either is missing or the official one is partial.
export function combinedRange(result: Result, estimate: AttorneyEstimate): PriceRange | null {
  const display = result.totals.display;
  if (!display || display.partial || !estimate.total) return null;
  const official = estimateTotal(display);
  return { low: official + estimate.total.low, high: estimate.total.high === null ? null : official + estimate.total.high };
}

// One line under the headline estimate; says when some of the work has no price. null: nothing to add up.
export function attorneyHeadline(result: Result, data: Dataset, scenario: Scenario): string | null {
  const estimate = attorneyEstimate(scenario, data, result.lines);
  const combined = estimate && combinedRange(result, estimate);
  if (!combined) return null;
  const partial = estimate.offices.some((office) => office.missing.length > 0) ? " Some work has no published price and is not counted." : "";
  return `With attorney and agent fees: ${rangeText(combined, estimate.currency)}.${partial}`;
}

export function attorneyBox(result: Result, data: Dataset, scenario: Scenario): HTMLElement | null {
  const estimate = attorneyEstimate(scenario, data, result.lines);
  if (!estimate) return null;
  const box = element("section", { className: "attorney-fees" }, [
    element("h3", { textContent: ATTORNEY_HEADING }),
    element("p", { className: "hint", textContent: ATTORNEY_INTRO }),
  ]);
  if (estimate.offices.length === 0) {
    box.append(element("p", { textContent: "Choose an office to see its attorney and agent fees." }));
    return box;
  }
  const total = element("tr", { className: "office-total" }, [
    element("th", { scope: "row", textContent: "Attorney and agent fees" }),
    element("td", { className: "amount", textContent: estimate.total ? rangeText(estimate.total, estimate.currency) : NO_FIGURE }),
  ]);
  const combined = combinedRange(result, estimate);
  const rows = [...estimate.offices.map((office) => officeRow(office, data, estimate.currency)), total];
  if (combined) {
    rows.push(element("tr", { className: "office-total attorney-combined" }, [
      element("th", { scope: "row", textContent: "Official fees plus attorney and agent fees" }),
      element("td", { className: "amount", textContent: rangeText(combined, estimate.currency) }),
    ]));
  }
  box.append(
    element("table", { className: "attorney-table" }, [
      element("caption", { className: "visually-hidden", textContent: ATTORNEY_HEADING }),
      element("thead", {}, [element("tr", {}, [
        element("th", { scope: "col", textContent: "Office" }), element("th", { scope: "col", className: "amount", textContent: "Estimated range" }),
      ])]),
      element("tbody", {}, rows),
    ]),
    ...attorneyNotes(estimate, scenario).map((text) => element("p", { className: "line-note", textContent: text })),
  );
  return box;
}

// CSV: low and high in rows of their own, in the display currency; never named Total (the official fees' rows are).
export interface AttorneyRow { office: string; fee: string; amount?: number; currency?: string; source?: string; notes?: string }
export function attorneyRows(result: Result, data: Dataset, scenario: Scenario): AttorneyRow[] {
  const estimate = attorneyEstimate(scenario, data, result.lines);
  if (!estimate) return [];
  const { currency } = estimate;
  const rows: AttorneyRow[] = [];
  const add = (office: string, what: string, range: PriceRange, rest: Partial<AttorneyRow> = {}) => {
    rows.push({ office, fee: `Attorney estimate, low: ${what}`, amount: Math.round(range.low), currency, ...rest });
    if (range.high === null) rows.push({ office, fee: `Attorney estimate, high: ${what}`, notes: "No upper price published" });
    else rows.push({ office, fee: `Attorney estimate, high: ${what}`, amount: Math.round(range.high), currency, ...rest });
  };
  for (const item of estimate.offices) {
    const office = officeName(data, item.office);
    if (item.quote && item.total) add(office, "your own quote", item.total);
    for (const service of item.services) add(office, serviceText(service), service, { source: service.figures.map((figure) => figure.source.url).join(" ") });
    if (item.missing.length > 0) rows.push({ office, fee: "Attorney estimate", notes: missingText(item) });
  }
  if (estimate.total) add("", "all offices", estimate.total);
  for (const notes of [ATTORNEY_INTRO, ...attorneyNotes(estimate, scenario)]) rows.push({ office: "", fee: "", notes });
  return rows;
}
