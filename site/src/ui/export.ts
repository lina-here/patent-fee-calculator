import { ratesText } from "../engine/currency";
import { codesFor, type Line, type Result } from "../engine/calculate";
import { forProtection } from "../engine/protection";
import { SIZE_LABELS } from "../engine/size";
import type { Dataset, Scenario } from "../engine/types";
import { scenarioName } from "./compare";
import { COUNT_LABELS, KIND_TEXT, ROUTE_TEXT } from "./form";
import {
  type Child,
  noteText,
  currencyCodes,
  currencyTotals,
  element,
  estimateTotal,
  attorneyCoverage,
  excludedCosts,
  flagNote,
  formatAmount,
  LATER_YEARS_NOTE,
  lineNotes,
  missingAuthorities,
  NO_ESTIMATE,
  NO_FEES_FOR_OFFICE,
  notCoveredName,
  officeGroups,
  officeName,
  internationalCodes,
  PRIORITY_LOST_NOTE,
  PRIORITY_RESTORED_NOTE,
  refusalText,
  renewalSummary,
  STAGE_TEXT,
  stageGroups,
  totalsBox,
  totalsStage,
  translationNotes,
} from "./results";
import { attorneyRows } from "./attorney";
import { CALCULATION_DETAILS, summarySentences } from "./summary";
import { COUNT_FIELDS, type FactDefinitions } from "./state";
import { VERSION_TEXT, versionOf } from "./version";

// Exports of every scenario in the comparison: the detailed data (CSV) and a print-only fee calculation. Engine output only:
// amounts as the Result gives them; the display estimate rounded to its currency's minor unit, as on the page.

const COLUMNS = {
  scenario: "Scenario",
  office: "Office",
  stage: "Stage",
  fee: "Fee",
  amount: "Amount",
  currency: "Currency",
  reduction: "Reduction applied",
  source: "Source",
  checked: "Checked on",
  notes: "Notes",
} as const;
type Column = keyof typeof COLUMNS;
const KEYS = Object.keys(COLUMNS) as Column[];
const BOM = "\uFEFF";
const CRLF = "\r\n";
const NOT_COVERED = "Not covered yet";
const NOT_CALCULATED = "Not calculated";
const CSV_TYPE = "text/csv;charset=utf-8"; // format

// RFC 4180: a field holding a comma, quote or line break is quoted, quotes doubled.
export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

// Spreadsheets run a cell starting with = + - @ (spaces before it too), tab or CR as a formula: an apostrophe makes it text.
export function guardFormula(value: string): string {
  return /^(?:[\t\r]| *[=+\-@])/.test(value) ? `'${value}` : value;
}

// Text cells guarded; the amount cell is a number the engine gave (credits negative), never guarded.
const csvRow = (cells: Partial<Record<Column, string>>): string =>
  KEYS.map((key) => {
    const value = cells[key] ?? "";
    return csvField(key === "amount" ? value : guardFormula(value));
  }).join(",");

export const csvFilename = (today: string): string => `patent-fees-${today}.csv`;

const reductionText = (line: Line): string => line.reductions.map((reduction) => reduction.explain).join("; ");

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

// Visitor wording of the display-currency estimate of the whole total; null amount = no estimate.
function estimate(result: Result, data: Dataset): { label: string; amount: number | null; currency: string; rateDate: string } {
  const display = result.totals.display;
  const convertible = currencyCodes(result).filter((currency) => !display?.missing.includes(currency));
  if (!display || convertible.length === 0) return { label: NO_ESTIMATE, amount: null, currency: "", rateDate: "" };
  const basis = display.rate_date
    ? `Estimate in ${display.currency} at ${ratesText(data, display.rate_date, currencyCodes(result))}`
    : `Estimate in ${display.currency} (no rate date)`;
  return {
    label: display.partial ? `${basis} (partial: leaves out ${display.missing.join(", ")})` : basis,
    amount: estimateTotal(display),
    currency: display.currency,
    rateDate: display.rate_date ?? "",
  };
}

const datasetOf = (dataset: Dataset | Dataset[], index: number): Dataset => (Array.isArray(dataset) ? dataset[index] : dataset);
const versionNote = (s: Scenario): string => `Version: ${VERSION_TEXT[versionOf(s)]}`;

// Amount column holds the fee lines and the Total rows: a spreadsheet SUM of it counts each fee twice; sum the rows
// with an Office (the fee lines) or the rows named Total, not both.
// Header, then per scenario, in results-page order: priority-lost note; per office its lines (credits negative, 0
// amounts kept; reductions refused in Notes) and one row per fee left out of the totals (held, no amount); one row per
// office not covered and per PCT role with no covered authority; one total per currency; the display-currency
// estimate; what the totals leave out; later years at today's fees. No due dates. UTF-8 BOM, CRLF line ends. Each
// scenario opens with a notes row naming its version, then the page's calculation details, one sentence per row. scenarios: as calculated (ui/version.ts); dataset: one for all,
// or one per scenario (the data it calculated with).
export function buildCsv(scenarios: Scenario[], results: (Result | null)[], dataset: Dataset | Dataset[], facts: FactDefinitions): string {
  const rows: string[] = [KEYS.map((key) => csvField(COLUMNS[key])).join(",")];
  scenarios.forEach((scenario, index) => {
    const data = forProtection(scenario, datasetOf(dataset, index));
    const label = scenarioName(scenario, index);
    const result = results[index];
    rows.push(csvRow({ scenario: label, notes: versionNote(scenario) }));
    if (!result) {
      rows.push(csvRow({ scenario: label, fee: NOT_CALCULATED }));
      return;
    }
    rows.push(...summarySentences(scenario, data).map((text) => csvRow({ scenario: label, stage: CALCULATION_DETAILS, notes: text })));
    const codes = internationalCodes(data.offices);
    const lineRow = (line: Line) =>
      csvRow({
        scenario: label,
        office: officeName(data, line.office),
        stage: STAGE_TEXT[totalsStage(line, codes)],
        fee: line.name,
        amount: String(line.amount),
        currency: line.currency,
        reduction: reductionText(line),
        source: line.sources[0]?.url ?? "",
        checked: line.checked_on,
        notes: [...lineNotes(line, data), ...line.refused.map((refusal) => refusalText(refusal, line, scenario, facts))].join("; "),
      });
    if (result.flags.some((flag) => flag.flag === "priority_lost")) rows.push(csvRow({ scenario: label, notes: PRIORITY_LOST_NOTE }));
    if (result.flags.some((flag) => flag.flag === "priority_restored")) rows.push(csvRow({ scenario: label, notes: PRIORITY_RESTORED_NOTE }));
    const groups = officeGroups(result, codesFor(scenario, data));
    for (const group of groups) {
      rows.push(...group.lines.map(lineRow));
      for (const flag of group.notes) {
        const record = data.files[group.code]?.fees.find((fee) => fee.id === flag.fee_id);
        rows.push(
          csvRow({
            scenario: label,
            office: officeName(data, group.code),
            stage: record ? STAGE_TEXT[codes.has(group.code) ? "international" : record.stage] : "",
            fee: record?.name ?? flag.fee_id ?? "",
            notes: capitalised(flagNote(flag)),
          }),
        );
      }
    }
    const grouped = groups.flatMap((group) => group.lines);
    rows.push(...result.lines.filter((line) => !grouped.includes(line)).map(lineRow));
    for (const code of result.not_covered) rows.push(csvRow({ scenario: label, office: notCoveredName(data, code).name, fee: NOT_COVERED }));
    for (const text of missingAuthorities(scenario)) rows.push(csvRow({ scenario: label, office: text, fee: NOT_COVERED }));
    // fees are listed once, as per-fee rows above (each with its category in Stage, international fees as
    // "International phase"): no office or category rows, so the only sum is the Total per currency
    for (const [currency, total] of currencyTotals(result)) rows.push(csvRow({ scenario: label, fee: "Total", amount: String(total), currency }));
    const shown = estimate(result, data);
    rows.push(
      csvRow({
        scenario: label,
        fee: shown.label,
        amount: shown.amount === null ? "" : String(shown.amount),
        currency: shown.currency,
        checked: shown.rateDate,
      }),
    );
    for (const { amount, ...row } of attorneyRows(result, data, scenario)) {
      rows.push(csvRow({ scenario: label, ...row, amount: amount === undefined ? "" : String(amount) }));
    }
    rows.push(csvRow({ scenario: label, notes: excludedCosts(attorneyCoverage(result, data, scenario)) }));
    rows.push(csvRow({ scenario: label, notes: LATER_YEARS_NOTE }));
  });
  return BOM + rows.join(CRLF) + CRLF;
}

// The previous file's address is released at the next export: revoking at once can cancel a download that starts late.
let lastDownload: string | null = null;

export function downloadCsv(
  scenarios: Scenario[],
  results: (Result | null)[],
  data: Dataset | Dataset[],
  facts: FactDefinitions,
  today: string,
): void {
  if (lastDownload) URL.revokeObjectURL(lastDownload);
  const url = URL.createObjectURL(new Blob([buildCsv(scenarios, results, data, facts)], { type: CSV_TYPE }));
  lastDownload = url;
  const link = element("a", { href: url, download: csvFilename(today) });
  document.body.append(link);
  link.click();
  link.remove();
}

const EXPORT_NOTE_ID = "export-note";

// The two export buttons shown after the totals; disabledReason: both disabled, the reason shown and linked to them.
export function exportActions(onCsv: () => void, onPrint: () => void, disabledReason?: string): HTMLElement {
  const csv = element("button", { type: "button", id: "download-csv", textContent: "Download CSV (opens in Excel)" });
  csv.addEventListener("click", onCsv);
  const print = element("button", { type: "button", id: "print-button", textContent: "Print" });
  print.addEventListener("click", onPrint);
  const box = element("div", { className: "export-actions" }, [csv, print]);
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Exports");
  if (disabledReason) {
    for (const button of [csv, print]) {
      button.disabled = true;
      button.setAttribute("aria-describedby", EXPORT_NOTE_ID);
    }
    box.append(element("p", { id: EXPORT_NOTE_ID, className: "export-note", textContent: disabledReason }));
  }
  return box;
}

const pageText = (id: string): string => (document.getElementById(id)?.textContent ?? "").replace(/\s+/g, " ").trim();

// Disclaimer of the printed fee calculation: the page's disclaimer, then the preparation notice while it shows.
export function disclaimerText(): string {
  const notice = document.getElementById("preparation-notice");
  return [pageText("disclaimer"), notice && !notice.hidden ? pageText("preparation-notice") : ""].filter(Boolean).join(" ");
}

const NOT_ANSWERED = "not answered";

function inputsSummary(scenario: Scenario, data: Dataset): HTMLElement {
  const offices = codesFor(scenario, data).map((code) => officeName(data, code));
  const applicants = scenario.applicants.map(
    (applicant) =>
      `${KIND_TEXT[applicant.kind] ?? applicant.kind}${applicant.size ? `, ${SIZE_LABELS[applicant.size]}` : ""} (nationality ${applicant.nationality || NOT_ANSWERED}, residence ${applicant.residence || NOT_ANSWERED})`,
  );
  const counts = COUNT_FIELDS.map((field) => `${COUNT_LABELS[field]}: ${scenario.counts[field] ?? 0}`);
  const entries: [string, string][] = [
    ["Version", VERSION_TEXT[versionOf(scenario)]],
    ["Protection", scenario.protection === "utility_model" ? "Utility model" : "Patent"],
    ["Route", ROUTE_TEXT[scenario.route] ?? scenario.route],
    ["Priority date", scenario.priority_date],
  ];
  if (scenario.route === "pct") {
    entries.push(
      ["International filing date", scenario.intl_filing_date ?? "end of the priority period"],
      ["Chapter II", scenario.chapter2 ? "Yes" : "No"],
    );
  }
  entries.push(
    ["Offices", offices.join(", ") || "None"],
    ...(data.settings.applicant_discounts && versionOf(scenario) === "advanced" ? [["Applicants", applicants.join("; ") || "None"] as [string, string]] : []),
    ["Counts", versionOf(scenario) === "advanced" ? counts.join("; ") : "Office defaults"],
    ["Renewal fees", scenario.include_renewals === false ? "Not included" : `Included, for ${scenario.years_budgeted} years`],
    ["Display currency", scenario.display_currency],
  );
  return element("section", { className: "print-inputs" }, [
    element("h3", { textContent: "Inputs" }),
    element("dl", {}, entries.flatMap(([term, value]) => [element("dt", { textContent: term }), element("dd", { textContent: value })])),
  ]);
}

function printRow(line: Line, scenario: Scenario, data: Dataset, facts: FactDefinitions): HTMLTableRowElement {
  const reductions = [
    ...line.reductions.map((reduction) => reduction.explain),
    ...line.refused.map((refusal) => refusalText(refusal, line, scenario, facts)),
  ];
  const amount = element("td", { className: "amount", textContent: formatAmount(line.amount, line.currency) });
  amount.dataset.amount = String(line.amount);
  const row = element("tr", {}, [
    element("th", { scope: "row" }, [line.name, ...lineNotes(line, data).map((note) => element("span", { className: "line-note", textContent: note }))]),
    amount,
    element("td", { textContent: reductions.join("; ") }),
  ]);
  row.dataset.fee = line.fee_id;
  return row;
}

const PRINT_COLUMNS = ["Fee", "Amount", "Reduction"]; // format

// Stage headings as on screen; renewal fees: the summary row, then every year's row (expanded on paper).
function officeTable(lines: Line[], scenario: Scenario, data: Dataset, facts: FactDefinitions): HTMLTableElement {
  const head = PRINT_COLUMNS.map((label) => element("th", { scope: "col", textContent: label }));
  const bodies = stageGroups(lines).map((group) => {
    const heading = element("tr", { className: "stage-heading" }, [
      element("th", { scope: "rowgroup", colSpan: PRINT_COLUMNS.length, textContent: group.heading }),
    ]);
    const rows = group.lines.map((line) => printRow(line, scenario, data, facts));
    if (group.stage === "renewal") {
      const summary = renewalSummary(group.lines, data);
      // total in the label, Amount cell empty: the per-year rows carry the amounts, so a column sum is not doubled
      const total = summary.totals.map(([currency, amount]) => formatAmount(amount, currency)).join("; ");
      const summaryRow = element("tr", { className: "renewal-summary" }, [
        element("th", { scope: "row", textContent: `${summary.label} (total ${total})` }),
        element("td"),
        element("td"),
      ]);
      for (const row of rows) row.classList.add("renewal-year");
      rows.unshift(summaryRow);
    }
    const body = element("tbody", {}, [heading, ...rows]);
    body.dataset.stage = group.stage;
    return body;
  });
  return element("table", { className: "print-table" }, [element("thead", {}, [element("tr", {}, head)]), ...bodies]);
}

function officesSection(result: Result, scenario: Scenario, data: Dataset, facts: FactDefinitions): HTMLElement[] {
  const sections: HTMLElement[] = officeGroups(result, codesFor(scenario, data)).map((group) => {
    const section = element("section", { className: "print-office" }, [element("h3", { textContent: officeName(data, group.code) })]);
    section.dataset.office = group.code;
    section.append(
      group.lines.length > 0
        ? officeTable(group.lines, scenario, data, facts)
        : element("p", { textContent: NO_FEES_FOR_OFFICE }),
    );
    if (group.notes.length > 0) {
      section.append(
        element("ul", { className: "office-notes" }, group.notes.map((flag) => element("li", { textContent: noteText(flag, data) }))),
      );
    }
    return section;
  });
  const missing = missingAuthorities(scenario);
  if (result.not_covered.length > 0 || missing.length > 0) {
    const names = [...result.not_covered.map((code) => notCoveredName(data, code).name), ...missing];
    sections.push(element("p", { className: "print-not-covered", textContent: `Not covered yet, not in the totals: ${names.join(", ")}.` }));
  }
  return sections;
}

function assumptionsList(result: Result, scenario: Scenario, data: Dataset): HTMLElement | null {
  const items: string[] = [];
  if (result.flags.some((flag) => flag.flag === "priority_lost")) items.push(PRIORITY_LOST_NOTE);
  if (result.flags.some((flag) => flag.flag === "priority_restored")) items.push(PRIORITY_RESTORED_NOTE);
  for (const group of officeGroups(result, codesFor(scenario, data))) {
    const name = officeName(data, group.code);
    const office = data.offices.find((o) => o.code === group.code);
    const texts = [...(data.files[group.code]?.assumptions ?? []), ...(office ? translationNotes(office) : [])];
    for (const text of texts) items.push(`${name}: ${text}`);
  }
  if (items.length === 0) return null;
  return element("section", { className: "print-assumptions" }, [
    element("h3", { textContent: "Assumptions" }),
    element("ul", {}, items.map((text) => element("li", { textContent: text }))),
  ]);
}

// Every source of every line with its full citation (audit copy: the screen shows a short link), once per office,
// citation and address; the address printed in full. Many fees share one address: keyed on the citation too.
function sourcesList(result: Result, data: Dataset): HTMLElement | null {
  const seen = new Set<string>();
  const items: HTMLLIElement[] = [];
  for (const line of result.lines) {
    for (const source of line.sources) {
      const text = `${officeName(data, line.office)}, ${source.part}: ${source.url}`;
      if (seen.has(text)) continue;
      seen.add(text);
      items.push(element("li", { textContent: text }));
    }
  }
  if (items.length === 0) return null;
  return element("section", { className: "print-sources" }, [element("h3", { textContent: "Sources" }), element("ul", {}, items)]);
}

// Print-only fee calculation, one part per scenario; hidden on screen (css/base.css), shown by css/print.css.
export function renderPrintBudget(
  section: HTMLElement,
  scenarios: Scenario[],
  results: (Result | null)[],
  dataset: Dataset | Dataset[],
  facts: FactDefinitions,
  today: string,
  full: Dataset = datasetOf(dataset, 0),
): void {
  const disclaimer = disclaimerText();
  const parts = scenarios.map((scenario, index) => {
    const data = forProtection(scenario, datasetOf(dataset, index));
    const result = results[index];
    const children: Child[] = [element("h2", { textContent: `Fee calculation: ${scenarioName(scenario, index)}` })];
    children.push(inputsSummary(scenario, data));
    if (result) {
      const totals = totalsBox(result, data, scenario, facts, forProtection(scenario, full));
      for (const sources of totals.querySelectorAll<HTMLDetailsElement>(".attorney-sources")) sources.open = true; // paper: nothing to click
      children.push(totals, ...officesSection(result, scenario, data, facts));
      const assumptions = assumptionsList(result, scenario, data);
      if (assumptions) children.push(assumptions);
      const sources = sourcesList(result, data);
      if (sources) children.push(sources);
    } else {
      children.push(element("p", { textContent: "This scenario could not be calculated." }));
    }
    children.push(
      element("p", { className: "print-disclaimer", textContent: disclaimer }),
      element("p", { className: "print-generated", textContent: `Generated on ${today}` }),
    );
    return element("article", { className: "print-scenario" }, children);
  });
  section.replaceChildren(...parts);
}
