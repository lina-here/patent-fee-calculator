import { evaluate } from "./conditions";
import { isCompanySize, SIZE_GROUPS, sizeFacts } from "./size";
import { divide, exact, type Fraction, less, multiply, roundExact, subtract, toNumber } from "./rounding";
import type { Applicant, AppliedReduction, Condition, Facts, FeeRecord, OfficeFile, Reduction, Scenario } from "./types";
import { inForce } from "./versions";

const PERCENT = 100; // unit: pct is per hundred
const APPLICANT_PREFIX = "applicant.";

type Outcome = { value: true } | { value: false } | { value: "unknown"; missing: string[] };

// Kleene three-valued evaluation: a missing fact the result depends on -> unknown with that fact, never assumed;
// a missing fact the result does not depend on (any: [true, missing]) -> decided. Missing = undefined or null
// (untyped JSON: examples, UI).
function decide(c: Condition, facts: Facts): Outcome {
  if ("all" in c || "any" in c) {
    const parts = ("all" in c ? c.all : c.any).map((part) => decide(part, facts));
    const decisive = "all" in c ? false : true;
    if (parts.some((p) => p.value === decisive)) return { value: decisive };
    const missing = parts.flatMap((p) => (p.value === "unknown" ? p.missing : []));
    return missing.length > 0 ? { value: "unknown", missing } : { value: !decisive };
  }
  if ("not" in c) {
    const inner = decide(c.not, facts);
    return inner.value === "unknown" ? inner : { value: !inner.value };
  }
  if (facts[c.fact] == null) return { value: "unknown", missing: [c.fact] };
  return { value: evaluate(c, facts) };
}

// A size band decides employees, turnover and balance sheet (engine/size.ts), over any numbers beside it.
function applicantFacts(applicant: Applicant): Facts {
  const facts: Facts = {};
  for (const [field, value] of Object.entries(applicant)) {
    if (field !== "name" && field !== "size" && value != null && value !== "") facts[APPLICANT_PREFIX + field] = value; // "" = not given
  }
  return facts;
}

function decideApplicant(condition: Condition, facts: Facts, applicant: Applicant): Outcome {
  const known = { ...facts, ...applicantFacts(applicant) };
  if (applicant.kind !== "company" || !isCompanySize(applicant.size)) return decide(condition, known);
  const outcomes = SIZE_GROUPS[applicant.size].map((band) => decide(condition, { ...known, ...sizeFacts(band) }));
  // A new office can require a finer distinction than the saved answer provided.
  return outcomes.every((item) => item.value === outcomes[0].value)
    ? outcomes[0] : { value: "unknown", missing: ["applicant.employees"] };
}

function applicantName(s: Scenario, index: number): string {
  return s.applicants[index].name ?? `applicant ${index + 1}`;
}

// Why a reduction was not applied. why: technical text (gate sheets, tests); reason + fact (facts.json key),
// applicant (index in s.applicants), other (id of the competing reduction applied): for visitor wording.
export interface Refusal {
  id: string;
  why: string;
  // offset_withheld: a credit_unless credit withheld because the named reduction applies
  reason: "missing_fact" | "not_eligible" | "competes" | "above_base" | "no_amount" | "offset_withheld";
  fact?: string;
  applicant?: number;
  other?: string;
}
type Reason = Omit<Refusal, "id">;

function needs(missing: string[], s?: Scenario, index?: number): Reason {
  const fact = missing.find((f) => !f.startsWith(APPLICANT_PREFIX)) ?? missing[0];
  if (fact.startsWith(APPLICANT_PREFIX) && s && index !== undefined) {
    return { why: `needs ${fact} for ${applicantName(s, index)}`, reason: "missing_fact", fact, applicant: index };
  }
  return { why: `needs ${fact}`, reason: "missing_fact", fact };
}

// null = eligible; else why not. Scenario facts decide once; only an undecided condition goes per applicant.
function refusal(eligibility: Condition, join: Reduction["join"], s: Scenario, facts: Facts): Reason | null {
  const scenarioOnly = decide(eligibility, facts);
  if (scenarioOnly.value === true) return null;
  if (scenarioOnly.value === false) return { why: "conditions not met", reason: "not_eligible" };
  if (!scenarioOnly.missing.some((f) => f.startsWith(APPLICANT_PREFIX))) return needs(scenarioOnly.missing);
  if (s.applicants.length === 0) return { why: "needs applicant details", reason: "missing_fact" };
  const indexes = join === "first" ? [0] : s.applicants.map((_, i) => i);
  const outcomes = indexes.map((i) => ({
    i,
    outcome: decideApplicant(eligibility, facts, s.applicants[i]),
  }));
  const failing = outcomes.find((o) => o.outcome.value === false);
  const unknown = outcomes.find((o) => o.outcome.value === "unknown");
  if (join === "any") {
    if (outcomes.some((o) => o.outcome.value === true)) return null;
  } else if (failing) {
    const who = applicantName(s, failing.i);
    const why = join === "first" ? `${who} (first-named applicant) does not qualify` : `${who} does not qualify`;
    return { why, reason: "not_eligible", applicant: failing.i };
  }
  if (unknown && unknown.outcome.value === "unknown") {
    return needs(unknown.outcome.missing, s, unknown.i);
  }
  return join === "any" ? { why: "no applicant qualifies", reason: "not_eligible" } : null;
}

// applicant.* keys come only from s.applicants; any passed in would let the scenario-only check skip the join
function withoutApplicantFacts(facts: Facts): Facts {
  return Object.fromEntries(Object.entries(facts).filter(([fact]) => !fact.startsWith(APPLICANT_PREFIX)));
}

// Why reduction `r` would not apply in this scenario (eligibility, join, facts: as applyReductions decides them,
// amount aside); null = it applies. Gates a credit_if credit.
export function eligibilityRefusal(r: Reduction, s: Scenario, facts: Facts): Refusal | null {
  return conditionRefusal(r.id, r.eligibility, r.join, s, facts);
}

// The same decision for any eligibility condition (a reduction's, or a credit's credit_eligibility); `id` names the
// record in the refusal.
export function conditionRefusal(
  id: string,
  eligibility: Condition,
  join: Reduction["join"],
  s: Scenario,
  facts: Facts,
): Refusal | null {
  const reason = refusal(eligibility, join, s, withoutApplicantFacts(facts));
  return reason ? { id, ...reason } : null;
}

type Step = { reduction: Reduction; amount: Fraction } | { reduction: Reduction; factor: Fraction };

// Reduced amount (amount_versions) in force on `due` in `currency`, or the payable factor (pct, payable_fraction).
// A reduced amount above `base` is refused: a data or version mismatch must never raise the fee.
function stepFor(r: Reduction, base: number, currency: string, due: string): Step | Reason {
  if (r.amount_versions) {
    const versions = inForce(r.amount_versions, due, currency);
    if (versions.length !== 1) return { why: `no reduced amount in ${currency} on ${due}`, reason: "no_amount" };
    const reduced = versions[0].amount;
    if (less(exact(base), exact(reduced))) {
      return { why: `reduced amount ${reduced} ${currency} is above the fee ${base} ${currency}`, reason: "above_base" };
    }
    return { reduction: r, amount: exact(reduced) };
  }
  if (r.payable_fraction) {
    const [numerator, denominator] = r.payable_fraction;
    return { reduction: r, factor: divide(exact(numerator), exact(denominator)) };
  }
  if (r.pct !== undefined) {
    const whole = exact(PERCENT);
    return { reduction: r, factor: divide(subtract(whole, exact(r.pct)), whole) };
  }
  return { why: "no reduction given", reason: "no_amount" };
}

function applyStep(amount: Fraction, step: Step): Fraction {
  return "amount" in step ? step.amount : multiply(amount, step.factor);
}

// Reductions for `fee` on `base` (amount in `currency`, before reductions), in this order: amount-type
// (amount_versions) before pct and payable_fraction, then ascending `order`. Non-stacking reductions compete:
// only the one leaving the lowest amount on `base` applies. Each step rounded per rounding[currency] (missing
// rule -> throws; data checks guarantee one). `due`: the date the fee's version was picked by (due date, or intl
// filing for priced_on fees); picks the amount_versions version.
// Amounts are worked as exact fractions (rounding.ts).
export function applyReductions(
  fee: FeeRecord,
  base: number,
  currency: string,
  reductions: Reduction[],
  s: Scenario,
  facts: Facts,
  rounding: OfficeFile["rounding"],
  due: string,
): { amount: number; applied: AppliedReduction[]; refused: Refusal[] } {
  const applied: AppliedReduction[] = [];
  const refused: Refusal[] = [];
  const kindRank = (r: Reduction) => (r.amount_versions ? 0 : 1);
  const sorted = reductions
    .filter((r) => r.applies_to.includes(fee.id))
    .sort((a, b) => kindRank(a) - kindRank(b) || a.order - b.order);

  const scenarioFacts = withoutApplicantFacts(facts);
  const steps: Step[] = [];
  for (const r of sorted) {
    const step = refusal(r.eligibility, r.join, s, scenarioFacts) ?? stepFor(r, base, currency, due);
    if ("reason" in step) refused.push({ id: r.id, ...step });
    else steps.push(step);
  }

  const start = exact(base);
  let winner: Step | undefined;
  for (const step of steps.filter((st) => !st.reduction.stacks)) {
    if (!winner || less(applyStep(start, step), applyStep(start, winner))) winner = step;
  }
  let amount = start;
  for (const step of steps) {
    if (!step.reduction.stacks && step !== winner) {
      const other = winner?.reduction.id;
      const why = `does not combine with ${other}, which takes off as much or more`;
      refused.push({ id: step.reduction.id, why, reason: "competes", ...(other ? { other } : {}) });
      continue;
    }
    const rule = rounding[currency];
    if (!rule) throw new Error(`no rounding rule for ${currency}`);
    amount = roundExact(applyStep(amount, step), rule);
    applied.push({ id: step.reduction.id, explain: step.reduction.explain });
    if (step.reduction.name) applied[applied.length - 1].name = step.reduction.name;
  }
  return { amount: toNumber(amount), applied, refused };
}
