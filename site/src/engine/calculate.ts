import { forProtection, utilityTerm } from "./protection";
import { evaluate } from "./conditions";
import { convert } from "./currency";
import { addMonths } from "./calendar";
import { bucket, dueDates, scenarioDates, timeline } from "./dates";
import { factsFor } from "./facts";
import { countsFor, quantityFor } from "./quantity";
import { applyReductions, conditionRefusal, eligibilityRefusal, type Refusal } from "./reductions";
import { add, exact, type Fraction, less, multiply, subtract, toNumber } from "./rounding";
import { EUROPEAN_PATENT_OFFICE, europeanPatentCovered, gateOffice, takesEuropeanDates, usable } from "./states";
import type { AppliedReduction, Dataset, Facts, FeeRecord, OfficeFile, Scenario } from "./types";
import { inForce, versionFor } from "./versions";

const CHOSEN_RO = "RO"; // payer_office value: the receiving Office of the scenario (RO-<CODE>)

export interface Line {
  office: string; // file the fee comes from
  fee_id: string;
  name: string;
  stage: FeeRecord["stage"];
  due: string;
  bucket: "within" | "projected";
  amount: number; // after reductions, times quantity; credit -> negative; credit withheld (credit_if, credit_unless,
  // credit_eligibility) -> 0
  currency: string;
  base_amount: number; // before reductions, times quantity; credit -> negative
  quantity?: number; // only for quantity fees
  reductions: AppliedReduction[];
  refused: Refusal[];
  sources: FeeRecord["sources"];
  checked_on: string;
  flag?: "stale";
  held_flat?: true; // amount of the last published version, used past the within window: projection
  credit?: true; // refund or offset: shown as a deduction
  capped?: true; // credit_cap cut the credit below its own amount
  payer_office?: string;
}

// held: record kept out (sources disagree); stale: used, may be out of date; no_amount: falls due but no version in
// force on that date; priority_lost, priority_restored: scenario-wide.
export interface Flag {
  office?: string;
  fee_id?: string;
  flag: "held" | "stale" | "no_amount" | "priority_lost" | "priority_restored";
}

export interface Result {
  lines: Line[]; // by due date
  totals: {
    by_currency: Record<string, { within: number; projected: number }>;
    display: {
      currency: string;
      within: number;
      projected: number;
      partial: boolean; // some line had no rate: left out of the converted totals
      missing: string[]; // currencies without a rate
      rate_date: string | null;
    } | null; // null: scenario names no display currency
  };
  timeline: ReturnType<typeof timeline>;
  not_covered: string[]; // offices or authorities the scenario needs with no file or no approval
  flags: Flag[];
  assumptions: string[];
}

type Example = Dataset["examples"][string][number];

const PRIORITY_LOST = "Priority claim lost: dates count from the international filing date";
const PRIORITY_RESTORED =
  "Filed after the priority year: restoration of priority assumed granted and recognised; its fee not included";

// Files the scenario needs, in this order: PCT route RO-, ISA-, SISA- (when sis), IPEA- (when chapter2), IB; then
// s.offices, UP when requested, every EP state (no file -> not covered), each extension state that has a file
// (extension fees are EP-file records; a state file is optional).
export function codesFor(s: Scenario, data: Dataset): string[] {
  const codes: string[] = [];
  // utility model: national phase fees only, as the form says
  if (s.route === "pct" && s.protection !== "utility_model") {
    if (s.ro) codes.push(`RO-${s.ro}`);
    if (s.isa) codes.push(`ISA-${s.isa}`);
    if (s.sis) codes.push(`SISA-${s.sis}`);
    if (s.chapter2 && s.ipea) codes.push(`IPEA-${s.ipea}`);
    codes.push("IB");
  }
  codes.push(...s.offices);
  if (s.up_requested) codes.push("UP");
  codes.push(...s.ep_states, ...s.ext_states.filter((code) => code in data.files));
  return [...new Set(codes)];
}

// Several currencies in force on `due`: the display currency when among them, else the record's own (currency of
// the version with the earliest valid_from, whatever its place in the list), else the first in force. One or none -> undefined (versionFor decides).
function currencyFor(r: FeeRecord, due: string, display: string): string | undefined {
  const currencies = [...new Set(inForce(r.versions, due).map((v) => v.currency))];
  if (currencies.length <= 1) return undefined;
  if (currencies.includes(display)) return display;
  const earliest = r.versions.reduce((first, v) => (v.valid_from < first.valid_from ? v : first));
  return currencies.includes(earliest.currency) ? earliest.currency : currencies[0];
}

// Reductions on a quantity fee: amount-type (amount_versions) on the unit amount, then times quantity, then pct
// and payable_fraction on the line total; each step rounded (applyReductions). Which reductions apply (eligibility,
// competition) is decided once on the unit amount.
function reduced(
  r: FeeRecord,
  unit: number,
  quantity: number,
  currency: string,
  file: OfficeFile,
  s: Scenario,
  facts: Facts,
  pricedOn: string, // picks amount_versions versions: the date the fee's own version was picked by
): { base: number; amount: number; applied: AppliedReduction[]; refused: Refusal[] } {
  const reduce = (base: number, reductions: OfficeFile["reductions"]) =>
    applyReductions(r, base, currency, reductions, s, facts, file.rounding, pricedOn);
  const times = (amount: number) => toNumber(multiply(exact(amount), exact(quantity)));
  const decided = reduce(unit, file.reductions);
  if (quantity === 1) return { base: unit, ...decided };
  const appliedIds = new Set(decided.applied.map((a) => a.id));
  const chosen = file.reductions.filter((x) => appliedIds.has(x.id));
  const unitAmount = reduce(unit, chosen.filter((x) => x.amount_versions)).amount;
  const amount = reduce(times(unitAmount), chosen.filter((x) => !x.amount_versions)).amount;
  return { base: times(unit), amount, applied: decided.applied, refused: decided.refused };
}

// credit_if: the named reduction's refusal withholds the credit (line amount 0, refusal listed): missing facts
// never earn a credit. An id the file lacks withholds it too (data checks forbid one).
function creditWithheld(id: string, file: OfficeFile, s: Scenario, facts: Facts): Refusal | null {
  const reduction = file.reductions.find((x) => x.id === id);
  if (!reduction) return { id, why: `no reduction ${id} in this file`, reason: "not_eligible" };
  return eligibilityRefusal(reduction, s, facts);
}

// credit_unless: the credit stands only when the named reduction (another file) is decided not eligible; eligible
// (offset_withheld) or undecided (its missing_fact) withholds it (the credit's amount assumes the full fee was paid).
// A missing file or id withholds it.
function creditUnlessWithheld(ref: { office: string; reduction: string }, data: Dataset, s: Scenario): Refusal | null {
  const reduction = data.files[ref.office]?.reductions.find((x) => x.id === ref.reduction);
  if (!reduction) return { id: ref.reduction, why: `no reduction ${ref.reduction} in ${ref.office}`, reason: "not_eligible" };
  const refused = eligibilityRefusal(reduction, s, factsFor(s, ref.office));
  if (refused?.reason === "not_eligible") return null;
  return refused ?? { id: ref.reduction, why: `${ref.office} reduction ${ref.reduction} applies`, reason: "offset_withheld" };
}

// Per-office count override naming priority_claims (counts; grant_counts at grant stage), as countsFor layers them.
function priorityCountSet(s: Scenario, office: string, stage: string): boolean {
  const override = s.overrides[office];
  if (override?.counts?.priority_claims !== undefined) return true;
  return stage === "grant" && override?.grant_counts?.priority_claims !== undefined;
}

// credit_cap: a credit's size is at most the sum of the listed fees' line amounts (after reductions, same office and
// currency). None has a line in that currency -> nothing to set it against: credit line removed (a 0 line with a cap
// note would mislead). The rest is not set against other fees. Runs once the office's lines exist (a listed fee may
// come later in the file). A withheld credit (0) stays as it is.
function capCredits(lines: Line[], file: OfficeFile, code: string): void {
  for (const r of file.fees) {
    if (!r.credit || r.credit_cap === undefined) continue;
    const targets = new Set(r.credit_cap);
    for (let index = lines.length - 1; index >= 0; index--) {
      const line = lines[index];
      if (line.office !== code || line.fee_id !== r.id || line.amount === 0) continue;
      const targetLines = lines.filter((l) => l.office === code && l.currency === line.currency && targets.has(l.fee_id));
      if (targetLines.length === 0) {
        lines.splice(index, 1);
        continue;
      }
      const sum = targetLines.reduce((total, l) => add(total, exact(l.amount)), exact(0));
      const cap = less(sum, exact(0)) ? exact(0) : sum;
      if (!less(cap, exact(0 - line.amount))) continue;
      line.amount = toNumber(subtract(exact(0), cap)) || 0; // || 0: no negative zero
      line.capped = true;
    }
  }
}

export function calculate(s: Scenario, data: Dataset, today: string): Result {
  if (s.protection === "utility_model") {
    data = forProtection(s, data);
    s = { ...s, years_budgeted: Math.min(utilityTerm(s.offices), s.years_budgeted) };
  }
  const settings = data.settings;
  const lines: Line[] = [];
  const not_covered: string[] = [];
  const flags: Flag[] = [];
  const assumptions: string[] = [];

  if (s.route === "pct") {
    const scenarioOnly = scenarioDates(s, "", undefined, settings); // throws on intl filing before priority
    if (scenarioOnly.priority_lost) {
      assumptions.push(PRIORITY_LOST);
      flags.push({ flag: "priority_lost" });
    } else if (scenarioOnly.intl_filing! > addMonths(s.priority_date, settings.priority_months)) {
      // within the restoration window (PCT Rule 26bis.3): priority kept as if restored
      assumptions.push(PRIORITY_RESTORED);
      flags.push({ flag: "priority_restored" });
    }
  }

  for (const code of codesFor(s, data)) {
    const office = data.offices.find((o) => o.code === code);
    const file = data.files[code];
    const gate = office && gateOffice(office, data.offices);
    // validation state, Unitary Patent: build on the granted European patent; need EP covered, own gate beyond that
    const european = office !== undefined && takesEuropeanDates(office);
    if (!office || !gate || !file || !gate.gate.approved_on || (european && !europeanPatentCovered(data))) {
      not_covered.push(code);
      continue;
    }
    for (const text of file.assumptions) assumptions.push(`${code}: ${text}`);
    // no timing of its own; EP's dates (EP file timing, EP overrides)
    const dates = european
      ? scenarioDates(s, EUROPEAN_PATENT_OFFICE, data.files[EUROPEAN_PATENT_OFFICE].timing, settings)
      : scenarioDates(s, code, file.timing, settings);
    const facts = factsFor(s, code, dates);
    for (const r of file.fees) {
      if (r.stage === "renewal" && s.include_renewals === false) continue;
      const state = usable(r, gate, today, settings);
      if (!state.use && state.flag !== "held") continue;
      // held: flagged only when the record would apply (when, due within budget, quantity), never for one that does not
      if (!evaluate(r.when, facts)) continue;
      const [due] = dueDates(r, dates, s);
      if (due === undefined) continue;
      const counts = countsFor(s, code, r.stage);
      // no priority claimed here (PCT first filing, priority lost, direct first office): no priority claim fees,
      // unless this office's count was set explicitly
      if (dates.filing === dates.priority && !priorityCountSet(s, code, r.stage)) counts.priority_claims = 0;
      const quantity = quantityFor(r.quantity, counts);
      if (quantity === 0) continue;
      if (state.flag === "held") {
        flags.push({ office: code, fee_id: r.id, flag: "held" });
        continue;
      }
      const pricedOn = r.priced_on === "intl_filing" ? (dates.intl_filing ?? due) : due;
      const picked = versionFor(r, pricedOn, currencyFor(r, pricedOn, s.display_currency), today, settings);
      if (!picked) {
        flags.push({ office: code, fee_id: r.id, flag: "no_amount" });
        continue;
      }
      const currency = picked.version.currency;
      const result = reduced(r, picked.version.amount, quantity, currency, file, s, facts, pricedOn);
      const signed = (n: number) => (r.credit ? 0 - n : n);
      const withheld =
        (r.credit_if === undefined ? null : creditWithheld(r.credit_if, file, s, facts)) ??
        (r.credit_eligibility === undefined
          ? null
          : conditionRefusal(r.id, r.credit_eligibility.eligibility, r.credit_eligibility.join, s, facts)) ??
        (r.credit_unless === undefined ? null : creditUnlessWithheld(r.credit_unless, data, s));
      const line: Line = {
        office: code,
        fee_id: r.id,
        name: r.name,
        stage: r.stage,
        due,
        bucket: picked.held_flat ? "projected" : bucket(due, today, settings),
        amount: withheld ? 0 : signed(result.amount),
        currency,
        base_amount: signed(result.base),
        reductions: result.applied,
        refused: withheld ? [...result.refused, withheld] : result.refused,
        sources: r.sources,
        checked_on: r.checked_on,
      };
      if (r.quantity) line.quantity = quantity;
      if (state.flag === "stale") {
        line.flag = "stale";
        flags.push({ office: code, fee_id: r.id, flag: "stale" });
      }
      if (picked.held_flat) line.held_flat = true;
      if (r.credit) line.credit = true;
      if (r.payer_office) line.payer_office = r.payer_office === CHOSEN_RO ? `${CHOSEN_RO}-${s.ro}` : r.payer_office;
      lines.push(line);
    }
    capCredits(lines, file, code);
  }

  lines.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)); // stable: same day keeps file order
  return {
    lines,
    totals: { by_currency: totalsByCurrency(lines), display: displayTotals(lines, s.display_currency, data.rates) },
    timeline: timeline(lines),
    not_covered,
    flags,
    assumptions,
  };
}

// Exact sums per currency and bucket.
function totalsByCurrency(lines: Line[]): Result["totals"]["by_currency"] {
  const sums: Record<string, Record<Line["bucket"], Fraction>> = {};
  for (const line of lines) {
    const sum = (sums[line.currency] ??= { within: exact(0), projected: exact(0) });
    sum[line.bucket] = add(sum[line.bucket], exact(line.amount));
  }
  return Object.fromEntries(
    Object.entries(sums).map(([currency, sum]) => [
      currency,
      { within: toNumber(sum.within), projected: toNumber(sum.projected) },
    ]),
  );
}

// Converted estimate in the display currency; a line whose currency has no rate is left out and named.
function displayTotals(lines: Line[], currency: string, rates: Dataset["rates"]): Result["totals"]["display"] {
  if (!currency) return null;
  const totals = { within: 0, projected: 0 };
  const missing = new Set<string>();
  for (const line of lines) {
    const converted = convert(line.amount, line.currency, currency, rates);
    if (converted === null) missing.add(line.currency);
    else totals[line.bucket] += converted;
  }
  return {
    currency,
    ...totals,
    partial: missing.size > 0,
    missing: [...missing].sort(),
    rate_date: rates?.date ?? null,
  };
}

// Example check: same lines (fee_id, amount, currency; any order) and same total per currency (within + projected).
export function matchesExample(example: Example, result: Result): boolean {
  const key = (l: { fee_id: string; amount: number; currency: string }) => `${l.fee_id}|${l.currency}|${l.amount}`;
  const expectedLines = example.expected.lines.map(key).sort();
  const actualLines = result.lines.map(key).sort();
  if (expectedLines.length !== actualLines.length || expectedLines.some((k, i) => k !== actualLines[i])) return false;
  const currencies = new Set([...Object.keys(example.expected.total_by_currency), ...Object.keys(result.totals.by_currency)]);
  for (const currency of currencies) {
    const total = result.totals.by_currency[currency];
    const actual = total ? toNumber(add(exact(total.within), exact(total.projected))) : 0;
    if (actual !== (example.expected.total_by_currency[currency] ?? 0)) return false;
  }
  return true;
}
