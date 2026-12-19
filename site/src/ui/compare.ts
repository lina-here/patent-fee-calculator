import { ratesText } from "../engine/currency";
import { modeRow } from "./modes";
import type { Result } from "../engine/calculate";
import { add, exact, type Fraction, subtract, toNumber } from "../engine/rounding";
import type { Dataset, Scenario } from "../engine/types";
import {
  type Child,
  currencyCodes,
  element,
  estimateTotal,
  formatAmount,
  missingAuthorities,
  scrollingTable,
  STAGE_ORDER,
  STAGE_TEXT,
} from "./results";
import { type Comparison, encodeComparison } from "./state";
import { type Version, VERSION_HINT, VERSION_TEXT, versionOf } from "./version";

// Scenario bar (version switch; tabs and remove when a link holds several scenarios) and the compare table: one column per scenario, rows per
// stage and one total per currency, then the display-currency estimate. Sums engine output only: no fee computed here.
// Data strings (labels, codes) go in as text, never as markup.

const TRANSLATION_WARNING = "Translation costs, the main cost of validation, are not included.";
const NOT_CALCULATED = "Not calculated";
const NO_ESTIMATE = "No estimate";
const SAME = "same";

// Tab and column name: the scenario's label, else its position.
const baseName = (s: Scenario, index: number) => s.label.trim() || `Scenario ${index + 1}`;
export const scenarioName = (s: Scenario, index: number): string =>
  baseName(s, index) + (s.protection === "utility_model" ? " · Utility model" : "");

// Removes the active scenario; the last one left stays.
export function removeActive(c: Comparison): void {
  if (c.scenarios.length <= 1) return;
  c.scenarios.splice(c.active, 1);
  c.active = Math.min(c.active, c.scenarios.length - 1);
}

// One scenario requests the Unitary Patent and another validates in EP states.
export const needsTranslationWarning = (scenarios: Scenario[]): boolean =>
  scenarios.some((s, i) => s.up_requested && scenarios.some((t, j) => j !== i && t.ep_states.length > 0));

// "+300 GBP", "-800 USD", "same".
export function formatDifference(difference: number, currency: string): string {
  if (difference === 0) return SAME;
  return `${difference > 0 ? "+" : "-"}${formatAmount(Math.abs(difference), currency)}`;
}

export interface BarActions {
  select: (index: number) => void;
  remove: () => void;
  version: (version: Version) => void;
}

// World map | Basic | Advanced, and the chosen version's hint. The map link carries the scenarios.
function versionChoice(c: Comparison, actions: BarActions): HTMLElement {
  const current = versionOf(c.scenarios[c.active]);
  const group = element("div", { className: "version-choice", role: "group" }, [
    modeRow(current, { map: `map.html${encodeComparison(c)}` }, actions.version),
    element("p", { className: "hint", id: "version-hint", textContent: VERSION_HINT[current] }),
  ]);
  group.setAttribute("aria-label", "Version");
  group.setAttribute("aria-describedby", "version-hint");
  return group;
}

export function renderScenarioBar(bar: HTMLElement, c: Comparison, actions: BarActions): void {
  const tabs = c.scenarios.map((s, index) => {
    const tab = element("button", { type: "button", id: `scenario-tab-${index}`, className: "scenario-tab", textContent: scenarioName(s, index) });
    tab.setAttribute("aria-pressed", String(index === c.active));
    tab.addEventListener("click", () => actions.select(index));
    return tab;
  });
  // Lina 2026-12-16: no tabs or duplicate button for the usual single scenario; tabs and remove only for a link that
  // already holds several.
  const children: Child[] = [versionChoice(c, actions)];
  if (c.scenarios.length > 1) {
    children.unshift(element("div", { className: "scenario-tabs" }, tabs));
    const remove = element("button", { type: "button", id: "remove-scenario", textContent: "Remove this scenario" });
    remove.addEventListener("click", actions.remove);
    children.push(remove);
  }
  bar.replaceChildren(...children);
}

// A row: one value per scenario; null = none (not calculated, or no estimate in this currency).
interface Row {
  key: string;
  currency: string;
  label: string;
  values: (number | null)[];
  empty: string; // text of a null cell
  notes?: (string | null)[];
}

const sum = (amounts: number[]): number => toNumber(amounts.reduce<Fraction>((total, amount) => add(total, exact(amount)), exact(0)));

function currencyRows(currency: string, outcomes: (Result | null)[]): Row[] {
  const rows: Row[] = [];
  for (const stage of STAGE_ORDER) {
    const lines = outcomes.map((result) => result?.lines.filter((line) => line.stage === stage && line.currency === currency) ?? []);
    if (lines.every((list) => list.length === 0)) continue;
    rows.push({
      key: `stage:${stage}`,
      currency,
      label: STAGE_TEXT[stage],
      values: outcomes.map((result, index) => (result ? sum(lines[index].map((line) => line.amount)) : null)),
      empty: NOT_CALCULATED,
    });
  }
  // within + projected, summed exactly: the engine's per-currency total
  const total = (result: Result | null) => {
    if (!result) return null;
    const parts = result.totals.by_currency[currency];
    return parts ? sum([parts.within, parts.projected]) : 0;
  };
  rows.push({ key: "total", currency, label: "Total", values: outcomes.map(total), empty: NOT_CALCULATED });
  return rows;
}

// One estimate row per display currency used; a scenario shown in another currency, or with nothing convertible, has none.
function estimateRows(outcomes: (Result | null)[], data: Dataset): Row[] {
  const displays = outcomes.map((result) => {
    const display = result?.totals.display;
    if (!result || !display) return null;
    const convertible = currencyCodes(result).filter((currency) => !display.missing.includes(currency));
    return convertible.length > 0 ? display : null;
  });
  const currencies = [...new Set(displays.flatMap((display) => (display ? [display.currency] : [])))].sort();
  return currencies.map((currency) => {
    const shown = displays.map((display) => (display?.currency === currency ? display : null));
    const rateDate = shown.find((display) => display?.rate_date)?.rate_date;
    return {
      key: "estimate",
      currency,
      label: rateDate ? `Estimate in ${currency} at ${ratesText(data, rateDate, outcomes.flatMap((result) => (result ? currencyCodes(result) : [])))}` : `Estimate in ${currency} (no rate date)`,
      values: shown.map((display) => (display ? estimateTotal(display) : null)),
      empty: NO_ESTIMATE,
      notes: shown.map((display) => (display?.partial ? `Partial: leaves out ${display.missing.join(", ")}` : null)),
    };
  });
}

function rowElement(row: Row): HTMLTableRowElement {
  const first = row.values[0];
  const cells = row.values.map((value, index) => {
    if (value === null) {
      const cell = element("td", { className: "amount compare-none", textContent: row.empty });
      cell.dataset.scenario = String(index);
      return cell;
    }
    const cell = element("td", { className: "amount" }, [
      element("span", { className: "compare-value", textContent: formatAmount(value, row.currency) }),
    ]);
    if (index > 0 && first !== null) {
      const difference = toNumber(subtract(exact(value), exact(first)));
      const shown = element("span", { className: "compare-difference", textContent: formatDifference(difference, row.currency) });
      shown.dataset.difference = String(difference);
      cell.append(shown);
    }
    const note = row.notes?.[index];
    if (note) cell.append(element("span", { className: "line-note", textContent: note }));
    cell.dataset.scenario = String(index);
    cell.dataset.amount = String(value);
    cell.dataset.currency = row.currency;
    return cell;
  });
  const tr = element("tr", { className: row.key === "total" ? "compare-grand" : "" }, [
    element("th", { scope: "row", textContent: row.label }),
    ...cells,
  ]);
  tr.dataset.row = row.key;
  tr.dataset.currency = row.currency;
  return tr;
}

function groupHeading(text: string, columns: number): HTMLTableRowElement {
  return element("tr", { className: "compare-group" }, [element("th", { scope: "rowgroup", colSpan: columns, textContent: text })]);
}

// outcomes[i]: engine result of c.scenarios[i], null when it could not be calculated. Hidden below two scenarios.
export function renderCompare(section: HTMLElement, c: Comparison, outcomes: (Result | null)[], data: Dataset): void {
  section.hidden = c.scenarios.length <= 1;
  if (section.hidden) {
    section.replaceChildren();
    return;
  }
  const columns = c.scenarios.length + 1;
  const head = element("thead", {}, [
    element("tr", {}, [
      element("th", { scope: "col", textContent: "Fees" }),
      ...c.scenarios.map((s, index) => {
        const cell = element("th", { scope: "col", className: "amount", textContent: scenarioName(s, index) });
        cell.dataset.scenario = String(index);
        return cell;
      }),
    ]),
  ]);
  const versionRow = element("tr", { className: "compare-version" }, [
    element("th", { scope: "row", textContent: "Version" }),
    ...c.scenarios.map((s, index) => {
      const cell = element("td", { textContent: VERSION_TEXT[versionOf(s)] });
      cell.dataset.scenario = String(index);
      return cell;
    }),
  ]);
  versionRow.dataset.row = "version";
  const currencies = [...new Set(outcomes.flatMap((result) => (result ? currencyCodes(result) : [])))].sort();
  const bodies = [element("tbody", {}, [versionRow])];
  bodies.push(...currencies.map((currency) => {
    const body = element("tbody", {}, [groupHeading(`Fees in ${currency}`, columns), ...currencyRows(currency, outcomes).map(rowElement)]);
    body.dataset.currency = currency;
    return body;
  }));
  const estimates = estimateRows(outcomes, data);
  if (estimates.length > 0) {
    bodies.push(element("tbody", { className: "compare-estimate" }, [groupHeading("Estimate", columns), ...estimates.map(rowElement)]));
  }
  const children: Child[] = [element("h2", { textContent: "Compare scenarios" })];
  if (needsTranslationWarning(c.scenarios)) children.push(element("p", { className: "compare-warning", textContent: TRANSLATION_WARNING }));
  c.scenarios.forEach((s, index) => {
    const missing = missingAuthorities(s);
    if (missing.length === 0) return;
    const text = `${scenarioName(s, index)}, not in the totals: ${missing.join("; ")}.`;
    children.push(element("p", { className: "compare-missing", textContent: text }));
  });
  if (c.scenarios.some((s) => s.attorney)) children.push(element("p", { textContent: "Attorney and agent fees are not in this table." }));
  children.push(element("p", { textContent: "One column per scenario. Under each later column: the difference from the first." }));
  // the version row shows with no fees too
  if (currencies.length === 0) children.push(element("p", { textContent: "No fees to compare yet." }));
  children.push(scrollingTable(element("table", { className: "compare-table" }, [head, ...bodies]), "Scenarios compared"));
  section.replaceChildren(...children);
}
