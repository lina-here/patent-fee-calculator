// What an edit changed: the previous and the new calculation compared, then shown on the results (marked rows, "was"
// text) and announced (summary text). Pure diff first, DOM below.
import type { Result } from "../engine/calculate";
import { add, exact, subtract, toNumber } from "../engine/rounding";
import { currencyTotals, element, formatAmount, type OfficeRow } from "./results";

export const NO_CHANGE = "No fee changed.";
const LEAD = "Your change updated: ";
const FEES_ONLY = "Your change updated fees; the totals did not change.";
const MOST_OFFICES_NAMED = 4; // unit: offices named in the summary; the rest as "and N more"

export interface Money {
  amount: number;
  currency: string;
}

export interface Earlier extends Money {
  stage: string;
}

export interface FeeChange {
  office: string;
  fee_id: string;
  stage: string; // the stage of the line (the new one, else the earlier one)
  before: Money | null; // null: the fee is new
  after: Money | null; // null: the fee is gone
}

export interface RowChange {
  code: string | null; // null = the international phase row
  heading: string;
  deltas: [string, number][]; // per currency, never 0
  isNew: boolean; // no such row before
}

export interface Changes {
  fees: FeeChange[];
  rows: RowChange[]; // Fees by office rows whose total changed
  grand: [string, number][]; // per currency change of the Total row
  previous: Record<string, Earlier>; // every earlier line by "office|fee_id"
}

const key = (office: string, feeId: string): string => `${office}|${feeId}`;

// Lines sharing office and fee_id are summed.
function amounts(result: Result): Map<string, Earlier> {
  const map = new Map<string, Earlier>();
  for (const line of result.lines) {
    const id = key(line.office, line.fee_id);
    const known = map.get(id);
    map.set(id, { amount: toNumber(add(exact(known?.amount ?? 0), exact(line.amount))), currency: line.currency, stage: line.stage });
  }
  return map;
}

const difference = (next: number, previous: number): number => toNumber(subtract(exact(next), exact(previous)));

function currencyDeltas(next: Record<string, number>, previous: Record<string, number>): [string, number][] {
  const codes = [...new Set([...Object.keys(previous), ...Object.keys(next)])].sort();
  return codes.map((code): [string, number] => [code, difference(next[code] ?? 0, previous[code] ?? 0)]).filter(([, delta]) => delta !== 0);
}

export function diffResults(previous: Result, next: Result, previousRows: OfficeRow[], nextRows: OfficeRow[]): Changes {
  const before = amounts(previous);
  const after = amounts(next);
  const fees: FeeChange[] = [];
  for (const [id, now] of after) {
    const was = before.get(id) ?? null;
    if (was === null || was.amount !== now.amount || was.currency !== now.currency) fees.push({ ...split(id), stage: now.stage, before: was, after: now });
  }
  for (const [id, was] of before) if (!after.has(id)) fees.push({ ...split(id), stage: was.stage, before: was, after: null });

  const rowKey = (row: OfficeRow) => row.code ?? "";
  const earlier = new Map(previousRows.map((row) => [rowKey(row), row]));
  const rows: RowChange[] = [];
  for (const row of nextRows) {
    const deltas = currencyDeltas(row.amounts, earlier.get(rowKey(row))?.amounts ?? {});
    if (deltas.length > 0) rows.push({ code: row.code, heading: row.heading, deltas, isNew: !earlier.has(rowKey(row)) });
  }
  const kept = new Set(nextRows.map(rowKey));
  for (const row of previousRows) {
    if (kept.has(rowKey(row))) continue;
    const deltas = currencyDeltas({}, row.amounts);
    if (deltas.length > 0) rows.push({ code: row.code, heading: row.heading, deltas, isNew: false });
  }

  const totals = (result: Result) => Object.fromEntries(currencyTotals(result));
  const grand = currencyDeltas(totals(next), totals(previous));
  return { fees, rows, grand, previous: Object.fromEntries(before) };
}

function split(id: string): { office: string; fee_id: string } {
  const at = id.indexOf("|");
  return { office: id.slice(0, at), fee_id: id.slice(at + 1) };
}

const signed = (deltas: [string, number][]): string =>
  deltas.map(([currency, delta]) => `${delta < 0 ? "-" : "+"}${formatAmount(Math.abs(delta), currency)}`).join(", ");

export interface ChangeSummary {
  text: string; // also what the live region announces
  offices: { code: string | null; heading: string; change: string }[]; // the ones named
  more: number;
}

export function changeSummary(changes: Changes): ChangeSummary {
  if (!hasChanges(changes)) return { text: NO_CHANGE, offices: [], more: 0 };
  if (changes.rows.length === 0) return { text: FEES_ONLY, offices: [], more: 0 };
  const offices = changes.rows.slice(0, MOST_OFFICES_NAMED).map((row) => ({ code: row.code, heading: row.heading, change: signed(row.deltas) }));
  const more = changes.rows.length - offices.length;
  const named = offices.map((office) => `${office.heading} ${office.change}`).join("; ");
  return { text: `${LEAD}${named}${more > 0 ? `; and ${more} more` : ""}`, offices, more };
}

export const hasChanges = (changes: Changes): boolean => changes.fees.length > 0 || changes.rows.length > 0 || changes.grand.length > 0;

function mark(row: Element, direction: string): void {
  row.classList.add("changed");
  (row as HTMLElement).dataset.changed = direction;
}

// Marks the rows of a freshly rendered #results (the summary text is announced, not shown).
export function showChanges(section: HTMLElement, changes: Changes): void {
  const byRow = new Map<HTMLTableRowElement, FeeChange[]>();
  const offices = [...section.querySelectorAll<HTMLElement>("section.office-results")];
  for (const fee of changes.fees) {
    const rows = offices.find((office) => office.dataset.office === fee.office)?.querySelectorAll<HTMLTableRowElement>("tr[data-fees]") ?? [];
    const row = [...rows].find((candidate) => (candidate.dataset.fees ?? "").split(" ").includes(fee.fee_id));
    if (row) byRow.set(row, [...(byRow.get(row) ?? []), fee]);
  }
  const sum = (amounts: Money[]): number => toNumber(amounts.reduce((total, money) => add(total, exact(money.amount)), exact(0)));
  for (const [row, list] of byRow) {
    const office = list[0].office;
    const ids = (row.dataset.fees ?? "").split(" ");
    const earlier = ids.map((id) => changes.previous[key(office, id)]).filter((money): money is Earlier => money !== undefined);
    const delta = list.reduce((sum, fee) => sum + (fee.after?.amount ?? 0) - (fee.before?.amount ?? 0), 0);
    const direction = earlier.length === 0 ? "new" : delta < 0 ? "down" : "up";
    mark(row, direction);
    // like for like: years of a run that are new are counted apart, not folded into the earlier amount
    const fresh = ids.length - earlier.length;
    const was =
      earlier.length === 0 ? "new" : `was ${formatAmount(sum(earlier), earlier[0].currency)}${fresh > 0 ? `, ${fresh} new` : ""}`;
    row.querySelector("td.amount")?.append(element("span", { className: "was", textContent: was }));
  }
  // The renewal summary row is what shows while the years are folded: marked for any renewal change, with the earlier total.
  for (const office of offices) {
    const renewals = changes.fees.filter((fee) => fee.office === office.dataset.office && fee.stage === "renewal");
    const summaryRow = office.querySelector(".renewal-summary");
    if (renewals.length === 0 || !summaryRow) continue;
    const delta = renewals.reduce((total, fee) => total + (fee.after?.amount ?? 0) - (fee.before?.amount ?? 0), 0);
    const earlier = Object.entries(changes.previous).filter(([id, money]) => split(id).office === office.dataset.office && money.stage === "renewal").map(([, money]) => money);
    mark(summaryRow, earlier.length === 0 ? "new" : delta < 0 ? "down" : "up");
    summaryRow.querySelector("td.amount")?.append(element("span", { className: "was", textContent: earlier.length === 0 ? "new" : `was ${formatAmount(sum(earlier), earlier[0].currency)}` }));
  }
  const officeRows = [...section.querySelectorAll<HTMLElement>("tr.office-row")];
  for (const change of changes.rows) {
    const row = officeRows.find((candidate) => candidate.dataset.office === (change.code ?? ""));
    if (row) mark(row, change.isNew ? "new" : change.deltas[0][1] < 0 ? "down" : "up");
  }
  if (changes.grand.length > 0) {
    const row = section.querySelector("tr.office-total");
    if (row) mark(row, changes.grand[0][1] < 0 ? "down" : "up");
  }
}
