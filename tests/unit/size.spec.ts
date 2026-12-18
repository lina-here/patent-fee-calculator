import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { SIZE_BANDS, SIZE_EDGES, SIZE_FACTS, sizeFacts, sizeOfNumbers } from "../../site/src/engine/size";
import { decodeHash, encodeHash, type FactDefinitions } from "../../site/src/ui/state";
import type { Scenario } from "../../site/src/engine/types";

const DATA = fileURLToPath(new URL("../../data", import.meta.url));

test("band labels are the ones shown to visitors", () => {
  expect(SIZE_BANDS.map((band) => band.label)).toEqual([
    "Micro: fewer than 10 employees, turnover or balance sheet up to €2 million",
    "Small or medium: fewer than 250 employees, turnover up to €50 million or balance sheet up to €43 million",
    "250 to 500 employees",
    "More than 500 employees",
  ]);
});

test("band facts: exact values", () => {
  expect(sizeFacts("micro")).toEqual({ "applicant.employees": 9, "applicant.turnover_eur": 2000000, "applicant.balance_sheet_eur": 2000000 });
  expect(sizeFacts("sme")).toEqual({ "applicant.employees": 249, "applicant.turnover_eur": 50000000, "applicant.balance_sheet_eur": 43000000 });
  expect(sizeFacts("mid")).toEqual({ "applicant.employees": 500, "applicant.turnover_eur": 50000001, "applicant.balance_sheet_eur": 43000001 });
  expect(sizeFacts("large")).toEqual({ "applicant.employees": 501, "applicant.turnover_eur": 50000001, "applicant.balance_sheet_eur": 43000001 });
});

test("old numeric answers map to the one band they fall in, else none", () => {
  expect(sizeOfNumbers({ employees: 5, turnover_eur: 1000000, balance_sheet_eur: 1000000 })).toBe("micro");
  expect(sizeOfNumbers({ employees: 100, turnover_eur: 40000000, balance_sheet_eur: 40000000 })).toBe("sme");
  expect(sizeOfNumbers({ employees: 100, turnover_eur: 40000000, balance_sheet_eur: 90000000 })).toBeUndefined(); // between bands
  expect(sizeOfNumbers({ employees: 300 })).toBe("mid");
  expect(sizeOfNumbers({ employees: 300, turnover_eur: 1000 })).toBe("mid");
  expect(sizeOfNumbers({ employees: 900 })).toBe("large");
  expect(sizeOfNumbers({ employees: 5 })).toBeUndefined(); // money unknown below 250 employees
  expect(sizeOfNumbers({ turnover_eur: 1000 })).toBeUndefined();
  // edge positions differ from every band's (stricter than the band text): the numbers stay on the applicant and
  // keep deciding (the form shows "Using saved company figures"); the result does not change
  expect(sizeOfNumbers({ employees: 5, turnover_eur: 1000000, balance_sheet_eur: 100000000 })).toBeUndefined();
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

// Each band decides every edge as its text says.
test("band values sit on the right side of every edge", () => {
  const passes = (op: string, edge: number, value: number) => (op === "lt" ? value < edge : value <= edge);
  const expected = { micro: [1, 1, 1, 1, 1, 1, 1], sme: [0, 1, 1, 0, 1, 0, 1], mid: [0, 0, 1, 0, 0, 0, 0], large: [0, 0, 0, 0, 0, 0, 0] };
  for (const band of SIZE_BANDS) {
    const seen = SIZE_FACTS.flatMap((fact) => SIZE_EDGES[fact].map((edge) => (passes(edge.op, edge.value, band.facts[fact]) ? 1 : 0)));
    expect(seen, band.size).toEqual(expected[band.size]);
  }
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
  const withSize = scenario({ size: "sme" });
  expect(decodeHash(encodeHash(withSize), facts, limits)).toEqual(withSize);
  expect(decodeHash(encodeHash(scenario({ size: "huge" })), facts, limits)).toBe("invalid");
  const old = scenario({ employees: 5, turnover_eur: 1000000, balance_sheet_eur: 1000000 });
  expect(decodeHash(encodeHash(old), facts, limits)).toEqual(old);
});
