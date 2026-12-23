import { attorneyEstimate, isComplete } from "../engine/attorney";
import { attorneyBox, attorneyHeadline } from "./attorney";
import { countriesBox } from "./countryBars";
import { isRose, simplifyResults } from "./preview";
import { codesFor, type Flag, type Line, type Result } from "../engine/calculate";
import { convert, ratesText } from "../engine/currency";
import { add, exact, type Fraction, subtract, toNumber } from "../engine/rounding";
import { NEVER_ASKED, SIZE_FACTS } from "../engine/size";
import type { Refusal } from "../engine/reductions";
import { europeanPatentCovered, takesEuropeanDates } from "../engine/states";
import type { Dataset, FeeRecord, Office, Scenario } from "../engine/types";
import type { FactDefinitions } from "./state";
import { CALCULATION_DETAILS, listText, scenarioSummary } from "./summary";
import { ADVANCED, readsApplicant, versionOf } from "./version";

// Results view: totals, offices not covered, one section per office (fee lines by stage, renewal summary, notes,
// assumptions). No due dates shown (spec, Lina's decisions 2026-12-12): the engine keeps them internally.
// Shows engine output only: no fee is computed here. Data strings go in as text, never as markup.

const HEADING = "Estimated fees";
const NOTHING_TO_SHOW = "No fees to show for this scenario yet.";
export const PRIORITY_LOST_NOTE = "Priority claim lost: dates count from the international filing date.";
export const PRIORITY_RESTORED_NOTE =
  "Filed after the priority year: restoration of priority is assumed granted and recognised; its fee is not included.";
// Line order inside an office: stage subheadings in this order (renewal fees last, as one summary row), then due date.
export const STAGE_ORDER: FeeRecord["stage"][] = [
  "international",
  "filing",
  "entry",
  "search",
  "examination",
  "grant",
  "validation",
  "extension",
  "other",
  "renewal",
];
// Visitor heading of each stage: fee tables, compare rows, CSV Stage column.
export const STAGE_TEXT: Record<FeeRecord["stage"], string> = {
  international: "International phase",
  filing: "Filing",
  entry: "National or regional entry",
  search: "Search",
  examination: "Examination",
  grant: "Grant",
  renewal: "Renewal fees",
  validation: "Validation",
  extension: "Extension",
  other: "Other fees",
};

// Office notes for flags without a line, by flag.
const NOTE_TEXT: Record<"held" | "no_amount", string> = {
  held: "left out of the totals (not confirmed for this scenario).",
  no_amount: "no published amount, left out of the totals.",
};
export const NO_ESTIMATE = "No estimate: none of these currencies has an exchange rate.";
const EUROPEAN_PATENT_NOT_COVERED = "the European patent itself is not covered";
const TRANSLATION_COSTS_NOTE = "Translation costs are not included.";
// What every total leaves out (spec Outputs): one list, shown as the included box (screen, print) and as the CSV
// notes row EXCLUDED_COSTS.
export const INCLUDED_COSTS = ["Official fees of the offices listed, from their published fee schedules"];
export const NOT_INCLUDED_COSTS = [
  "Attorney and agent fees",
  "Translation costs",
  "Late fees",
  "Office action costs",
  "Bank and payment charges",
  "Currency conversion costs",
];
// With attorney fees added: what the range leaves out instead of the whole cost. unpriced: some work has no price.
export const notIncluded = (attorney?: { unpriced: boolean }): string[] =>
  !attorney ? NOT_INCLUDED_COSTS : NOT_INCLUDED_COSTS.flatMap((item) =>
    item === "Attorney and agent fees" ? (attorney.unpriced ? ["Attorney and agent fees where no price was found"] : [])
      : item === "Office action costs" ? ["Office action costs beyond one reply"] : [item]);
const leftOutList = (attorney?: { unpriced: boolean }): string[] => notIncluded(attorney).map((item) => item.charAt(0).toLowerCase() + item.slice(1));
export const excludedCosts = (attorney?: { unpriced: boolean }): string =>
  `${attorney ? "Official fees, with attorney and agent fees listed apart" : "Official fees only"}. Not included: ${leftOutList(attorney).join(", ")}.`;
// Advanced, under the itemized fees. Agent fees have their own sentence: they can be added in the form, but only where a
// price is published. Utility models have no agent fees to add: listed with the rest.
export function leftOutNote(scenario: Scenario, attorney?: { unpriced: boolean }): string {
  const optional = scenario.protection !== "utility_model";
  const agents = !optional ? ""
    : !scenario.attorney ? "Attorney and agent fees are not in this total. You can add them on the left, but the estimate is incomplete: not every office has published prices. "
      : !attorney || attorney.unpriced ? "Attorney and agent fees are incomplete: some work has no published price. "
        : "Attorney and agent fees are an estimate, shown apart from the official fees. ";
  const rest = leftOutList(attorney).filter((item) => !optional || !item.startsWith("attorney and agent fees"));
  return `${agents}Not considered in the calculation: ${new Intl.ListFormat("en").format(rest)}.`;
}
// undefined: attorney fees not added, or nothing priced (then they are simply not included)
export function attorneyCoverage(result: Result, data: Dataset, scenario: Scenario): { unpriced: boolean } | undefined {
  const estimate = attorneyEstimate(scenario, data, result.lines);
  return estimate?.total ? { unpriced: !isComplete(estimate) } : undefined;
}
// Under the totals, in print and as a CSV notes row: later years priced at today's amounts (engine holds them flat).
export const LATER_YEARS_NOTE = "Amounts for later years assume today's published fees.";
export const NO_FEES_FOR_OFFICE = "No fees for this office with these choices.";
const NOT_IN_TOTALS = "These are not in the totals.";
const GUIDE_LINKS = "Each name links to its page in the Guide.";
const INTL_BEFORE_PRIORITY = /before the priority date/; // engine scenarioDates RangeError text

export type Child = Node | string;

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

const WHOLE = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
const DECIMAL = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); // format

// "1,234 EUR", "1,234.50 EUR"; negative (credit) -> "- 1,234 EUR". Code after the amount, no symbols.
export function formatAmount(amount: number, currency: string): string {
  const size = Math.abs(amount);
  const digits = Number.isInteger(size) ? WHOLE.format(size) : DECIMAL.format(size);
  return `${amount < 0 ? "- " : ""}${digits} ${currency}`;
}

// PCT roles with no covered authority for this choice (normalise found none): their fees are in no line and in no
// not_covered entry, so they are listed beside the offices not covered, out of the totals.
export function missingAuthorities(s: Pick<Scenario, "route" | "ro" | "isa" | "ipea" | "chapter2">): string[] {
  if (s.route !== "pct") return [];
  const missing: string[] = [];
  if (!s.ro) missing.push("Receiving Office: no covered office for this choice");
  if (!s.isa) missing.push("International search: no covered authority for this choice");
  if (s.chapter2 && !s.ipea) missing.push("International preliminary examination: no covered authority for this choice");
  return missing;
}

const MINOR_DIGITS_UNKNOWN = 2; // format: digits shown for a code the browser does not know
const DECIMAL_BASE = 10; // format
const BINARY_NOISE = 1e-9; // format: lifts x.4999999 (binary for x.5) to x.5 before rounding

// Digits after the decimal point of a currency (ISO 4217 minor unit, from the browser's currency data: currencies.json
// lists codes only).
function minorUnit(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? MINOR_DIGITS_UNKNOWN;
  } catch {
    return MINOR_DIGITS_UNKNOWN;
  }
}

const roundTo = (amount: number, digits: number): number => {
  const scale = DECIMAL_BASE ** digits;
  const rounded = Math.round(Math.abs(amount) * scale + BINARY_NOISE) / scale; // half away from zero
  return amount < 0 ? -rounded : rounded;
};

// Display-currency estimate: the engine's two parts added, rounded once to the currency's minor unit; screen, compare
// and CSV all use it.
export function estimateTotal(display: NonNullable<Result["totals"]["display"]>): number {
  return roundTo(toNumber(add(exact(display.within), exact(display.projected))), minorUnit(display.currency));
}

function rateNote(display: NonNullable<Result["totals"]["display"]>, data: Dataset, currencies: string[]): string {
  return display.rate_date ? `at ${ratesText(data, display.rate_date, currencies)}` : "(no rate date)";
}

export function partialNote(missing: string[]): string {
  const verbs = missing.length === 1 ? "has no exchange rate and is" : "have no exchange rate and are";
  return `Partial: ${missing.join(", ")} ${verbs} left out of this estimate.`;
}

// Currency order of every table and list: code order.
export function currencyCodes(result: Result): string[] {
  return Object.keys(result.totals.by_currency).sort();
}

// Per currency (currencyCodes order): within + projected, summed exactly.
export function currencyTotals(result: Result): [string, number][] {
  return currencyCodes(result).map((currency) => {
    const total = result.totals.by_currency[currency];
    return [currency, toNumber(add(exact(total.within), exact(total.projected)))];
  });
}

// Not-covered entry: office name and Guide page; a code missing from offices.json is named as such. A validation
// state or the Unitary Patent while the European patent is not covered: reason given (its own gate may be approved).
export function notCoveredName(
  data: Pick<Dataset, "offices" | "files">,
  code: string,
): { name: string; url?: string; reason?: string } {
  const office = data.offices.find((o) => o.code === code);
  if (!office) return { name: `an office not in the data (${code})` };
  const entry: { name: string; url?: string; reason?: string } = { name: office.name, url: office.guide_url };
  if (takesEuropeanDates(office) && !europeanPatentCovered(data)) entry.reason = EUROPEAN_PATENT_NOT_COVERED;
  return entry;
}

// Validation state: its translation requirement, and that translation costs are left out of the totals.
export function translationNotes(office: Office): string[] {
  if (office.kind !== "validation_state" || !office.translation) return [];
  return [`Translation: ${office.translation.text}`, TRANSLATION_COSTS_NOTE];
}

const firstSentence = (text: string): string => text.split(/(?<=\.)\s/)[0].replace(/\.$/, "");

// Visitor label of a fact: facts.json label; the three company size numbers are asked as one "company size".
const SIZE_LABEL = "company size";
const factLabel = (fact: string | undefined, facts: FactDefinitions): string =>
  (SIZE_FACTS as readonly string[]).includes(fact ?? "") ? SIZE_LABEL : (facts[fact as string]?.label ?? "a remaining question");

// Visitor wording of an engine refusal: facts by their facts.json label, applicants by name, never keys or ids.
export function refusalText(
  refusal: Refusal,
  line: Pick<Line, "reductions">,
  scenario: Pick<Scenario, "applicants">,
  facts: FactDefinitions,
): string {
  const who = (index: number | undefined) =>
    index === undefined ? undefined : (scenario.applicants[index]?.name ?? `applicant ${index + 1}`);
  const applicant = who(refusal.applicant);
  switch (refusal.reason) {
    case "missing_fact": {
      if (!refusal.fact) return "Not applied: add the applicants";
      const label = factLabel(refusal.fact, facts);
      return `Not applied: answer '${label}'${applicant ? ` for ${applicant}` : ""}`;
    }
    case "not_eligible":
      return applicant ? `Not applied: ${applicant} does not qualify` : "Not applied: this scenario does not qualify";
    case "competes": {
      const other = line.reductions.find((r) => r.id === refusal.other);
      return other
        ? `Not applied: a larger reduction applies (${firstSentence(other.explain)})`
        : "Not applied: a larger reduction applies";
    }
    case "offset_withheld":
      return "Not applied: a reduction on the fee this credit is based on already applies";
    default:
      return "Not applied: a problem in the fee data";
  }
}

// Applicant questions: on screen gathered into one note under Applicants, not repeated per line (CSV and print keep
// the per-line refusalText: audit copy).
const APPLICANT_FACT = "applicant.";
export const DEPENDS_ON_APPLICANTS = "Depends on the applicant questions";

const isApplicantQuestion = (refusal: Refusal): boolean =>
  refusal.reason === "missing_fact" && refusal.fact !== undefined && refusal.fact.startsWith(APPLICANT_FACT);

// Refusals shown on a screen line: every one but the applicant questions.
export const shownRefusals = (line: Pick<Line, "refused">): Refusal[] => line.refused.filter((r) => !isApplicantQuestion(r));

// A credit at 0 because an applicant question is unanswered: the line keeps a short pointer to the note.
export const dependsOnApplicants = (line: Pick<Line, "credit" | "amount" | "refused">): boolean =>
  line.credit === true && line.amount === 0 && line.refused.some(isApplicantQuestion);

// Unanswered applicant questions in lines' order: facts.json labels, deduplicated; each names its applicant when
// there are several.
export function applicantQuestions(
  lines: Pick<Line, "refused">[],
  scenario: Pick<Scenario, "applicants">,
  facts: FactDefinitions,
): string[] {
  const labels = new Set<string>();
  for (const refusal of lines.flatMap((line) => line.refused).filter(isApplicantQuestion)) {
    if (NEVER_ASKED.includes(refusal.fact ?? "")) continue; // not a question here: the office's rule is listed instead
    const label = factLabel(refusal.fact, facts);
    const index = refusal.applicant;
    const who = index === undefined ? undefined : (scenario.applicants[index]?.name ?? `applicant ${index + 1}`);
    labels.add(scenario.applicants.length > 1 && who ? `${label} (${who})` : label);
  }
  return [...labels];
}

export const applicantQuestionsText = (labels: string[]): string =>
  `Some reductions depend on the applicants. Answer these questions to see whether they apply: ${labels.join(", ")}.`;

export interface OfficeGroup {
  code: string;
  lines: Line[]; // stage order, then due date
  notes: Flag[]; // flags without a line: held, no_amount
}

// Offices in `codes` order (scenario order), not-covered ones left out.
export function officeGroups(result: Result, codes: string[]): OfficeGroup[] {
  const stageIndex = (line: Line) => STAGE_ORDER.indexOf(line.stage);
  return codes
    .filter((code) => !result.not_covered.includes(code))
    .map((code) => ({
      code,
      lines: result.lines
        .filter((line) => line.office === code)
        .sort((a, b) => stageIndex(a) - stageIndex(b) || (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)),
      notes: result.flags.filter((flag) => flag.office === code && (flag.flag === "held" || flag.flag === "no_amount")),
    }));
}

export const officeName = (data: Pick<Dataset, "offices">, code: string): string => data.offices.find((o) => o.code === code)?.name ?? code;

export interface StageGroup {
  stage: FeeRecord["stage"];
  heading: string;
  lines: Line[];
}

// An office's lines (officeGroups order) under stage headings, STAGE_ORDER; only stages with lines.
export function stageGroups(lines: Line[]): StageGroup[] {
  return STAGE_ORDER.map((stage) => ({ stage, heading: STAGE_TEXT[stage], lines: lines.filter((line) => line.stage === stage) })).filter(
    (group) => group.lines.length > 0,
  );
}

const sumExact = (amounts: number[]): number => toNumber(amounts.reduce((total, amount) => add(total, exact(amount)), exact(0)));

// One office's renewal lines as one row: years from the records' renewal_year (every line needs one), else the
// number of payments; amounts summed exactly per currency, code order.
export function renewalSummary(lines: Line[], data: Pick<Dataset, "files">): { label: string; totals: [string, number][] } {
  const years = lines.map((line) => {
    const due = data.files[line.office]?.fees.find((record) => record.id === line.fee_id)?.due;
    return due && "renewal_year" in due ? due.renewal_year : undefined;
  });
  let label = `Renewal fees (${lines.length} payment${lines.length === 1 ? "" : "s"})`;
  if (years.length > 0 && years.every((year) => year !== undefined)) {
    const first = Math.min(...(years as number[]));
    const last = Math.max(...(years as number[]));
    label = first === last ? `Renewal fees, year ${first}` : `Renewal fees, years ${first} to ${last}`;
  }
  const currencies = [...new Set(lines.map((line) => line.currency))].sort();
  const totals = currencies.map(
    (currency) => [currency, sumExact(lines.filter((line) => line.currency === currency).map((line) => line.amount))] as [string, number],
  );
  return { label, totals };
}

function heading(): HTMLElement {
  return element("h2", { textContent: HEADING });
}

// One line for the live region: the totals per currency, read out once input settles.
export function summaryLine(result: Result): string {
  const totals = currencyTotals(result).map(([currency, total]) => formatAmount(total, currency));
  return totals.length > 0 ? `Estimated fees: ${totals.join("; ")}.` : NOTHING_TO_SHOW;
}

// Plain reason for an error the engine threw: dates beyond the calendar (RangeError) or a defect in the fee data.
export function calculationProblem(error: unknown): string {
  const reason = !(error instanceof RangeError)
    ? "the fee data for this choice has a problem"
    : INTL_BEFORE_PRIORITY.test(error.message)
      ? "the international filing date is before the priority date"
      : "a date falls outside the range the calculator can count; check the dates and the number of renewal years";
  return `This scenario could not be calculated: ${reason}.`;
}

// actions: shown under the message (export buttons, disabled).
export function renderProblem(message: string, actions?: Node): void {
  const section = document.getElementById("results");
  if (!section) return;
  updateApplicantQuestions([]);
  section.replaceChildren(heading(), element("p", { className: "results-problem", textContent: message }));
  if (actions) section.append(actions);
}

// Scrolls sideways inside its own box on narrow screens; the page never does.
export function scrollingTable(table: HTMLTableElement, label: string): HTMLDivElement {
  if (!table.caption) table.prepend(element("caption", { className: "visually-hidden", textContent: label })); // a visible caption names the table
  const box = element("div", { className: "table-scroll", tabIndex: 0 }, [table]);
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", label);
  return box;
}

// amountColumns: indexes of right-aligned amount columns.
function headerRow(labels: string[], amountColumns: number[] = []): HTMLTableSectionElement {
  const cell = (label: string, index: number) =>
    element("th", { scope: "col", textContent: label, className: amountColumns.includes(index) ? "amount" : "" });
  return element("thead", {}, [element("tr", {}, labels.map(cell))]);
}

function amountCell(amount: number, currency: string): HTMLTableCellElement {
  const cell = element("td", { className: "amount", textContent: formatAmount(amount, currency) });
  cell.dataset.currency = currency;
  cell.dataset.amount = String(amount);
  return cell;
}

// Sums of some lines are rounded once at the end, the Total row once (as the page always did): never round the sum of
// rounded rows. Each office row and each item is rounded alone, so the estimate column can differ from the Total
// estimate by a minor unit; the amounts per currency are exact and always add up.
export interface CategoryRow {
  stage: FeeRecord["stage"];
  heading: string;
  amounts: Record<string, number>;
  estimate: number | null;
}

// Sums of some lines: per currency (exact) and, with a display currency, the converted estimate.
function lineSums(result: Result, lines: Line[], rates: Dataset["rates"]): Pick<CategoryRow, "amounts" | "estimate"> {
  const display = result.totals.display;
  const amounts: Record<string, number> = {};
  for (const currency of currencyCodes(result)) {
    const own = lines.filter((line) => line.currency === currency);
    if (own.length > 0) amounts[currency] = sumExact(own.map((line) => line.amount));
  }
  let estimate: number | null = null;
  if (display) {
    const converted = lines.map((line) => convert(line.amount, line.currency, display.currency, rates));
    if (converted.some((amount) => amount !== null)) {
      const sum = converted.reduce<Fraction>((total, amount) => (amount === null ? total : add(total, exact(amount))), exact(0));
      estimate = roundTo(toNumber(sum), minorUnit(display.currency));
    }
  }
  return { amounts, estimate };
}

// International phase = the international stage plus every fee of an international authority (receiving Office,
// search and preliminary examination authorities, IB), whatever its stage: those are never national fees.
export function internationalCodes(offices: Pick<Office, "code" | "kind">[] = []): Set<string> {
  return new Set(offices.filter((office) => office.kind === "international_authority").map((office) => office.code));
}
export const isInternationalLine = (line: Line, codes: Set<string>): boolean => line.stage === "international" || codes.has(line.office);
export const totalsStage = (line: Line, codes: Set<string>): FeeRecord["stage"] => (isInternationalLine(line, codes) ? "international" : line.stage);

const SAME_CURRENCY_NOTE = "in official amounts, no currency conversion.";

const DETAIL_NOTE = "Every fee, with its official name and source, is listed by office below and in the CSV download, which opens in Excel.";

export const INTERNATIONAL_PHASE = "International phase";

export interface OfficeRow {
  code: string | null; // null = the international phase (all international-stage lines)
  heading: string;
  amounts: Record<string, number>;
  estimate: number | null;
}

export interface OfficeLines extends Pick<OfficeRow, "code" | "heading"> { lines: Line[] }

// The lines behind each row of Fees by office: the international phase first (when it has lines), then each office in scenario order with its
// other lines; offices without lines left out. Every line is in exactly one row, so the rows add up to the totals.
export function officeLines(result: Result, data: Dataset, scenario: Scenario): OfficeLines[] {
  const rows: OfficeLines[] = [];
  const codes = internationalCodes(data.offices);
  const international = result.lines.filter((line) => isInternationalLine(line, codes));
  if (international.length > 0) rows.push({ code: null, heading: INTERNATIONAL_PHASE, lines: international });
  for (const group of officeGroups(result, codesFor(scenario, data))) {
    const lines = group.lines.filter((line) => !isInternationalLine(line, codes));
    if (lines.length > 0) rows.push({ code: group.code, heading: officeName(data, group.code), lines });
  }
  // a national line whose office is outside the scenario's offices still counts in the totals: its own row
  const placed = new Set(rows.flatMap((row) => row.lines));
  for (const code of new Set(result.lines.filter((line) => !placed.has(line)).map((line) => line.office))) {
    const lines = result.lines.filter((line) => !placed.has(line) && line.office === code);
    rows.push({ code, heading: officeName(data, code), lines });
  }
  return rows;
}

export const officeRows = (result: Result, data: Dataset, scenario: Scenario): OfficeRow[] =>
  officeLines(result, data, scenario).map(({ code, heading, lines }) => ({ code, heading, ...lineSums(result, lines, data.rates) }));

// No estimate for the row (no rate): an empty cell, no filler.
// Total cell of Fees by office: one line per currency, each with its data-currency and data-amount.
function totalCell(amounts: [string, number][]): HTMLTableCellElement {
  const cell = element("td", { className: "amount total-cell" });
  for (const [currency, amount] of amounts) {
    const part = element("span", { className: "total-part", textContent: formatAmount(amount, currency) });
    part.dataset.currency = currency;
    part.dataset.amount = String(amount);
    cell.append(part);
  }
  return cell;
}

function estimateCell(amount: number | null, currency: string): HTMLTableCellElement {
  if (amount === null) return element("td", { className: "amount category-none" });
  const cell = element("td", { className: "amount estimate-cell", textContent: formatAmount(amount, currency) });
  cell.dataset.amount = String(amount);
  cell.dataset.currency = currency;
  return cell;
}

// PCT route, a national or regional office: its phase entry time limit in months (data timing.entry_months; the
// extended limit when chosen). No date.
export function entryNote(code: string | null, data: Pick<Dataset, "offices" | "files">, scenario: Scenario): string | null {
  if (scenario.route !== "pct" || code === null) return null;
  const timing = data.files[code]?.timing;
  const office = data.offices.find((entry) => entry.code === code);
  if (!timing || !office || (office.kind !== "national" && office.kind !== "regional")) return null;
  const months = scenario.entry_extended[code] && timing.entry_months_extended ? timing.entry_months_extended : timing.entry_months;
  if (months === undefined) return null;
  return `${office.kind === "regional" ? "Regional" : "National"} phase entry: ${months} months from the priority date`;
}

// Short name of a reduction: its explain text's first sentence up to the first citation, colon, comma or condition.
const REDUCTION_NAME_END = /\s\((?![a-z]+\))|:|,\s|;|\s(?:when|whose|where|on a)\s/;
// Data name first (Reduction.name).
export function reductionName(reduction: { explain: string; name?: string }): string {
  if (reduction.name) return reduction.name;
  const sentence = firstSentence(reduction.explain);
  const end = REDUCTION_NAME_END.exec(sentence);
  const name = (end ? sentence.slice(0, end.index) : sentence).trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export const CREDITS_LISTED = "Refunds and offsets are listed as their own fees.";
export const BASIC_REDUCTIONS_NOTE = "Basic shows standard fees. Switch to Advanced to check these reductions.";
export const ANSWER_APPLICANTS = "answer the applicant questions to check";
export const ADVANCED_CHECKS = "Advanced checks this";
const NOT_ELIGIBLE = "conditions not met";
const SHORT_WHY = 40; // unit: longest data "why" shown as is

export type ReductionState = "applied" | "unanswered" | "not_applied" | "advanced";

export interface ReductionItem {
  office: string; // office name
  name: string; // reduction name(s)
  state: ReductionState;
  text: string; // status as shown
  currency?: string; // applied only
  amount?: number; // applied only: saving, exact
}

// Visitor text of a refusal that left a reduction unapplied; "unanswered" when a question is open.
function notApplied(refusal: Refusal, facts: FactDefinitions): Pick<ReductionItem, "state" | "text"> {
  if (refusal.reason === "missing_fact") {
    const own = refusal.fact === undefined || refusal.fact.startsWith(APPLICANT_FACT);
    return { state: "unanswered", text: own ? ANSWER_APPLICANTS : `answer '${factLabel(refusal.fact, facts)}' to check` };
  }
  const why = refusal.reason === "competes" ? "a larger reduction applies" : refusal.why.length <= SHORT_WHY ? refusal.why : NOT_ELIGIBLE;
  return { state: "not_applied", text: `not applied: ${why}` };
}

// Per office with fee lines in the result, every reduction of its file that has a fee here and its state: applied (saving =
// base_amount - amount of the non-credit lines, exact; reductions sharing a line count together: the saving is not split),
// a question unanswered, not eligible, or (Basic) applicant-dependent and left to Advanced. full: the data with every
// reduction; the result may have been calculated on a standard view of it.
export function reductionItems(result: Result, full: Dataset, scenario: Scenario, facts: FactDefinitions): ReductionItem[] {
  const basic = versionOf(scenario) !== ADVANCED;
  const items: ReductionItem[] = [];
  for (const code of [...new Set(result.lines.map((line) => line.office))]) {
    const file = full.files[code];
    if (!file) continue;
    const office = officeName(full, code);
    const lines = result.lines.filter((line) => line.office === code && !line.credit);
    const position = (id: string) => file.reductions.findIndex((reduction) => reduction.id === id);
    const found: { at: number; item: ReductionItem }[] = [];
    const groups = new Map<string, { at: number; names: string[]; currency: string; total: Fraction }>();
    const done = new Set<string>();
    for (const line of lines) {
      if (line.reductions.length === 0 || line.amount >= line.base_amount) continue;
      const key = `${line.reductions.map((reduction) => reduction.id).join("+")}\n${line.currency}`;
      const saved = subtract(exact(line.base_amount), exact(line.amount));
      const group = groups.get(key);
      if (group) group.total = add(group.total, saved);
      else {
        const names = [...new Set(line.reductions.map((reduction) => reductionName(reduction)))];
        groups.set(key, { at: Math.min(...line.reductions.map((reduction) => position(reduction.id))), names, currency: line.currency, total: saved });
      }
      for (const reduction of line.reductions) done.add(reduction.id);
    }
    for (const group of groups.values()) {
      const amount = toNumber(group.total);
      const text = `applied, you save ${formatAmount(amount, group.currency)}`;
      found.push({ at: group.at, item: { office, name: listText(group.names), state: "applied", text, currency: group.currency, amount } });
    }
    file.reductions.forEach((reduction, at) => {
      if (done.has(reduction.id) || !lines.some((line) => reduction.applies_to.includes(line.fee_id))) return;
      if (basic && readsApplicant(reduction.eligibility)) {
        found.push({ at, item: { office, name: reductionName(reduction), state: "advanced", text: ADVANCED_CHECKS } });
        return;
      }
      const refusals = lines.flatMap((line) => line.refused).filter((refusal) => refusal.id === reduction.id);
      // a reduction with no saving to show (reduced amount not below the fee, none published) is left out
      const open = refusals.find((refusal) => refusal.reason === "missing_fact") ?? refusals.find((refusal) => refusal.reason !== "above_base" && refusal.reason !== "no_amount");
      if (open) found.push({ at, item: { office, name: reductionName(reduction), ...notApplied(open, facts) } });
    });
    // two reductions can share a name and a state: listed once
    const seen = new Set<string>();
    for (const { item } of found.sort((a, b) => a.at - b.at)) {
      const key = `${item.name}\n${item.text}`;
      if (!seen.has(key)) items.push(item);
      seen.add(key);
    }
  }
  return items;
}

// hasCredit: the result has a refund or offset line (not counted here).
function reductionsBox(items: ReductionItem[], hasCredit: boolean): HTMLElement[] {
  if (items.length === 0) return [];
  const box = element("div", { className: "fee-reductions" }, [element("h4", { textContent: "Fee reductions" })]);
  if (items.some((item) => item.state === "advanced")) box.append(element("p", { textContent: BASIC_REDUCTIONS_NOTE }));
  for (const office of [...new Set(items.map((item) => item.office))]) {
    const list = items
      .filter((item) => item.office === office)
      .map((item) => {
        const row = element("li", { textContent: `${item.name}: ${item.text}` });
        row.dataset.state = item.state;
        row.dataset.key = `${item.office}\n${item.name}`;
        if (item.amount !== undefined && item.currency) {
          row.dataset.currency = item.currency;
          row.dataset.amount = String(item.amount);
        }
        return row;
      });
    box.append(element("h5", { textContent: office }), element("ul", {}, list));
  }
  if (hasCredit) box.append(element("p", { textContent: CREDITS_LISTED }));
  return [box];
}

function includedBox(attorney?: { unpriced: boolean }): HTMLElement {
  const list = (items: string[]) => element("ul", {}, items.map((text) => element("li", { textContent: text })));
  return element("div", { className: "included-costs" }, [
    element("h4", { textContent: "Included" }),
    list(attorney ? [...INCLUDED_COSTS, "Attorney and agent fees, as an estimated range shown apart"] : INCLUDED_COSTS),
    element("h4", { textContent: "Not included" }),
    list(notIncluded(attorney)),
  ]);
}

let entryNoteCount = 0; // unique ids: screen and print render the same office

// full: the data with every reduction (reductions overview); facts: question labels.
export function totalsBox(result: Result, data: Dataset, scenario: Scenario, facts: FactDefinitions = {}, full: Dataset = data): HTMLElement {
  const box = element("div", { className: "results-totals" }, [element("h3", { textContent: "Totals" })]);
  const notes = [includedBox(attorneyCoverage(result, data, scenario)), element("p", { className: "later-years", textContent: LATER_YEARS_NOTE })];
  const totals = currencyTotals(result);
  if (totals.length === 0) {
    box.append(element("p", { textContent: NOTHING_TO_SHOW }), ...notes);
    return box;
  }
  const display = result.totals.display;
  const convertible = totals.filter(([currency]) => !display?.missing.includes(currency));
  // every fee already in the display currency: no estimate column, no rate wording
  const unconverted = display !== null && totals.length === 1 && totals[0][0] === display.currency;
  const showEstimate = display !== null && convertible.length > 0 && !unconverted;
  // Office | Total (a line per currency) | estimate; the amount columns right-aligned
  const headers = ["Office", "Total", ...(showEstimate ? [`About ${display.currency}`] : [])];
  const amountColumns = headers.map((_, index) => index).slice(1);
  const amountCells = (row: Pick<OfficeRow, "amounts" | "estimate">) => [
    totalCell(totals.filter(([currency]) => currency in row.amounts).map(([currency]) => [currency, row.amounts[currency]])),
    ...(showEstimate ? [estimateCell(row.estimate, display.currency)] : []),
  ];
  const grandCells = () => [totalCell(totals), ...(showEstimate ? [estimateCell(estimateTotal(display), display.currency)] : [])];
  const rowHeading = (row: OfficeRow) => {
    const cell = element("th", { scope: "row", textContent: row.heading });
    const note = entryNote(row.code, data, scenario);
    if (note) {
      // visible under the name, kept out of the heading's name (read with every cell): the heading's description
      const id = `entry-note-${++entryNoteCount}`;
      const span = element("span", { className: "line-note entry-note", id, textContent: note });
      span.setAttribute("aria-hidden", "true");
      cell.setAttribute("aria-describedby", id);
      cell.append(span);
    }
    return cell;
  };
  const officeTable = element("table", { className: "offices-table" }, [
    element("caption", { className: "totals-caption", textContent: "Fees by office" }),
    headerRow(headers, amountColumns),
    element("tbody", {}, [
      ...officeRows(result, data, scenario).map((row) => {
        const tr = element("tr", { className: "office-row" }, [rowHeading(row), ...amountCells(row)]);
        tr.dataset.office = row.code ?? "";
        return tr;
      }),
      element("tr", { className: "office-total" }, [element("th", { scope: "row", textContent: "Total" }), ...grandCells()]),
    ]),
  ]);
  if (display && convertible.length === 0) {
    box.append(element("p", { className: "estimate", textContent: NO_ESTIMATE }));
  } else if (display) {
    const amount = formatAmount(estimateTotal(display), display.currency);
    const rate = rateNote(display, data, currencyCodes(result));
    const estimate = element("p", { className: "estimate" }, unconverted
      ? ["Total ", element("strong", { textContent: amount }), ` ${SAME_CURRENCY_NOTE}`]
      : ["About ", element("strong", { textContent: amount }), ` ${rate}.`]);
    estimate.dataset.amount = String(estimateTotal(display));
    box.append(estimate);
    const withAttorney = attorneyHeadline(result, data, scenario);
    if (withAttorney) box.append(element("p", { className: "attorney-headline", textContent: withAttorney }));
    if (display.partial) box.append(element("p", { className: "partial-note", textContent: partialNote(display.missing) }));
  }
  box.append(scrollingTable(officeTable, "Fees by office and currency"));
  box.append(element("p", { className: "totals-detail-note", textContent: DETAIL_NOTE }));
  const attorney = attorneyBox(result, data, scenario);
  if (attorney) box.append(attorney);
  box.append(...reductionsBox(reductionItems(result, full, scenario, facts), result.lines.some((line) => line.credit === true)), ...notes);
  return box;
}

// Offices not covered (linked to the Guide) and PCT roles with no covered authority (plain).
function notCoveredBox(result: Result, data: Dataset, missing: string[]): HTMLElement {
  const items = result.not_covered.map((code) => {
    const { name, url, reason } = notCoveredName(data, code);
    const item = element("li", {}, [url ? element("a", { href: url, textContent: name }) : name]);
    if (reason) item.append(` (${reason})`);
    return item;
  });
  items.push(...missing.map((text) => element("li", { className: "missing-authority", textContent: text })));
  const intro = result.not_covered.length > 0 ? `${NOT_IN_TOTALS} ${GUIDE_LINKS}` : NOT_IN_TOTALS;
  return element("section", { className: "not-covered results-not-covered" }, [
    element("h3", { textContent: "Not covered yet" }),
    element("p", { textContent: intro }),
    element("ul", {}, items),
  ]);
}

const OFFICIAL_SOURCE = "Official source";

// Short link to the first source; its citation and every other source (link + citation) behind closed disclosures.
// Print lists every source in full (export.ts sourcesList). Several source lists (a merged run of years, same URLs):
// each distinct citation listed once, in order.
function sourcesCell(sets: Line["sources"][], feeName: string): HTMLTableCellElement {
  const [first, ...others] = sets[0];
  const cell = element("td", { className: "source" });
  if (!first) return cell;
  const parts = (index: number): string[] => [...new Set(sets.map((set) => set[index]?.part).filter((part): part is string => part !== undefined))];
  const citations = parts(0);
  cell.append(
    // same visible text on every row: the accessible name adds the fee (phone rows lose table semantics)
    element("a", { href: first.url, textContent: OFFICIAL_SOURCE, ariaLabel: `${OFFICIAL_SOURCE}, ${feeName}` }),
    element("details", { className: "source-citation" }, [
      element("summary", { textContent: "Citation" }),
      citations.length === 1
        ? element("p", { textContent: citations[0] })
        : element("ul", {}, citations.map((part) => element("li", { textContent: part }))),
    ]),
  );
  if (others.length > 0) {
    const items = others.flatMap((source, index) => parts(index + 1).map((part) => element("li", {}, [element("a", { href: source.url, textContent: part })])));
    cell.append(
      element("details", { className: "source-others" }, [element("summary", { textContent: `Other sources (${items.length})` }), element("ul", {}, items)]),
    );
  }
  return cell;
}

// Short notes under a fee's name. capped: only EP's micro-entity offset carries credit_cap (data/fees/EP.json).
export function lineNotes(line: Line, data: Pick<Dataset, "offices">): string[] {
  const notes: string[] = [];
  if (line.quantity !== undefined) notes.push(`Quantity: ${line.quantity}`);
  if (line.credit) notes.push("Refund or offset");
  if (line.capped) notes.push("Capped at the examination fee");
  if (line.held_flat) notes.push("At today's amount");
  if (line.flag === "stale") notes.push(`May be out of date (checked ${line.checked_on})`);
  if (line.payer_office) notes.push(`Paid to ${officeName(data, line.payer_office)}`);
  return notes;
}

const FEE_COLUMNS = ["Fee", "Amount", "Reduction", "Source"]; // format
const FEE_AMOUNT_COLUMN = 1;
const FEE_SOURCE_COLUMN = 3; // format

function feeRow(line: Line, data: Dataset, scenario: Scenario, facts: FactDefinitions): HTMLTableRowElement {
  const feeCell = element("th", { scope: "row" }, [line.name]);
  for (const note of lineNotes(line, data)) feeCell.append(element("span", { className: "line-note", textContent: note }));
  const reduction = element("td", { className: "reduction" }, [
    ...line.reductions.map((r) => element("span", { className: "line-reduction", textContent: r.explain })),
    ...shownRefusals(line).map((r) => element("span", { className: "line-refused", textContent: refusalText(r, line, scenario, facts) })),
  ]);
  if (dependsOnApplicants(line)) reduction.append(element("span", { className: "line-refused", textContent: DEPENDS_ON_APPLICANTS }));
  const row = element("tr", {}, [
    feeCell,
    amountCell(line.amount, line.currency),
    reduction,
    sourcesCell([line.sources], line.name),
  ]);
  row.dataset.fee = line.fee_id;
  row.dataset.fees = line.fee_id; // every fee the row shows (a run of years: several), space separated
  return row;
}

// Summed amount per currency; one currency -> the plain amount cell, several -> one part per currency, each with its
// data-currency and data-amount.
export function summedCell(totals: [string, number][]): HTMLTableCellElement {
  if (totals.length === 1) return amountCell(totals[0][1], totals[0][0]);
  const cell = element("td", { className: "amount" });
  for (const [currency, amount] of totals) {
    const part = element("span", { className: "amount-part", textContent: formatAmount(amount, currency) });
    part.dataset.currency = currency;
    part.dataset.amount = String(amount);
    cell.append(part);
  }
  return cell;
}

function stageHeadingRow(heading: string, stage: string): HTMLTableRowElement {
  const row = element("tr", { className: "stage-heading" }, [
    element("th", { scope: "rowgroup", colSpan: FEE_COLUMNS.length, textContent: heading }),
  ]);
  row.dataset.stage = stage;
  return row;
}

// Renewal years: the last number of a fee name, with an optional ordinal suffix ("year 5", "3rd year").
const YEAR_TOKEN = /(\d+)(?:st|nd|rd|th)?/g;
interface YearToken {
  year: number;
  text: string;
  index: number;
  stem: string; // the name with the token cut out: equal stems = the same fee in another year
}
function yearToken(name: string): YearToken | null {
  const last = [...name.matchAll(YEAR_TOKEN)].pop();
  if (!last) return null;
  return { year: Number(last[1]), text: last[0], index: last.index, stem: name.slice(0, last.index) + name.slice(last.index + last[0].length) };
}

// Same amount, currency, reductions, source, bucket and marks: only the year differs.
function sameRenewal(first: Line, line: Line): boolean {
  return (
    line.amount === first.amount &&
    line.currency === first.currency &&
    line.base_amount === first.base_amount &&
    line.reductions.map((r) => r.id).join() === first.reductions.map((r) => r.id).join() &&
    // a refused reduction shows its own note: same notes only
    line.refused.map((r) => `${r.id}:${r.reason}`).join() === first.refused.map((r) => `${r.id}:${r.reason}`).join() &&
    line.sources.map((source) => source.url).join() === first.sources.map((source) => source.url).join() &&
    line.checked_on === first.checked_on &&
    line.capped === first.capped &&
    line.payer_office === first.payer_office &&
    line.bucket === first.bucket &&
    line.held_flat === first.held_flat &&
    line.flag === first.flag &&
    line.credit === first.credit &&
    line.quantity === undefined &&
    first.quantity === undefined
  );
}

export interface RenewalRun {
  lines: Line[];
  label: string; // the fee name; a run of years: "..., years 4 to 6" or "..., 3rd to 5th year"
  total: number;
}

// Lines of one office in year order -> runs of consecutive years with the same fee; any other line is a run of its own.
export function renewalRuns(lines: Line[]): RenewalRun[] {
  const runs: RenewalRun[] = [];
  let current: Line[] = [];
  const close = () => {
    if (current.length === 0) return;
    const first = current[0];
    const total = sumExact(current.map((line) => line.amount));
    const start = yearToken(first.name);
    const end = yearToken(current[current.length - 1].name);
    let label = first.name;
    if (current.length > 1 && start && end) {
      const before = first.name.slice(0, start.index).replace(/(year) $/i, "$1s ");
      label = `${before}${start.text} to ${end.text}${first.name.slice(start.index + start.text.length)}`;
    }
    runs.push({ lines: current, label, total });
    current = [];
  };
  for (const line of lines) {
    const token = yearToken(line.name);
    const previous = current[current.length - 1];
    const before = previous ? yearToken(previous.name) : null;
    const joins = token && before && token.stem === before.stem && token.year === before.year + 1 && sameRenewal(current[0], line);
    if (!joins) close();
    current.push(line);
  }
  close();
  return runs;
}

// A run of several years: one row, "<amount> each year" over the run's total. The row's data-amount is the total.
function renewalRunRow(run: RenewalRun, data: Dataset, scenario: Scenario, facts: FactDefinitions): HTMLTableRowElement {
  const [first] = run.lines;
  const row = feeRow(first, data, scenario, facts);
  if (run.lines.length === 1) return row;
  const name = row.cells[0];
  name.firstChild?.replaceWith(run.label);
  row.dataset.fees = run.lines.map((line) => line.fee_id).join(" ");
  const sourceCell = sourcesCell(run.lines.map((line) => line.sources), first.name);
  row.cells[FEE_SOURCE_COLUMN].replaceWith(sourceCell);
  const amount = row.cells[FEE_AMOUNT_COLUMN];
  amount.dataset.amount = String(run.total);
  amount.replaceChildren(
    element("span", { className: "amount-part", textContent: `${formatAmount(first.amount, first.currency)} each year` }),
    element("span", { className: "amount-part", textContent: `${formatAmount(run.total, first.currency)} for ${run.lines.length} years` }),
  );
  return row;
}

// Renewal stage: one summary row, then a row holding a disclosure with a row per year, equal consecutive years in one
// row (reductions, refusals kept). Screen only: CSV and print keep one row per fee.
function renewalRows(lines: Line[], data: Dataset, scenario: Scenario, facts: FactDefinitions): HTMLTableRowElement[] {
  const summary = renewalSummary(lines, data);
  const summaryRow = element("tr", { className: "renewal-summary" }, [
    element("th", { scope: "row", textContent: summary.label }),
    summedCell(summary.totals),
    element("td"),
    element("td"),
  ]);
  const years = element("table", { className: "fee-table renewal-years" }, [
    element("caption", { className: "visually-hidden", textContent: `Renewal fees by year, ${officeName(data, lines[0]?.office ?? "")}` }),
    headerRow(FEE_COLUMNS, [FEE_AMOUNT_COLUMN]),
    element("tbody", {}, renewalRuns(lines).map((run) => renewalRunRow(run, data, scenario, facts))),
  ]);
  const disclosure = element("details", { className: "renewal-details" }, [
    element("summary", { textContent: "Each year's renewal fee" }),
    years,
  ]);
  const detailsRow = element("tr", { className: "renewal-years-row" }, [element("td", { colSpan: FEE_COLUMNS.length }, [disclosure])]);
  return [summaryRow, detailsRow];
}

// One tbody per stage: its heading row, then its lines (renewal: summary + disclosure).
function stageBodies(lines: Line[], data: Dataset, scenario: Scenario, facts: FactDefinitions): HTMLTableSectionElement[] {
  return stageGroups(lines).map((group) => {
    const rows =
      group.stage === "renewal"
        ? renewalRows(group.lines, data, scenario, facts)
        : group.lines.map((line) => feeRow(line, data, scenario, facts));
    const body = element("tbody", {}, [stageHeadingRow(group.heading, group.stage), ...rows]);
    body.dataset.stage = group.stage;
    return body;
  });
}

// Why a held or no-amount fee is left out of the totals.
export const flagNote = (flag: Flag): string => NOTE_TEXT[flag.flag === "held" ? "held" : "no_amount"];

export function noteText(flag: Flag, data: Dataset): string {
  const record = data.files[flag.office ?? ""]?.fees.find((r) => r.id === flag.fee_id);
  const name = record?.name ?? flag.fee_id ?? "";
  return `${name}: ${flagNote(flag)}`;
}

function officeSection(group: OfficeGroup, data: Dataset, scenario: Scenario, facts: FactDefinitions): HTMLElement {
  const name = officeName(data, group.code);
  const section = element("section", { className: "office-results", id: `fees-${group.code}` }, [element("h3", { textContent: name })]);
  section.dataset.office = group.code;
  if (group.lines.length > 0) {
    const table = element("table", { className: "fee-table" }, [
      headerRow(FEE_COLUMNS, [FEE_AMOUNT_COLUMN]),
      ...stageBodies(group.lines, data, scenario, facts),
    ]);
    section.append(scrollingTable(table, `Fees for ${name}`));
  } else {
    section.append(element("p", { textContent: NO_FEES_FOR_OFFICE }));
  }
  const office = data.offices.find((o) => o.code === group.code);
  const translation = office ? translationNotes(office) : [];
  if (translation.length > 0) {
    section.append(element("ul", { className: "translation-notes" }, translation.map((text) => element("li", { textContent: text }))));
  }
  if (group.notes.length > 0) {
    section.append(
      element("ul", { className: "office-notes" }, group.notes.map((flag) => element("li", { textContent: noteText(flag, data) }))),
    );
  }
  const assumptions = data.files[group.code]?.assumptions ?? [];
  if (assumptions.length > 0) {
    section.append(
      // closed by default (Lina 2026-12-16): the summary triangle opens them
      element("details", { className: "assumptions" }, [
        element("summary", { textContent: `Information for ${name}` }),
        element("ul", {}, assumptions.map((text) => element("li", { textContent: text }))),
      ]),
    );
  }
  return section;
}

// Update the form in place so typing an applicant name keeps focus.
function updateApplicantQuestions(labels: string[]): void {
  const note = document.querySelector<HTMLElement>("#applicants > .applicant-questions");
  if (!note) return;
  note.textContent = labels.length ? applicantQuestionsText(labels) : "";
  note.hidden = labels.length === 0;
}

// actions: export buttons after the totals. scenario: as calculated (ui/version.ts).
export function renderResults(result: Result, data: Dataset, scenario: Scenario, facts: FactDefinitions, actions?: Node, full: Dataset = data): void {
  const section = document.getElementById("results");
  if (!section) return;
  const children: Node[] = [heading()];
  if (result.flags.some((flag) => flag.flag === "priority_lost")) {
    children.push(element("p", { className: "scenario-note", textContent: PRIORITY_LOST_NOTE }));
  }
  if (result.flags.some((flag) => flag.flag === "priority_restored")) {
    children.push(element("p", { className: "scenario-note", textContent: PRIORITY_RESTORED_NOTE }));
  }
  // Basic opens every group, Advanced none; a group the visitor opened or closed stays so until the version changes
  const basic = versionOf(scenario) !== ADVANCED;
  const sameVersion = !isRose() || section.dataset.version === versionOf(scenario);
  const isOpen = (selector: string): boolean =>
    (sameVersion ? section.querySelector<HTMLDetailsElement>(selector)?.open : undefined) ?? (isRose() && basic);
  const expanded = isOpen(".scenario-details");
  children.push(element("details", { className: "scenario-details", open: expanded }, [
    element("summary", { textContent: CALCULATION_DETAILS }),
    element("p", { className: "scenario-summary", textContent: scenarioSummary(scenario, data) }),
  ]));
  const totals = totalsBox(result, data, scenario, facts, full);
  const bars = countriesBox(result, data, scenario, isOpen(".country-figures"));
  if (bars) totals.querySelector(".table-scroll")?.before(bars);
  children.push(totals);
  const groups = officeGroups(result, codesFor(scenario, data));
  const questions = applicantQuestions(groups.flatMap((group) => group.lines), scenario, facts);
  updateApplicantQuestions(questions);
  if (actions) children.push(actions);
  const missing = missingAuthorities(scenario);
  if (result.not_covered.length > 0 || missing.length > 0) children.push(notCoveredBox(result, data, missing));
  for (const group of groups) children.push(officeSection(group, data, scenario, facts));
  if (isRose()) {
    const next = document.createElement("div");
    next.append(...children);
    // Advanced: an answer that makes a reduction apply opens Fee reductions (not on first render or a version change)
    const appliedKeys = (root: Element) => new Set([...root.querySelectorAll<HTMLElement>('.fee-reductions li[data-state="applied"]')].map((row) => row.dataset.key));
    const before = sameVersion && section.dataset.version !== undefined ? appliedKeys(section) : undefined;
    const newlyApplied = before !== undefined && [...appliedKeys(next)].some((key) => !before.has(key));
    const panelOpen = (key: string) => (key === "reductions" && newlyApplied) || isOpen(`details[data-panel="${key}"]`);
    simplifyResults(next, panelOpen, basic, leftOutNote(scenario, attorneyCoverage(result, data, scenario)));
    section.dataset.version = versionOf(scenario);
    section.replaceChildren(...next.childNodes);
  } else section.replaceChildren(...children);
}
