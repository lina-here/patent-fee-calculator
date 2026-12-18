import { expect, test } from "@playwright/test";
import { factsFor } from "../../site/src/engine/facts";
import { applyReductions } from "../../site/src/engine/reductions";
import { round } from "../../site/src/engine/rounding";
import type { Applicant, FeeRecord, OfficeFile, Reduction, Scenario } from "../../site/src/engine/types";

// Synthetic records only: amounts, thresholds and rounding rules here are test fixtures, not fee data.

const rounding: OfficeFile["rounding"] = {
  CHF: { step: 1, mode: "half_up", sources: [], checked_on: "2026-12-01" },
  JPY: { step: 1, mode: "down", sources: [], checked_on: "2026-12-01" },
  USD: { step: 0.01, mode: "half_up", sources: [], checked_on: "2026-12-01" },
};

const due = "2026-06-01";

const fee: FeeRecord = {
  id: "fee",
  stage: "international",
  name: "Synthetic fee",
  versions: [{ amount: 1000, currency: "CHF", valid_from: "2026-01-01" }],
  due: { base: "intl_filing", months: 0 },
  sources: [{ url: "https://example.org", part: "x", page_updated: "2026-01-01" }],
  checked_on: "2026-12-01",
};

const alpha: Applicant = { name: "Alpha SA", kind: "company", nationality: "CH", residence: "CH", employees: 10 };
const beta: Applicant = { name: "Beta AG", kind: "company", nationality: "CH", residence: "CH", employees: 900 };

function scenario(applicants: Applicant[], extra: Partial<Scenario> = {}): Scenario {
  return {
    id: "s",
    label: "synthetic",
    route: "pct",
    ro: "CH",
    chapter2: false,
    filing_format: "xml",
    language: "en",
    priority_date: "2026-01-15",
    applicants,
    counts: {
      claims_total: 0,
      claims_independent: 0,
      claims_multiple_dependent: 0,
      pages_total: 0,
      pages_description: 0,
      sheets: 0,
      drawings_sheets: 0,
    },
    offices: [],
    ep_states: [],
    ext_states: [],
    up_requested: false,
    entry_extended: {},
    years_budgeted: 20,
    display_currency: "CHF",
    overrides: {},
    ...extra,
  };
}

function reduction(extra: Partial<Reduction> = {}): Reduction {
  return {
    id: "small",
    applies_to: ["fee"],
    pct: 50,
    eligibility: { fact: "applicant.employees", lt: 100 },
    join: "all",
    order: 1,
    stacks: true,
    facts_needed: ["applicant.employees"],
    explain: "Small entity",
    sources: [],
    checked_on: "2026-12-01",
    ...extra,
  };
}

function run(s: Scenario, reductions: Reduction[], base = 1000, currency = "CHF") {
  return applyReductions(fee, base, currency, reductions, s, factsFor(s, "CH"), rounding, due);
}

test("mixed applicants: all-join fails on one", () => {
  const result = run(scenario([alpha, beta]), [reduction()]);
  expect(result.amount).toBe(1000);
  expect(result.applied).toEqual([]);
  expect(result.refused).toHaveLength(1);
  expect(result.refused[0].id).toBe("small");
  expect(result.refused[0].why).toContain("Beta AG");
  expect(result.refused[0].why).not.toContain("Alpha SA");
});

test("any join: one qualifying applicant is enough", () => {
  const result = run(scenario([beta, alpha]), [reduction({ join: "any" })]);
  expect(result.amount).toBe(500);
  expect(result.applied).toEqual([{ id: "small", explain: "Small entity" }]);
  expect(run(scenario([beta, beta]), [reduction({ join: "any" })]).amount).toBe(1000);
});

test("first join: the first-named applicant alone decides", () => {
  expect(run(scenario([alpha, beta]), [reduction({ join: "first" })]).amount).toBe(500);
  const refused = run(scenario([beta, alpha]), [reduction({ join: "first" })]);
  expect(refused.amount).toBe(1000);
  expect(refused.refused[0].why).toContain("Beta AG");
});

test("missing applicant fact refused, never assumed", () => {
  const unknown: Applicant = { name: "Gamma GmbH", kind: "company", nationality: "DE", residence: "DE" };
  const result = run(scenario([alpha, unknown]), [reduction()]);
  expect(result.amount).toBe(1000);
  expect(result.refused).toMatchObject([{ id: "small", why: "needs applicant.employees for Gamma GmbH" }]);
  // unnamed applicant -> named by position
  const { name: _, ...anonymous } = unknown;
  expect(run(scenario([alpha, anonymous]), [reduction()]).refused[0].why).toBe(
    "needs applicant.employees for applicant 2",
  );
});

test("missing fact the condition does not depend on is not needed", () => {
  const person: Applicant = { name: "Dana Roe", kind: "natural_person", nationality: "CH", residence: "CH" };
  const eligibility = {
    any: [{ fact: "applicant.kind", eq: "natural_person" }, { fact: "applicant.employees", lt: 100 }],
  };
  expect(run(scenario([person, alpha]), [reduction({ eligibility })]).amount).toBe(500);
});

test("blank applicant value counts as missing: needs the fact, not 'does not qualify'", () => {
  const blank: Applicant = { name: "Blank Ltd", kind: "company", nationality: "CH", residence: "" };
  const result = run(scenario([blank]), [reduction({ eligibility: { fact: "applicant.residence", eq: "CH" } })]);
  expect(result.amount).toBe(1000);
  expect(result.refused).toMatchObject([
    { id: "small", reason: "missing_fact", fact: "applicant.residence", applicant: 0 },
  ]);
});

test("scenario facts evaluated once; missing scenario fact refused", () => {
  const eligibility = { all: [{ fact: "iper_favourable", eq: true }, { fact: "applicant.employees", lt: 100 }] };
  const r = reduction({ eligibility, facts_needed: ["iper_favourable", "applicant.employees"] });
  const s = scenario([alpha]);
  const missing = applyReductions(fee, 1000, "CHF", [r], s, factsFor(s, "CH"), rounding, due);
  expect(missing.refused).toMatchObject([{ id: "small", why: "needs iper_favourable" }]);
  const facts = { ...factsFor(s, "CH"), iper_favourable: true };
  expect(applyReductions(fee, 1000, "CHF", [r], s, facts, rounding, due).amount).toBe(500);
  const scenarioOnly = reduction({ eligibility: { fact: "route", eq: "pct" }, facts_needed: [] });
  expect(run(scenario([]), [scenarioOnly]).amount).toBe(500);
});

test("e-filing amount reduction then 90% on the rest (PCT order)", () => {
  const efiling = reduction({
    id: "efiling",
    pct: undefined,
    amount_versions: [
      { amount: 900, currency: "CHF", valid_from: "2026-01-01", valid_to: "2026-03-31" },
      { amount: 850, currency: "CHF", valid_from: "2026-04-01" },
    ],
    eligibility: { fact: "filing_format", eq: "xml" },
    facts_needed: [],
    order: 2,
    explain: "Electronic filing",
  });
  const ninety = reduction({ id: "ninety", pct: 90, order: 1, explain: "Ninety percent" });
  const result = run(scenario([alpha]), [ninety, efiling]);
  // 1000 -> 850 (version in force on due) -> 85
  expect(result.amount).toBe(85);
  expect(result.applied.map((a) => a.id)).toEqual(["efiling", "ninety"]);
  const beforeChange = applyReductions(fee, 1000, "CHF", [efiling], scenario([alpha]), factsFor(scenario([alpha]), "CH"), rounding, "2026-02-01");
  expect(beforeChange.amount).toBe(900);
});

test("amount reduction with no version in the currency is refused", () => {
  const efiling = reduction({
    id: "efiling",
    pct: undefined,
    amount_versions: [{ amount: 900, currency: "CHF", valid_from: "2026-01-01" }],
    eligibility: { fact: "filing_format", eq: "xml" },
    facts_needed: [],
  });
  const result = run(scenario([alpha]), [efiling], 1000, "USD");
  expect(result.amount).toBe(1000);
  expect(result.refused[0].id).toBe("efiling");
});

test("two non-stacking pct -> largest only", () => {
  const small = reduction({ id: "half", pct: 50, stacks: false, order: 1 });
  const large = reduction({ id: "eighty", pct: 80, stacks: false, order: 2 });
  const result = run(scenario([alpha]), [small, large]);
  expect(result.amount).toBe(200);
  expect(result.applied.map((a) => a.id)).toEqual(["eighty"]);
  expect(result.refused.map((r) => r.id)).toEqual(["half"]);
});

test("reductions for other fees are ignored", () => {
  const result = run(scenario([alpha]), [reduction({ applies_to: ["other"] })]);
  expect(result).toEqual({ amount: 1000, applied: [], refused: [] });
});

test("JPY rounds to step 1 down, exact for thirds", () => {
  const third = reduction({ pct: undefined, payable_fraction: [1, 3] });
  const twoThirds = reduction({ pct: undefined, payable_fraction: [2, 3] });
  expect(run(scenario([alpha]), [third], 10000, "JPY").amount).toBe(3333);
  expect(run(scenario([alpha]), [twoThirds], 10000, "JPY").amount).toBe(6666);
  expect(round(3333.9, rounding.JPY)).toBe(3333);
});

test("USD rounds to 0.01 half_up, exact on decimal halves", () => {
  expect(round(0.005, rounding.USD)).toBe(0.01);
  expect(round(1.005, rounding.USD)).toBe(1.01);
  expect(round(0.004, rounding.USD)).toBe(0);
  // 1.01 * 50% = 0.505 exactly -> 0.51 (floating point would give 0.50)
  expect(run(scenario([alpha]), [reduction()], 1.01, "USD").amount).toBe(0.51);
});

test("round modes and steps", () => {
  const rule = (step: number, mode: "half_up" | "down" | "up") => ({ step, mode });
  expect(round(1234, rule(10, "half_up"))).toBe(1230);
  expect(round(1235, rule(10, "half_up"))).toBe(1240);
  expect(round(1231, rule(10, "up"))).toBe(1240);
  expect(round(1239, rule(10, "down"))).toBe(1230);
  expect(round(0.1 + 0.2, rule(0.1, "up"))).toBe(0.4); // 0.30000000000000004 is above 0.3
  expect(round(0.3, rule(0.1, "up"))).toBe(0.3);
});

test("currency without a rounding rule throws", () => {
  expect(() => run(scenario([alpha]), [reduction()], 1000, "EUR")).toThrow(/EUR/);
});

test("not over a missing or null fact is refused, never assumed", () => {
  const eligibility = { not: { fact: "applicant.employees", gte: 100 } };
  const unknown: Applicant = { name: "Gamma GmbH", kind: "company", nationality: "DE", residence: "DE" };
  const absent = run(scenario([unknown]), [reduction({ eligibility })]);
  expect(absent.amount).toBe(1000);
  expect(absent.refused).toMatchObject([{ id: "small", why: "needs applicant.employees for Gamma GmbH" }]);
  // untyped JSON (examples, UI) can carry null
  const nulled = { ...unknown, employees: null } as unknown as Applicant;
  const nullResult = run(scenario([nulled]), [reduction({ eligibility })]);
  expect(nullResult.amount).toBe(1000);
  expect(nullResult.refused).toMatchObject([{ id: "small", why: "needs applicant.employees for Gamma GmbH" }]);
  const s = scenario([alpha]);
  const notScenario = reduction({ eligibility: { not: { fact: "iper_favourable", eq: false } }, facts_needed: [] });
  const facts = { ...factsFor(s, "CH"), iper_favourable: null } as unknown as ReturnType<typeof factsFor>;
  expect(applyReductions(fee, 1000, "CHF", [notScenario], s, facts, rounding, due).refused).toMatchObject([
    { id: "small", why: "needs iper_favourable" },
  ]);
});

test("applicant facts passed in scenario facts are ignored", () => {
  const s = scenario([beta]);
  const facts = { ...factsFor(s, "CH"), "applicant.employees": 10 };
  const result = applyReductions(fee, 1000, "CHF", [reduction()], s, facts, rounding, due);
  expect(result.amount).toBe(1000);
  expect(result.refused[0].why).toContain("Beta AG");
});

test("all join: a failing applicant beats one missing a fact", () => {
  const unknown: Applicant = { name: "Gamma GmbH", kind: "company", nationality: "DE", residence: "DE" };
  expect(run(scenario([unknown, beta]), [reduction()]).refused).toMatchObject([
    { id: "small", why: "Beta AG does not qualify" },
  ]);
});

test("any join refusal texts", () => {
  const unknown: Applicant = { name: "Gamma GmbH", kind: "company", nationality: "DE", residence: "DE" };
  expect(run(scenario([beta, beta]), [reduction({ join: "any" })]).refused).toMatchObject([
    { id: "small", why: "no applicant qualifies" },
  ]);
  expect(run(scenario([beta, unknown]), [reduction({ join: "any" })]).refused).toMatchObject([
    { id: "small", why: "needs applicant.employees for Gamma GmbH" },
  ]);
});

test("no applicants for an applicant condition -> needs applicant details", () => {
  expect(run(scenario([]), [reduction()]).refused).toMatchObject([{ id: "small", why: "needs applicant details" }]);
});

test("first join: first applicant missing the fact is refused", () => {
  const unknown: Applicant = { name: "Gamma GmbH", kind: "company", nationality: "DE", residence: "DE" };
  expect(run(scenario([unknown, alpha]), [reduction({ join: "first" })]).refused).toMatchObject([
    { id: "small", why: "needs applicant.employees for Gamma GmbH" },
  ]);
});

test("non-stacking amount-type competes with a pct", () => {
  const fixed = (amount: number) =>
    reduction({
      id: "fixed",
      pct: undefined,
      amount_versions: [{ amount, currency: "CHF", valid_from: "2026-01-01" }],
      stacks: false,
      order: 1,
    });
  const half = reduction({ id: "half", pct: 50, stacks: false, order: 2 });
  const amountWins = run(scenario([alpha]), [half, fixed(300)]);
  expect(amountWins.amount).toBe(300);
  expect(amountWins.applied.map((a) => a.id)).toEqual(["fixed"]);
  expect(amountWins.refused.map((r) => r.id)).toEqual(["half"]);
  const pctWins = run(scenario([alpha]), [half, fixed(700)]);
  expect(pctWins.amount).toBe(500);
  expect(pctWins.refused.map((r) => r.id)).toEqual(["fixed"]);
});

test("amount-type reduction above base is refused", () => {
  const raised = reduction({
    id: "raised",
    pct: undefined,
    amount_versions: [{ amount: 1200, currency: "CHF", valid_from: "2026-01-01" }],
  });
  const result = run(scenario([alpha]), [raised]);
  expect(result.amount).toBe(1000);
  expect(result.refused).toMatchObject([{ id: "raised", why: "reduced amount 1200 CHF is above the fee 1000 CHF" }]);
});

test("iper_favourable answered in the scenario reaches the condition", () => {
  const r = reduction({ eligibility: { fact: "iper_favourable", eq: true }, facts_needed: ["iper_favourable"] });
  const favourable = { ...scenario([alpha]), iper_favourable: true };
  expect(applyReductions(fee, 1000, "CHF", [r], favourable, factsFor(favourable, "CH"), rounding, due).amount).toBe(500);
  const unanswered = scenario([alpha]);
  expect(applyReductions(fee, 1000, "CHF", [r], unanswered, factsFor(unanswered, "CH"), rounding, due).refused).toMatchObject([
    { id: "small", why: "needs iper_favourable" },
  ]);
});

// why stays for gate sheets; reason (+ fact, applicant index, other reduction id) is what the results view words.
test("refusals carry a structured reason the UI can word", () => {
  const unknown: Applicant = { name: "Gamma GmbH", kind: "company", nationality: "DE", residence: "DE" };
  expect(run(scenario([alpha, unknown]), [reduction()]).refused).toEqual([
    { id: "small", why: "needs applicant.employees for Gamma GmbH", reason: "missing_fact", fact: "applicant.employees", applicant: 1 },
  ]);
  const r = reduction({ eligibility: { fact: "iper_favourable", eq: true }, facts_needed: ["iper_favourable"] });
  const s = scenario([alpha]);
  expect(applyReductions(fee, 1000, "CHF", [r], s, factsFor(s, "CH"), rounding, due).refused).toEqual([
    { id: "small", why: "needs iper_favourable", reason: "missing_fact", fact: "iper_favourable" },
  ]);
  expect(run(scenario([]), [reduction()]).refused).toEqual([
    { id: "small", why: "needs applicant details", reason: "missing_fact" },
  ]);
  expect(run(scenario([alpha, beta]), [reduction()]).refused).toEqual([
    { id: "small", why: "Beta AG does not qualify", reason: "not_eligible", applicant: 1 },
  ]);
  const scenarioFails = reduction({ eligibility: { fact: "route", eq: "direct" }, facts_needed: [] });
  expect(run(scenario([alpha]), [scenarioFails]).refused).toEqual([
    { id: "small", why: "conditions not met", reason: "not_eligible" },
  ]);
  expect(run(scenario([beta, beta]), [reduction({ join: "any" })]).refused).toEqual([
    { id: "small", why: "no applicant qualifies", reason: "not_eligible" },
  ]);

  const half = reduction({ id: "half", pct: 50, stacks: false, order: 1 });
  const eighty = reduction({ id: "eighty", pct: 80, stacks: false, order: 2 });
  expect(run(scenario([alpha]), [half, eighty]).refused).toMatchObject([{ id: "half", reason: "competes", other: "eighty" }]);

  const amountOnly = (amount: number) =>
    reduction({
      id: "efiling",
      pct: undefined,
      amount_versions: [{ amount, currency: "CHF", valid_from: "2026-01-01" }],
      eligibility: { fact: "filing_format", eq: "xml" },
      facts_needed: [],
    });
  expect(run(scenario([alpha]), [amountOnly(900)], 1000, "USD").refused).toMatchObject([{ reason: "no_amount" }]);
  expect(run(scenario([alpha]), [amountOnly(1200)]).refused).toMatchObject([{ reason: "above_base" }]);
});
