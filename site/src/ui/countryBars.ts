import { attorneyEstimate } from "../engine/attorney";
import type { Line, Result } from "../engine/calculate";
import { convert } from "../engine/currency";
import { type CostPart, COST_PARTS, PART_OF } from "../engine/mapCosts";
import type { Dataset, Scenario } from "../engine/types";
import { rangeText } from "./attorney";
import { element, formatAmount, internationalCodes, isInternationalLine, officeLines, officeRows } from "./results";

// "Your countries" in the results: one bar per row of Fees by office, split by kind of fee. The same lines and the same
// estimate as that table, so the bars always add up to the total. Agent fees: a lighter estimate after the official fees.

export type BarPart = "international" | CostPart | "agent";
export const PART_TEXT: Record<BarPart, string> = {
  international: "International phase", filing: "Filing", examination: "Search and examination",
  grant: "Grant, publication and validation", renewal: "Renewals", agent: "Agent fees (estimate)",
};
const BAR_PARTS: BarPart[] = ["international", ...COST_PARTS, "agent"];
const PERCENT = 100; // unit

export interface CountryBar {
  code: string | null;
  heading: string;
  estimate: number; // official fees, as in Fees by office
  parts: Partial<Record<BarPart, number>>;
  agentText?: string;
}

export function countryBars(result: Result, data: Dataset, scenario: Scenario): CountryBar[] {
  const currency = result.totals.display?.currency;
  if (!currency) return [];
  const authorities = internationalCodes(data.offices);
  const partOf = (line: Line): BarPart => (isInternationalLine(line, authorities) ? "international" : (PART_OF[line.stage] ?? "filing"));
  // a step with no published price: the sum is only a lower bound ("from"), not drawn in the bar
  const agents = new Map((attorneyEstimate(scenario, data, result.lines)?.offices ?? []).map((office) =>
    [office.office, office.total && office.missing.length > 0 ? { low: office.total.low, high: null } : office.total]));
  const lines = new Map(officeLines(result, data, scenario).map((group) => [group.code, group.lines]));
  return officeRows(result, data, scenario).flatMap((row): CountryBar[] => {
    if (row.estimate === null) return []; // no exchange rate: named under the total already
    const parts: CountryBar["parts"] = {};
    for (const line of lines.get(row.code) ?? []) {
      const amount = convert(line.amount, line.currency, currency, data.rates);
      if (amount !== null) parts[partOf(line)] = (parts[partOf(line)] ?? 0) + amount;
    }
    const agent = row.code === null ? null : agents.get(row.code);
    if (agent && agent.high !== null) parts.agent = (agent.low + agent.high) / 2; // unit: middle of two
    return [{ code: row.code, heading: row.heading, estimate: row.estimate, parts, ...(agent ? { agentText: `Agent fees: ${rangeText(agent, currency)}` } : {}) }];
  });
}

export interface BarRow { code: string | null; heading: string; figure: number; parts: Partial<Record<BarPart, number>>; note?: string }

// Colour key and one bar per row, on one scale: results and world map. A refund has no length.
export function barList(bars: BarRow[], shown: BarPart[], amount: (value: number) => string): [HTMLElement, HTMLElement] {
  const width = (bar: BarRow, part: BarPart) => Math.max(0, bar.parts[part] ?? 0);
  const longest = Math.max(1, ...bars.map((bar) => shown.reduce((sum, part) => sum + width(bar, part), 0)));
  const key = element("ul", { className: "bar-legend" }, shown.map((part) => {
    const swatch = element("span", { className: "swatch" });
    swatch.dataset.part = part;
    return element("li", {}, [swatch, PART_TEXT[part]]);
  }));
  const rows = bars.map((bar) => {
    const drawing = element("div", { className: "bar" }, shown.filter((part) => width(bar, part) > 0).map((part) => {
      const segment = element("span", { title: `${PART_TEXT[part]}: ${amount(width(bar, part))}` });
      segment.dataset.part = part;
      segment.style.width = `${(width(bar, part) / longest) * PERCENT}%`;
      return segment;
    }));
    drawing.setAttribute("aria-hidden", "true"); // a table on the same page holds the same figures
    const figure = element("strong", { textContent: amount(bar.figure) });
    figure.dataset.amount = String(bar.figure);
    const row = element("li", {}, [
      element("div", { className: "bar-head" }, [element("span", { textContent: bar.heading }), figure]), drawing,
      ...(bar.note ? [element("p", { className: "line-note", textContent: bar.note })] : []),
    ]);
    row.dataset.office = bar.code ?? "";
    return row;
  });
  return [key, element("ul", { className: "bar-list" }, rows)];
}

export function countriesBox(result: Result, data: Dataset, scenario: Scenario, open = false): HTMLElement | null {
  const bars = countryBars(result, data, scenario).sort((a, b) => b.estimate - a.estimate);
  if (bars.length === 0) return null;
  const { currency } = result.totals.display!;
  const shown = BAR_PARTS.filter((part) => bars.some((bar) => (bar.parts[part] ?? 0) !== 0));
  const amount = (value: number) => formatAmount(Math.round(value), currency);
  const [key, list] = barList(bars.map((bar) => ({ ...bar, figure: bar.estimate, note: bar.agentText })), shown, amount);
  const official = shown.filter((part) => part !== "agent");
  const cells = (texts: string[]) => texts.map((textContent) => element("td", { textContent }));
  const table = element("table", { className: "cost-table" }, [
    element("caption", { className: "visually-hidden", textContent: "Your countries by kind of fee" }),
    element("thead", {}, [element("tr", {}, ["Office", ...official.map((part) => PART_TEXT[part]), "Official fees"].map((textContent) => element("th", { scope: "col", textContent })))]),
    element("tbody", {}, bars.map((bar) => element("tr", {}, [
      element("th", { scope: "row", textContent: bar.heading }), ...cells([...official.map((part) => amount(bar.parts[part] ?? 0)), amount(bar.estimate)]),
    ]))),
  ]);
  const scroll = element("div", { className: "table-scroll", tabIndex: 0 }, [table]);
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", "Your countries by kind of fee");
  return element("section", { className: "country-bars" }, [
    element("h3", { textContent: "Your countries" }), key, list,
    element("details", { className: "country-figures", open }, [element("summary", { textContent: "Show the figures as a table" }), scroll]),
  ]);
}
