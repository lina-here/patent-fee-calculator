import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { evaluate } from "../../site/src/engine/conditions";
import { conditionRefusal } from "../../site/src/engine/reductions";
import { type CompanySize, SIZE_CHOICES, SIZE_EDGES, SIZE_FACTS, SIZE_LABELS, sizeFacts, sizeOfNumbers } from "../../site/src/engine/size";
import { decodeHash, encodeHash, type FactDefinitions } from "../../site/src/ui/state";
import type { Condition, Facts, Scenario } from "../../site/src/engine/types";

const DATA = fileURLToPath(new URL("../../data", import.meta.url));

const fees = (code: string): { reductions: { id: string; eligibility: Condition }[] } =>
  JSON.parse(readFileSync(join(DATA, "fees", `${code}.json`), "utf-8"));
const eligible = (code: string, id: string, size: CompanySize, extra: Facts = {}): boolean => {
  const reduction = fees(code).reductions.find((entry) => entry.id === id)!;
  const facts = { "applicant.kind": "company", "applicant.licensed_to_large": false, "applicant.owned_by_larger": false, ...sizeFacts(size), ...extra };
  return evaluate(reduction.eligibility, facts);
};
const sizesEligible = (code: string, id: string, extra: Facts = {}) => SIZE_CHOICES.filter((size) => eligible(code, id, size, extra));

test("the five choices; only the small split names a staff number", () => {
  expect(SIZE_CHOICES.map((size) => SIZE_LABELS[size])).toEqual(["Micro", "Small, fewer than 25 employees", "Small, 25 to 49 employees", "Medium", "Large"]);
});

// What each choice gets, office by office: the seam visitors rely on.
test("each size gets the reductions its offices' rules give it", () => {
  expect(sizesEligible("CA", "small_entity_application_fee")).toEqual(["micro", "smallUnder25", "small25"]);
  expect(sizesEligible("NAT-NO", "individuals_filing")).toEqual(["micro"]);
  expect(sizesEligible("NAT-FR", "individuals_half")).toEqual(["micro", "smallUnder25", "small25", "medium"]);
  expect(sizesEligible("NAT-FR", "reduced_6_7", { "applicant.owned_by_larger": true })).toEqual([]);
  expect(sizesEligible("CA", "small_entity_application_fee", { "applicant.owned_by_larger": true })).toEqual([]);
  expect(sizesEligible("US", "small_entity")).toEqual(["micro", "smallUnder25", "small25", "medium"]);
  expect(sizesEligible("US", "micro_entity", { "applicant.prior_us_applications": 4 })).toEqual(["micro"]);
  expect(sizesEligible("US", "micro_entity", { "applicant.prior_us_applications": 5 })).toEqual([]);
  expect(sizesEligible("EP", "micro_entity", { "applicant.prior_filings_ep_5y": 4 })).toEqual(["micro"]);
  expect(sizesEligible("EP", "micro_entity", { "applicant.prior_filings_ep_5y": 5 })).toEqual([]);
  // 25 employees: Armenia 75% below, 50% from 25 to 100 (a medium company of 50 to 100 is not told apart: full fee)
  expect(sizesEligible("AM", "small_75")).toEqual(["micro", "smallUnder25"]);
  expect(sizesEligible("AM", "entity_50")).toEqual(["small25"]);
  expect(sizesEligible("GH", "individuals_half")).toEqual(["micro", "smallUnder25"]);
});

test("an old link's plain small answer decides only what both small bands share", () => {
  const applicant = { kind: "company", nationality: "CH", residence: "CH", size: "small" } as const;
  const s = { ...scenario(applicant), offices: ["AM"] } as Scenario;
  expect(conditionRefusal("small_75", fees("AM").reductions.find((entry) => entry.id === "small_75")!.eligibility, "all", s, {}))
    .toMatchObject({ reason: "missing_fact", fact: "applicant.employees" });
  expect(conditionRefusal("small", { fact: "applicant.employees", lt: 50 }, "all", s, {})).toBeNull();
});

test("old numeric answers map to the one band they fall in, else none", () => {
  expect(sizeOfNumbers({ employees: 5, turnover_eur: 1000000, balance_sheet_eur: 1000000 })).toBe("micro");
  expect(sizeOfNumbers({ employees: 22, turnover_eur: 5000000, balance_sheet_eur: 5000000 })).toBe("smallUnder25");
  expect(sizeOfNumbers({ employees: 15, turnover_eur: 5000000, balance_sheet_eur: 5000000 })).toBeUndefined(); // Norway's 20 splits small
  expect(sizeOfNumbers({ employees: 30, turnover_eur: 5000000, balance_sheet_eur: 5000000 })).toBe("small25");
  expect(sizeOfNumbers({ employees: 200, turnover_eur: 40000000, balance_sheet_eur: 40000000 })).toBe("medium");
  expect(sizeOfNumbers({ employees: 60, turnover_eur: 5000000, balance_sheet_eur: 5000000 })).toBeUndefined(); // CA's 100 splits small/medium
  expect(sizeOfNumbers({ employees: 900 })).toBe("large");
  expect(sizeOfNumbers({ employees: 300 })).toBeUndefined(); // US's 500 splits large
  expect(sizeOfNumbers({ employees: 5 })).toBeUndefined(); // money unknown below large
  expect(sizeOfNumbers({ turnover_eur: 1000 })).toBeUndefined();
  expect(sizeOfNumbers({})).toBeUndefined();
});

// Data guard: every threshold the data puts on the size facts is a band edge.
test("every data threshold on the company size facts is a band edge", () => {
  const found: { file: string; fact: string; op: string; value: number }[] = [];
  const visit = (file: string, node: unknown): void => {
    if (Array.isArray(node)) return node.forEach((item) => visit(file, item));
    if (typeof node !== "object" || node === null) return;
    const record = node as Record<string, unknown>;
    if (typeof record.fact === "string" && (SIZE_FACTS as readonly string[]).includes(record.fact)) {
      for (const op of ["lt", "lte", "gt", "gte", "eq", "in"]) {
        if (op in record) found.push({ file, fact: record.fact, op, value: record[op] as number });
      }
    }
    Object.values(record).forEach((value) => visit(file, value));
  };
  for (const name of readdirSync(join(DATA, "fees"), { recursive: true }) as string[]) {
    if (name.endsWith(".json")) visit(name, JSON.parse(readFileSync(join(DATA, "fees", name), "utf-8")));
  }
  expect(found.length).toBeGreaterThan(0);
  const stray = found.filter(
    (entry) => !SIZE_EDGES[entry.fact as keyof typeof SIZE_EDGES].some((edge) => edge.op === entry.op && edge.value === entry.value),
  );
  expect(stray, "company size bands no longer match").toEqual([]);
});

const facts = JSON.parse(readFileSync(join(DATA, "facts.json"), "utf-8")) as FactDefinitions;
const scenario = (applicant: Record<string, unknown>): Scenario =>
  ({
    id: "s", label: "", route: "pct", ro: "US", isa: "US", chapter2: false, filing_format: "xml", language: "en",
    priority_date: "2026-03-02", applicants: [{ kind: "company", nationality: "CH", residence: "CH", ...applicant }],
    counts: { claims_total: 1, claims_independent: 1, claims_multiple_dependent: 0, pages_total: 1, pages_description: 1, sheets: 1, drawings_sheets: 0 },
    offices: ["US"], ep_states: [], ext_states: [], up_requested: false, entry_extended: {}, years_budgeted: 5,
    display_currency: "EUR", overrides: {},
  }) as unknown as Scenario;

test("hash round-trips size; an unknown band is refused; old numeric answers still load", () => {
  const limits = { patent_term_years: 20 };
  const withSize = scenario({ size: "smallUnder25" });
  expect(decodeHash(encodeHash(withSize), facts, limits)).toEqual(withSize);
  const oldSmall = scenario({ size: "small" });
  expect(decodeHash(encodeHash(oldSmall), facts, limits)).toEqual(oldSmall);
  expect(decodeHash(encodeHash(scenario({ size: "huge" })), facts, limits)).toBe("invalid");
  const old = scenario({ employees: 5, turnover_eur: 1000000, balance_sheet_eur: 1000000 });
  expect(decodeHash(encodeHash(old), facts, limits)).toEqual(old);
});
