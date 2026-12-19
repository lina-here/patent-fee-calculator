import { calculate } from "../../site/src/engine/calculate";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { loadDataset } from "../../site/src/engine/load";
import type { Dataset, Scenario } from "../../site/src/engine/types";
import { defaultScenario, type FactDefinitions } from "../../site/src/ui/state";
import { normalise } from "../../site/src/ui/choices";
import { effectiveScenario, simpleFees } from "../../site/src/ui/version";

// Real data: the simple version calculates with defaultScenario's values for everything the advanced form sets.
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
  return Promise.resolve({ ok: true, status: 200, json: async () => JSON.parse(readFileSync(join(DATA, path), "utf-8")) });
}
const facts = JSON.parse(readFileSync(join(DATA, "facts.json"), "utf-8")) as FactDefinitions;
const TODAY = "2026-12-16";

// Every advanced field changed from its default; the simple fields set to non-default values.
function edited(data: Dataset): Scenario {
  const s = defaultScenario(data, facts, TODAY);
  return {
    ...s,
    label: "Mine",
    route: "pct",
    offices: ["EP", "US"],
    ep_states: ["DE"],
    up_requested: true,
    protection: "patent",
    include_renewals: false,
    years_budgeted: 7,
    display_currency: "USD",
    applicants: [{ kind: "natural_person", nationality: "CH", residence: "CH" }],
    counts: { ...s.counts, claims_total: 30, claims_independent: 4, pages_total: 80, priority_claims: 3 },
    language: "de",
    filing_format: "paper",
    chapter2: true,
    ipea: "EP",
    iper_favourable: true,
    sis: "EP",
    intl_filing_date: "2027-01-10",
    priority_date: "2026-01-10",
    entry_extended: { EP: true },
    overrides: { EP: { grant_after_months: 50, counts: { claims_total: 12 } } },
  };
}

test.describe("effectiveScenario", () => {
  test("simple with preliminary examination: the examining authority's fees are in the calculation", async () => {
    const data = await loadDataset("data", dataFetch);
    const s = { ...defaultScenario(data, facts, TODAY), ro: "US", isa: "US", ipea: "US" };
    const fees = (chapter2: boolean) => calculate(effectiveScenario({ ...s, chapter2 }, data, TODAY, facts), data, TODAY).lines.filter((line) => line.office === "IPEA-US").length;
    expect(fees(false)).toBe(0);
    expect(fees(true)).toBeGreaterThan(1);
  });

  test("simple: advanced fields take the defaults; route, preliminary examination, offices, states, protection, renewals, years, currency untouched", async () => {
    const data = await loadDataset("data", dataFetch);
    const defaults = defaultScenario(data, facts, TODAY);
    const s = edited(data);
    const before = structuredClone(s);
    const effective = effectiveScenario(s, data, TODAY, facts);
    expect(effective.applicants).toEqual(defaults.applicants);
    expect(effective.counts).toEqual(defaults.counts);
    expect(effective.language).toBe(defaults.language);
    expect(effective.filing_format).toBe(defaults.filing_format);
    expect(effective.priority_date).toBe(TODAY);
    expect(effective.entry_extended).toEqual({});
    expect(effective.overrides).toEqual(defaults.overrides);
    for (const key of ["iper_favourable", "sis", "intl_filing_date"] as const) expect(key in effective).toBe(false);
    for (const key of ["label", "route", "chapter2", "ipea", "offices", "ep_states", "up_requested", "protection", "include_renewals", "years_budgeted", "display_currency"] as const) {
      expect(effective[key]).toEqual(s[key]);
    }
    expect(s).toEqual(before); // the stored scenario keeps the advanced values
  });

  test("advanced: the scenario itself, unchanged", async () => {
    const data = await loadDataset("data", dataFetch);
    const s: Scenario = { ...edited(data), version: "advanced" };
    const before = structuredClone(s);
    expect(effectiveScenario(s, data, TODAY, facts)).toBe(s);
    expect(s).toEqual(before);
  });
});

// Record shapes as in engine/types.ts: credit_if names a reduction id (same file); credit_unless an office and reduction.
test("simpleFees drops applicant reductions and every credit that reads them, also across files", () => {
  const applicantRule = { fact: "applicant.employees", lt: 250 };
  const data = {
    files: {
      XA: {
        fees: [
          { id: "base" },
          { id: "micro_offset", credit: true, credit_if: "micro_entity" },
          { id: "format_offset", credit: true, credit_if: "efiling_reduction" },
          { id: "isa_offset", credit: true, credit_unless: { office: "ISA-XA", reduction: "reduction_75" } },
          { id: "keeps_unless", credit: true, credit_unless: { office: "ISA-XA", reduction: "search_report" } },
          { id: "sme_credit", credit: true, credit_eligibility: { eligibility: applicantRule, join: "all", facts_needed: [], explain: "" } },
          { id: "format_credit", credit: true, credit_eligibility: { eligibility: { fact: "filing_format", eq: "xml" }, join: "all", facts_needed: [], explain: "" } },
        ],
        reductions: [
          { id: "efiling_reduction", eligibility: { fact: "filing_format", in: ["pdf", "xml"] } },
          { id: "micro_entity", eligibility: { fact: "applicant.kind", eq: "natural_person" } },
        ],
        assumptions: [],
      },
      "ISA-XA": {
        fees: [{ id: "search" }],
        reductions: [
          { id: "reduction_75", eligibility: { fact: "applicant.nationality", in: ["IN"] } },
          { id: "search_report", eligibility: { fact: "route", eq: "pct" } },
        ],
        assumptions: [],
      },
    },
  } as unknown as Dataset;
  const out = simpleFees(data).files;
  expect(out.XA.fees.map((fee) => fee.id)).toEqual(["base", "format_offset", "keeps_unless", "format_credit"]);
  expect(out.XA.reductions.map((reduction) => reduction.id)).toEqual(["efiling_reduction"]);
  expect(out["ISA-XA"].reductions.map((reduction) => reduction.id)).toEqual(["search_report"]);
});

test.describe("simpleFees on the real data", () => {
  const readsApplicant = (value: unknown) => JSON.stringify(value ?? null).includes('"applicant.');

  test("keeps no reduction or credit that reads an applicant fact or names a dropped reduction; keeps electronic filing", async () => {
    const full = await loadDataset("data", dataFetch);
    const simple = simpleFees(full);
    const kept = (code: string) => new Set(simple.files[code]?.reductions.map((reduction) => reduction.id) ?? []);
    const keptIds: string[] = [];
    for (const [code, file] of Object.entries(simple.files)) {
      for (const reduction of file.reductions) {
        expect(readsApplicant(reduction.eligibility), `${code} ${reduction.id}`).toBe(false);
        keptIds.push(reduction.id);
      }
      for (const fee of file.fees) {
        expect(readsApplicant(fee.credit_eligibility), `${code} ${fee.id}`).toBe(false);
        if (fee.credit_if) expect(kept(code).has(fee.credit_if), `${code} ${fee.id} credit_if`).toBe(true);
        if (fee.credit_unless) expect(kept(fee.credit_unless.office).has(fee.credit_unless.reduction), `${code} ${fee.id} credit_unless`).toBe(true);
      }
    }
    expect(keptIds.filter((id) => id.startsWith("efiling_reduction")).length).toBeGreaterThan(0);
    // the EP micro-entity offset (credit_if micro_entity, credit_unless ISA-EP reduction_75) goes with them
    expect(full.files.EP.fees.some((fee) => fee.id === "micro_entity_isa_offset")).toBe(true);
    expect(simple.files.EP.fees.some((fee) => fee.id === "micro_entity_isa_offset")).toBe(false);
  });

  test("keeps no assumption note about a dropped applicant reduction; the US direct-filing format note stays", async () => {
    const full = await loadDataset("data", dataFetch);
    const simple = simpleFees(full);
    const applicantNote = /micro.entity|small entity|individual inventor|^\d+% reduction\b/i;
    for (const [code, file] of Object.entries(simple.files)) {
      for (const note of file.assumptions) expect(applicantNote.test(note), `${code}: ${note}`).toBe(false);
    }
    expect(full.files["ISA-EP"].assumptions.some((note) => note.startsWith("75% reduction"))).toBe(true);
    expect(simple.files.US.assumptions).toContain("Direct filing assumes an electronic DOCX application.");
    // a note about a reduction the simple version keeps stays (KR: search by the Korean Office)
    expect(simple.files.KR.assumptions.some((note) => note.includes("70% examination fee reduction"))).toBe(true);
  });

  // Ruling (review Minor 6): a fee whose own condition reads an applicant fact would be charged or not by the default
  // applicant in simple. None exists; a new one fails here so the simple version's treatment is decided with it.
  test("no fee is conditioned on an applicant fact", async () => {
    const full = await loadDataset("data", dataFetch);
    for (const [code, file] of Object.entries(full.files)) {
      for (const fee of file.fees) expect(readsApplicant(fee.when), `${code} ${fee.id}`).toBe(false);
    }
  });
});

test("normalise keeps advanced answers while the scenario is simple; advanced drops those no office asks", async () => {
  const data = await loadDataset("data", dataFetch);
  const base = defaultScenario(data, facts, TODAY);
  const person = { kind: "natural_person", nationality: "CH", residence: "CH", prior_filings_ep_5y: 2 } as Scenario["applicants"][number];
  const withoutEp: Scenario = { ...base, route: "direct", ro: "JP", offices: ["JP"], applicants: [person] };
  expect(normalise(withoutEp, data).applicants[0].prior_filings_ep_5y).toBe(2);
  expect(normalise({ ...withoutEp, version: "advanced" }, data).applicants[0]).not.toHaveProperty("prior_filings_ep_5y");
});
