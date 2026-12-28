import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { conditionRefusal } from "../../site/src/engine/reductions";
import { calculate } from "../../site/src/engine/calculate";
import { loadDataset } from "../../site/src/engine/load";
import type { Applicant, Scenario } from "../../site/src/engine/types";
import { applicantFieldsAsked, normalise, sizeAsked } from "../../site/src/ui/choices";

// Real data: an answer the form hides for an applicant's kind never changes a result.
const DATA = fileURLToPath(new URL("../../data", import.meta.url));
function dataFetch(url: string) {
  const path = url.replace(/^data\//, "");
  if (path === "index.json") {
    const files = (readdirSync(DATA, { recursive: true }) as string[])
      .filter((name) => name.endsWith(".json"))
      .map((name) => relative(DATA, join(DATA, name)).split("\\").join("/"))
      .sort();
    return Promise.resolve({ ok: true, status: 200, json: async () => files });
  }
  const parsed = JSON.parse(readFileSync(join(DATA, path), "utf-8"));
  if (path === "offices.json") {
    for (const office of parsed) office.gate = { ...office.gate, approved_on: office.gate.approved_on ?? "2000-01-01", approved_by: "Lina" };
  }
  return Promise.resolve({ ok: true, status: 200, json: async () => parsed });
}

const KINDS: Applicant["kind"][] = ["natural_person", "company", "university", "public_research", "nonprofit"];
const LOW = { nationality: "CH", residence: "CH", employees: 1, turnover_eur: 1, balance_sheet_eur: 1, gross_income_usd: 0, prior_filings_ep_5y: 0, prior_us_applications: 0, licensed_to_large: false, owned_by_larger: false, stake_in_same_field_company: false, is_inventor: true, is_student: true };
const HIGH = { nationality: "KR", residence: "KR", employees: 99999, turnover_eur: 1e12, balance_sheet_eur: 1e12, gross_income_usd: 1e9, prior_filings_ep_5y: 99, prior_us_applications: 99, licensed_to_large: true, owned_by_larger: true, stake_in_same_field_company: true, is_inventor: false, is_student: false };

const COUNTS = { claims_total: 12, claims_independent: 2, claims_multiple_dependent: 0, pages_total: 30, pages_description: 20, sheets: 35, drawings_sheets: 3, priority_claims: 1 };
const BASE_SCENARIO: Omit<Scenario, "applicants"> = {
  id: "s", label: "", route: "pct", ro: "EP", isa: "EP", chapter2: false, filing_format: "xml", language: "en",
  priority_date: "2026-06-01", counts: COUNTS,
  offices: ["EP", "US", "JP"], ep_states: [], ext_states: [], up_requested: false, entry_extended: {}, years_budgeted: 5,
  display_currency: "EUR", overrides: {},
};
// advanced: normalise drops hidden answers only there (a simple scenario keeps them for the advanced version)
const scenario = (applicants: Applicant[], extra: Partial<Scenario> = {}): Scenario => ({ ...BASE_SCENARIO, version: "advanced", applicants, ...extra });

// Selections covering every office file with applicant conditions: kind-based reductions (KR), CN, the Unitary Patent,
// PCT with a US search authority, chapter II with a US examining authority.
const SCENARIOS: Record<string, Partial<Scenario>> = {
  "PCT, RO and ISA EP, EP/US/JP": {},
  "direct, KR and US": { route: "direct", ro: "KR", offices: ["KR", "US"] },
  "direct, CN": { route: "direct", ro: "CN", offices: ["CN"] },
  "direct, JP": { route: "direct", ro: "JP", offices: ["JP"] },
  "EP with unitary effect": { offices: ["EP"], up_requested: true },
  "PCT, ISA US, US and KR": { ro: "US", isa: "US", offices: ["US", "KR"] },
  "PCT, chapter II, IPEA US": { ro: "US", isa: "US", chapter2: true, ipea: "US", iper_favourable: true, offices: ["US"] },
};

// Every country code the fee data tests nationality or residence against (reduction lists), plus one it never names:
// a country in a list flips a decision wherever a condition reads the field.
const collectCountries = (node: unknown, into: Set<string>): Set<string> => {
  if (Array.isArray(node)) node.forEach((item) => collectCountries(item, into));
  else if (typeof node === "object" && node !== null) {
    const record = node as Record<string, unknown>;
    if (record.fact === "applicant.nationality" || record.fact === "applicant.residence") {
      for (const value of [record.eq, record.in].flat()) if (typeof value === "string") into.add(value);
    }
    Object.values(record).forEach((value) => collectCountries(value, into));
  }
  return into;
};
let countryList: string[] | undefined;
const countries = async (): Promise<string[]> => {
  if (!countryList) {
    const data = await loadDataset("data", dataFetch);
    countryList = [...collectCountries(Object.values(data.files), new Set<string>()), "XX"].sort();
  }
  return countryList;
};
const COUNTRY_FIELDS = ["nationality", "residence"];

const signature = (result: ReturnType<typeof calculate>) =>
  JSON.stringify([result.lines.map((l) => [l.office, l.fee_id, l.amount, l.refused.map((r) => `${r.id}:${r.reason}`)]), result.totals]);

for (const [name, extra] of Object.entries(SCENARIOS)) {
  for (const kind of KINDS) {
    test(`${name}, ${kind}: answers for hidden fields do not change the result`, async () => {
      const data = await loadDataset("data", dataFetch);
      const base: Applicant = { kind, nationality: "CH", residence: "CH" };
      const asked = applicantFieldsAsked(normalise(scenario([base], extra), data), data, kind);
      const hidden = Object.keys(LOW).filter((field) => !asked.has(field));
      const withValues = (values: Record<string, unknown>): Applicant => ({ ...base, ...Object.fromEntries(hidden.map((field) => [field, values[field]])) });
      const run = (applicant: Applicant) => calculate(scenario([applicant], extra), data, "2026-12-11");
      const low = run(withValues(LOW));
      expect(low.lines.length).toBeGreaterThan(0);
      expect(signature(run(withValues(HIGH)))).toEqual(signature(low));
      for (const country of await countries()) {
        const answers = Object.fromEntries(COUNTRY_FIELDS.map((field) => [field, country]));
        expect(signature(run(withValues({ ...LOW, ...answers }))), country).toEqual(signature(low));
      }
    });
  }
}

// Converse: a field the form shows can change a result (one answer set against another, all else unanswered).
test("every field shown for a kind and selection changes a result", async () => {
  const data = await loadDataset("data", dataFetch);
  const useless: string[] = [];
  const countryAnswers = await countries();
  let shownCount = 0;
  for (const [name, extra] of Object.entries(SCENARIOS)) {
    for (const kind of KINDS) {
      const base: Applicant = { kind, nationality: "CH", residence: "CH" };
      const asked = applicantFieldsAsked(normalise(scenario([base], extra), data), data, kind);
      // the three company numbers are one question: the size
      // the company numbers are one question (size); nationality and residence are tested together by the data lists
      const fields = [...asked].filter((field) => !["employees", "turnover_eur", "balance_sheet_eur", "residence"].includes(field));
      const answers: [string, Record<string, unknown>, Record<string, unknown>[]][] = fields.map((field) => [
        field,
        field === "nationality" ? { nationality: "CH", residence: "CH" } : { [field]: LOW[field as keyof typeof LOW] },
        field === "nationality" ? countryAnswers.map((country) => ({ nationality: country, residence: country })) : [{ [field]: HIGH[field as keyof typeof HIGH] }],
      ]);
      if (sizeAsked(asked, kind)) answers.push(["size", { size: "micro" }, [{ size: "large" }]]);
      for (const [field, lowAnswer, otherAnswers] of answers) {
        shownCount++;
        const run = (answer: Record<string, unknown>) => signature(calculate(scenario([{ ...base, ...answer } as Applicant], extra), data, "2026-12-11"));
        if (otherAnswers.every((other) => run(lowAnswer) === run(other))) useless.push(`${name} / ${kind} / ${field}`);
      }
    }
  }
  expect(shownCount).toBeGreaterThan(0);
  expect(useless).toEqual([]);
});

test("a kind change drops the answers it hides", async () => {
  const data = await loadDataset("data", dataFetch);
  const company: Applicant = { kind: "company", nationality: "CH", residence: "CH", size: "micro", licensed_to_large: true };
  const asCompany = normalise(scenario([company]), data).applicants[0];
  const person = normalise(scenario([{ ...asCompany, kind: "natural_person" }]), data).applicants[0];
  expect(person.size).toBeUndefined();
  expect(asCompany.size).toBe("micro");
  for (const field of ["employees", "turnover_eur", "balance_sheet_eur"]) expect(person).not.toHaveProperty(field);
});

test("a size band gives the result of its numeric facts", async () => {
  const data = await loadDataset("data", dataFetch);
  const run = (applicant: Applicant) => calculate(scenario([applicant]), data, "2026-12-11");
  const company: Applicant = { kind: "company", nationality: "CH", residence: "CH", licensed_to_large: false, prior_filings_ep_5y: 0 };
  const numbers = {
    micro: { employees: 9, turnover_eur: 2000000, balance_sheet_eur: 2000000, gross_income_usd: 262380 },
    smallUnder25: { employees: 24, turnover_eur: 10000000, balance_sheet_eur: 10000000, gross_income_usd: 262381 },
    small25: { employees: 49, turnover_eur: 10000000, balance_sheet_eur: 10000000, gross_income_usd: 262381 },
    medium: { employees: 249, turnover_eur: 50000000, balance_sheet_eur: 43000000, gross_income_usd: 262381 },
    large: { employees: 501, turnover_eur: 50000001, balance_sheet_eur: 43000001, gross_income_usd: 262381 },
  } as const;
  const totals = new Set<string>();
  for (const [size, facts] of Object.entries(numbers)) {
    const viaBand = run({ ...company, size: size as Applicant["size"] });
    const viaNumbers = run({ ...company, ...facts });
    expect(viaBand.totals, size).toEqual(viaNumbers.totals);
    totals.add(JSON.stringify(viaBand.totals.by_currency));
  }
  expect(totals.size).toBeGreaterThan(1); // the bands do change fees
});

test("a broad company answer only decides reductions shared by the whole range", () => {
  const s = scenario([{ kind: "company", nationality: "", residence: "", size: "upTo500" }]);
  const fact = "applicant.employees";
  expect(conditionRefusal("small", { fact, lte: 500 }, "all", s, {})).toBeNull();
  expect(conditionRefusal("micro", { fact, lt: 10 }, "all", s, {})).toMatchObject({ reason: "missing_fact", fact });
});

// Ruling: an answer is kept only while the selected offices ask it. Dropping an office drops what only that office
// asked (checking the office again asks again); no stale value lingers in the link.
test("an answer no selected office asks is dropped, and comes back as a question with the office", async () => {
  const data = await loadDataset("data", dataFetch);
  const person: Applicant = { kind: "natural_person", nationality: "CH", residence: "CH", prior_filings_ep_5y: 2 };
  const withEp = normalise(scenario([person], { route: "direct", ro: "EP", offices: ["EP"] }), data);
  expect(withEp.applicants[0].prior_filings_ep_5y).toBe(2);
  const withoutEp = normalise(scenario([person], { route: "direct", ro: "JP", offices: ["JP"] }), data);
  expect(withoutEp.applicants[0]).not.toHaveProperty("prior_filings_ep_5y");
});

test("a utility model asks the applicant nothing: answers are dropped with the patent-only reductions", async () => {
  const data = await loadDataset("data", dataFetch);
  const inventor: Applicant = { kind: "natural_person", nationality: "CH", residence: "CH", is_inventor: true };
  const patent = normalise(scenario([inventor], { route: "direct", ro: "KR", offices: ["KR"] }), data);
  expect(patent.applicants[0].is_inventor).toBe(true);
  const model = normalise(scenario([inventor], { route: "direct", ro: "KR", offices: ["KR"], protection: "utility_model" }), data);
  expect(model.applicants[0]).not.toHaveProperty("is_inventor");
});
