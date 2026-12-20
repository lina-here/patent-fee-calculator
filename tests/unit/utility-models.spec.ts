import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import schedules from "../../data/utility-schedules.json" with { type: "json" };
import { calculate } from "../../site/src/engine/calculate";
import { supportsModel } from "../../site/src/engine/protection";
import type { Dataset, OfficeFile, Scenario } from "../../site/src/engine/types";
import { normalise } from "../../site/src/ui/choices";

// Totals worked out by hand from the official schedules: 15 claims (1 independent), 30 pages, no priority claim.
const DATA = fileURLToPath(new URL("../../data", import.meta.url));
const read = (name: string) => JSON.parse(readFileSync(join(DATA, name), "utf-8"));
const files: Record<string, OfficeFile> = {};
for (const name of readdirSync(join(DATA, "fees")).filter((file) => file.endsWith(".json"))) files[name.replace(".json", "")] = read(`fees/${name}`);
const data: Dataset = { settings: read("settings.json"), offices: read("offices.json"), files, rates: read("rates.json"), examples: {} };
const countries = schedules.countries as Record<string, { approved_on: string | null }>;
const approvals = Object.fromEntries(Object.entries(countries).map(([code, country]) => [code, country.approved_on]));

test.beforeEach(() => {
  for (const country of Object.values(countries)) country.approved_on = "2000-01-01";
});
test.afterEach(() => {
  for (const [code, country] of Object.entries(countries)) country.approved_on = approvals[code];
});

const scenario = (office: string, extra: Partial<Scenario> = {}): Scenario => ({
  id: "s", label: "", version: "advanced", protection: "utility_model", route: "direct", ro: office, chapter2: false, filing_format: "pdf",
  language: "en", priority_date: "2026-12-20", applicants: [{ kind: "company", nationality: "CH", residence: "CH" }],
  counts: { claims_total: 15, claims_independent: 1, claims_multiple_dependent: 0, pages_total: 30, pages_description: 20, sheets: 30, drawings_sheets: 2 },
  offices: [office], ep_states: [], ext_states: [], up_requested: false, entry_extended: {}, years_budgeted: 20, display_currency: "EUR", overrides: {}, ...extra,
});
const total = (s: Scenario) => calculate(s, data, "2026-12-20").lines.reduce((sum, line) => sum + line.amount, 0);

for (const [office, expected] of [["NAT-DE", 1120], ["NAT-PL", 3390], ["NAT-HU", 495000], ["BR", 11500], ["MX", 19164.02], ["AR", 829265.79]] as const) {
  test(`${office}: whole term, direct filing`, () => expect(total(scenario(office))).toBeCloseTo(expected, 2));
}

test("PCT route: Germany and Oman pay their national phase amounts", () => {
  expect(total(scenario("NAT-DE", { route: "pct", ro: "EP", isa: "EP" }))).toBe(1130);
  expect(total(scenario("OM", { route: "pct", ro: "EP", isa: "EP" }))).toBe(6200);
});

test("years stop at the longest term chosen", () => {
  expect(normalise(scenario("NAT-DE"), data).years_budgeted).toBe(10);
  expect(normalise(scenario("NAT-DE", { offices: ["NAT-DE", "BR"] }), data).years_budgeted).toBe(15);
});

test("a country not yet approved is not offered", () => {
  countries["NAT-DE"].approved_on = null;
  expect(supportsModel("NAT-DE")).toBe(false);
  expect(normalise(scenario("NAT-DE"), data).offices).toEqual([]);
  expect(supportsModel("JP")).toBe(true);
});
