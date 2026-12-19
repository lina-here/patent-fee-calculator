import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  decodeComparison,
  decodeHash,
  encodeComparison,
  encodeHash,
  type FactDefinitions,
  isRealDate,
  isScenario,
} from "../../site/src/ui/state";
import type { Scenario } from "../../site/src/engine/types";

// Scenario shape checks against the real facts.json; the years bound is a test value, not the data's.
const facts = JSON.parse(readFileSync(path.resolve("site/data/facts.json"), "utf-8")) as FactDefinitions;
const limits = { patent_term_years: 20 };
const compareLimits = { ...limits, compare_max: 3 };

const base: Scenario = {
  id: "s",
  label: "",
  route: "pct",
  ro: "US",
  isa: "US",
  chapter2: true,
  iper_favourable: false,
  filing_format: "xml",
  language: "en",
  priority_date: "2026-03-02",
  applicants: [{ kind: "company", nationality: "US", residence: "US", licensed_to_large: false }],
  counts: {
    claims_total: 1,
    claims_independent: 1,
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
  display_currency: "EUR",
  overrides: {},
};

test("scenario check: version absent or advanced, nothing else", () => {
  expect(isScenario({ ...base, version: "advanced" }, facts, limits)).toBe(true);
  for (const version of ["simple", "Advanced", "", true, 1]) expect(isScenario({ ...base, version }, facts, limits)).toBe(false);
});

test("real dates only, with four-digit years", () => {
  expect(isRealDate("2028-02-29")).toBe(true);
  expect(isRealDate("9999-12-31")).toBe(true);
  expect(isRealDate("2026-02-30")).toBe(false);
  expect(isRealDate("2026-13-01")).toBe(false);
  expect(isRealDate("20266-03-02")).toBe(false);
  expect(isRealDate("0050-03-02")).toBe(false);
  expect(isRealDate("")).toBe(false);
});

test("scenario check rejects impossible dates and years outside 1..patent term", () => {
  expect(isScenario(base, facts, limits)).toBe(true);
  expect(isScenario({ ...base, priority_date: "2026-02-30" }, facts, limits)).toBe(false);
  expect(isScenario({ ...base, priority_date: "20266-03-02" }, facts, limits)).toBe(false);
  expect(isScenario({ ...base, intl_filing_date: "2027-02-29" }, facts, limits)).toBe(false);
  expect(isScenario({ ...base, years_budgeted: 21 }, facts, limits)).toBe(false);
  expect(isScenario({ ...base, years_budgeted: 1_000_000 }, facts, limits)).toBe(false);
  expect(isScenario({ ...base, years_budgeted: 0 }, facts, limits)).toBe(false);
  expect(isScenario({ ...base, iper_favourable: "yes" }, facts, limits)).toBe(false);
  expect(isScenario({ ...base, include_renewals: "no" }, facts, limits)).toBe(false);
});

test("include_renewals: absent or boolean accepted; hash round-trips it", () => {
  expect(isScenario({ ...base, include_renewals: true }, facts, limits)).toBe(true);
  expect(isScenario({ ...base, include_renewals: false }, facts, limits)).toBe(true);
  const off = { ...base, include_renewals: false };
  expect(decodeHash(encodeHash(off), facts, limits)).toEqual(off);
});

test("hash round-trips iper_favourable and a false applicant answer", () => {
  expect(decodeHash(encodeHash(base), facts, limits)).toEqual(base);
  const favourable = { ...base, iper_favourable: true };
  expect(decodeHash(encodeHash(favourable), facts, limits)).toEqual(favourable);
});

test("member_states: absent or lists of codes by office; hash round-trips them", () => {
  const chosen: Scenario = { ...base, offices: ["AP"], member_states: { AP: ["KE", "UG"] } };
  expect(isScenario(chosen, facts, limits)).toBe(true);
  expect(isScenario({ ...base, member_states: { AP: "KE" } }, facts, limits)).toBe(false);
  expect(decodeHash(encodeHash(chosen), facts, limits)).toEqual(chosen);
});

test("a hash that is not a scenario hash reads as empty", () => {
  expect(decodeHash("#results", facts, limits)).toBe("empty");
  expect(decodeHash("", facts, limits)).toBe("empty");
  expect(decodeHash("#s=not-a-scenario", facts, limits)).toBe("invalid");
});

test("comparison hash: one scenario keeps #s=, more use #c= and round-trip", () => {
  expect(encodeComparison({ active: 0, scenarios: [base] })).toBe(encodeHash(base));
  expect(decodeComparison(encodeHash(base), facts, compareLimits)).toEqual({ active: 0, scenarios: [base] });
  const pair = { active: 1, scenarios: [base, { ...base, label: "Other" }] };
  const hash = encodeComparison(pair);
  expect(hash.startsWith("#c=")).toBe(true);
  expect(decodeComparison(hash, facts, compareLimits)).toEqual(pair);
  expect(decodeComparison("#results", facts, compareLimits)).toBe("empty");
});

test("comparison hash refused: over compare_max, active out of range, a bad scenario, an unknown key", () => {
  const read = (value: unknown) =>
    decodeComparison(`#c=${Buffer.from(JSON.stringify(value), "utf-8").toString("base64url")}`, facts, compareLimits);
  expect(read({ active: 0, scenarios: [base, base, base, base] })).toBe("invalid");
  expect(read({ active: 0, scenarios: [] })).toBe("invalid");
  expect(read({ active: 2, scenarios: [base, base] })).toBe("invalid");
  expect(read({ active: 0.5, scenarios: [base, base] })).toBe("invalid");
  expect(read({ active: 0, scenarios: [base, { ...base, years_budgeted: 0 }] })).toBe("invalid");
  expect(read({ active: 0, scenarios: [base], extra: true })).toBe("invalid");
  expect(decodeComparison("#c=not-a-comparison", facts, compareLimits)).toBe("invalid");
});

test("scenario check rejects an international filing date before the priority date; same day or later passes", () => {
  expect(isScenario({ ...base, intl_filing_date: "2026-03-01" }, facts, limits)).toBe(false);
  expect(isScenario({ ...base, intl_filing_date: "2026-03-02" }, facts, limits)).toBe(true);
  expect(isScenario({ ...base, intl_filing_date: "2027-03-02" }, facts, limits)).toBe(true);
});
