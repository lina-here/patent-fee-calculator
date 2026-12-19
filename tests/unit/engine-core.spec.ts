import { expect, test } from "@playwright/test";
import { addDays, addMonths } from "../../site/src/engine/calendar";
import { evaluate } from "../../site/src/engine/conditions";
import { factsFor } from "../../site/src/engine/facts";
import { countsFor, quantityFor } from "../../site/src/engine/quantity";
import { usable } from "../../site/src/engine/states";
import type { Counts, FeeRecord, Office, Quantity, Scenario, Settings } from "../../site/src/engine/types";
import { versionFor } from "../../site/src/engine/versions";

// Synthetic records only: amounts and dates here are test fixtures, not fee data.

const settings: Settings = {
  stale_days: 45,
  within_bucket_months: 24,
  default_years: 20,
  rates_source: "ECB",
  priority_months: 12,
  priority_restoration_months: 2,
  patent_term_years: 20,
  compare_max: 4,
  settings_sources: {},
};

const counts: Counts = {
  claims_total: 0,
  claims_independent: 0,
  claims_multiple_dependent: 0,
  pages_total: 0,
  pages_description: 0,
  sheets: 0,
  drawings_sheets: 0,
};

function scenario(extra: Partial<Scenario> = {}): Scenario {
  return {
    id: "s",
    label: "synthetic",
    route: "pct",
    ro: "CH",
    isa: "ISA-EP",
    chapter2: false,
    filing_format: "xml",
    language: "en",
    priority_date: "2026-01-15",
    applicants: [{ kind: "company", nationality: "CH", residence: "CH" }],
    counts: { ...counts, claims_total: 25, claims_independent: 3, pages_total: 40 },
    offices: ["EP", "US"],
    ep_states: ["DE", "FR"],
    ext_states: ["MA"],
    up_requested: false,
    entry_extended: { EP: true },
    years_budgeted: 20,
    display_currency: "EUR",
    overrides: {},
    ...extra,
  };
}

function record(extra: Partial<FeeRecord> = {}): FeeRecord {
  return {
    id: "fee",
    stage: "filing",
    name: "Synthetic fee",
    versions: [{ amount: 100, currency: "EUR", valid_from: "2026-01-01" }],
    due: { base: "filing", months: 0 },
    sources: [{ url: "https://example.org", part: "x", page_updated: "2026-01-01" }],
    checked_on: "2026-12-01",
    ...extra,
  };
}

function office(approved_on: string | null): Office {
  return {
    code: "EP",
    name: "Synthetic office",
    kind: "regional",
    roles: ["DO"],
    guide_url: "https://example.org/guide",
    schedule_url: "https://example.org/schedule",
    gate: { approved_on, approved_by: approved_on ? "Lina" : null, sheet: null },
  };
}

test.describe("quantity bands", () => {
  test("claims over 20: 20 -> 0, 21 -> 1", () => {
    const q = { measure: "claims_total" as const, over: 20 };
    expect(quantityFor(q, { ...counts, claims_total: 20 })).toBe(0);
    expect(quantityFor(q, { ...counts, claims_total: 21 })).toBe(1);
  });

  test("tiers over 15 upto 50 and over 50: 15 -> 0/0, 50 -> 35/0, 51 -> 35/1", () => {
    const lower = { measure: "claims_total" as const, over: 15, upto: 50 };
    const upper = { measure: "claims_total" as const, over: 50 };
    const at = (n: number) => [lower, upper].map((q) => quantityFor(q, { ...counts, claims_total: n }));
    expect(at(15)).toEqual([0, 0]);
    expect(at(50)).toEqual([35, 0]);
    expect(at(51)).toEqual([35, 1]);
  });

  test("block 50 over 100: 101 -> 1, 150 -> 1, 151 -> 2", () => {
    const q = { measure: "pages_total" as const, over: 100, block: 50 };
    expect(quantityFor(q, { ...counts, pages_total: 100 })).toBe(0);
    expect(quantityFor(q, { ...counts, pages_total: 101 })).toBe(1);
    expect(quantityFor(q, { ...counts, pages_total: 150 })).toBe(1);
    expect(quantityFor(q, { ...counts, pages_total: 151 })).toBe(2);
  });

  test("whole blocks only: 101 -> 0, 150 -> 1, 160 -> 1, 200 -> 2 (IL size fee)", () => {
    const q = { measure: "pages_total" as const, over: 100, block: 50, whole_blocks: true };
    expect(quantityFor(q, { ...counts, pages_total: 101 })).toBe(0);
    expect(quantityFor(q, { ...counts, pages_total: 150 })).toBe(1);
    expect(quantityFor(q, { ...counts, pages_total: 160 })).toBe(1);
    expect(quantityFor(q, { ...counts, pages_total: 200 })).toBe(2);
  });

  test("measure list: counts summed, then over and upto", () => {
    const q: Quantity = { measure: ["pages_description", "drawings_sheets"], over: 30, upto: 300 };
    const at = (description: number, drawings: number) =>
      quantityFor(q, { ...counts, pages_description: description, drawings_sheets: drawings });
    expect(at(25, 5)).toBe(0);
    expect(at(25, 6)).toBe(1);
    expect(at(290, 20)).toBe(270);
  });

  test("measure list naming a missing count: error", () => {
    expect(() => quantityFor({ measure: ["pages_description", "states_designated"], over: 0 }, counts)).toThrow(
      "states_designated",
    );
  });

  test("no quantity: 1", () => {
    expect(quantityFor(undefined, counts)).toBe(1);
  });

  test("states measures come from the scenario's state lists", () => {
    const c = countsFor(scenario(), "EP", "entry");
    expect(quantityFor({ measure: "states_designated", over: 0 }, c)).toBe(2);
    expect(quantityFor({ measure: "states_extension", over: 0 }, c)).toBe(1);
  });

  test("states measure without state counts: throws", () => {
    expect(() => quantityFor({ measure: "states_designated", over: 0 }, counts)).toThrow(/states_designated/);
  });
});

test.describe("versions", () => {
  const changing = record({
    versions: [
      { amount: 100, currency: "EUR", valid_from: "2026-01-01", valid_to: "2027-03-31" },
      { amount: 120, currency: "EUR", valid_from: "2027-04-01" },
    ],
  });
  const today = "2026-12-10";

  test("picked by due date: 2027-05-01 uses the new amount", () => {
    expect(versionFor(changing, "2027-05-01", undefined, today, settings)?.version.amount).toBe(120);
    expect(versionFor(changing, "2027-03-31", undefined, today, settings)?.version.amount).toBe(100);
    expect(versionFor(changing, "2026-01-01", undefined, today, settings)?.version.amount).toBe(100);
  });

  test("before the first version: null", () => {
    expect(versionFor(changing, "2025-12-31", undefined, today, settings)).toBeNull();
  });

  test("in a gap between versions: null", () => {
    const gapped = record({
      versions: [
        { amount: 100, currency: "EUR", valid_from: "2026-01-01", valid_to: "2026-06-30" },
        { amount: 120, currency: "EUR", valid_from: "2026-08-01" },
      ],
    });
    expect(versionFor(gapped, "2026-07-15", undefined, today, settings)).toBeNull();
  });

  test("held flat only past the within window on an open-ended last version", () => {
    // today 2026-12-10 + 24 months = 2028-12-10, last day inside the window
    expect(versionFor(changing, "2028-12-10", undefined, today, settings)?.held_flat).toBe(false);
    expect(versionFor(changing, "2028-12-11", undefined, today, settings)).toEqual({
      version: changing.versions[1],
      held_flat: true,
    });
    expect(versionFor(changing, "2027-03-31", undefined, today, settings)?.held_flat).toBe(false);
  });

  test("closed last version: due after valid_to -> null, never held flat", () => {
    const closed = record({
      versions: [{ amount: 100, currency: "EUR", valid_from: "2026-01-01", valid_to: "2030-12-31" }],
    });
    expect(versionFor(closed, "2030-12-31", undefined, today, settings)).toEqual({
      version: closed.versions[0],
      held_flat: false,
    });
    expect(versionFor(closed, "2031-01-01", undefined, today, settings)).toBeNull();
  });

  test("several currencies at the date: currency chooses; omitted -> null", () => {
    const dual = record({
      versions: [
        { amount: 1000, currency: "CHF", valid_from: "2026-01-01" },
        { amount: 1100, currency: "USD", valid_from: "2026-01-01", valid_to: "2026-06-30" },
        { amount: 1150, currency: "USD", valid_from: "2026-07-01" },
      ],
    });
    expect(versionFor(dual, "2026-08-01", "USD", today, settings)?.version.amount).toBe(1150);
    expect(versionFor(dual, "2026-08-01", "CHF", today, settings)?.version.amount).toBe(1000);
    expect(versionFor(dual, "2026-08-01", "EUR", today, settings)).toBeNull();
    expect(versionFor(dual, "2026-08-01", undefined, today, settings)).toBeNull();
  });

  test("currency omitted with one currency at the date: picks it", () => {
    const later = record({
      versions: [
        { amount: 1000, currency: "CHF", valid_from: "2026-01-01" },
        { amount: 1100, currency: "USD", valid_from: "2027-01-01" },
      ],
    });
    expect(versionFor(later, "2026-08-01", undefined, today, settings)?.version.currency).toBe("CHF");
  });
});

test.describe("conditions", () => {
  const facts = factsFor(scenario(), "EP");

  test("undefined condition: true", () => {
    expect(evaluate(undefined, facts)).toBe(true);
  });

  test("contains on ep_states", () => {
    expect(evaluate({ fact: "ep_states", contains: "DE" }, facts)).toBe(true);
    expect(evaluate({ fact: "ep_states", contains: "IT" }, facts)).toBe(false);
  });

  test("in, eq, gt and friends", () => {
    expect(evaluate({ fact: "entry_office", in: ["EP", "US"] }, facts)).toBe(true);
    expect(evaluate({ fact: "entry_office", in: ["US"] }, facts)).toBe(false);
    expect(evaluate({ fact: "route", eq: "pct" }, facts)).toBe(true);
    expect(evaluate({ fact: "years_budgeted", gt: 19 }, facts)).toBe(true);
    expect(evaluate({ fact: "years_budgeted", gt: 20 }, facts)).toBe(false);
    expect(evaluate({ fact: "years_budgeted", gte: 20 }, facts)).toBe(true);
    expect(evaluate({ fact: "years_budgeted", lt: 20 }, facts)).toBe(false);
    expect(evaluate({ fact: "years_budgeted", lte: 20 }, facts)).toBe(true);
  });

  test("all, any, not", () => {
    const de = { fact: "ep_states", contains: "DE" };
    const it = { fact: "ep_states", contains: "IT" };
    expect(evaluate({ all: [de, it] }, facts)).toBe(false);
    expect(evaluate({ all: [de, { not: it }] }, facts)).toBe(true);
    expect(evaluate({ any: [de, it] }, facts)).toBe(true);
    expect(evaluate({ any: [it] }, facts)).toBe(false);
    expect(evaluate({ not: de }, facts)).toBe(false);
  });

  test("missing fact: comparisons false", () => {
    expect(evaluate({ fact: "iper_favourable", eq: true }, facts)).toBe(false);
    expect(evaluate({ fact: "iper_favourable", in: [true] }, facts)).toBe(false);
    expect(evaluate({ fact: "iper_favourable", gt: 0 }, facts)).toBe(false);
    expect(evaluate({ fact: "iper_favourable", contains: "x" }, facts)).toBe(false);
  });
});

test.describe("factsFor", () => {
  test("entry_extended per office; entry_office = office", () => {
    const s = scenario();
    expect(factsFor(s, "EP").entry_extended).toBe(true);
    expect(factsFor(s, "EP").entry_office).toBe("EP");
    expect(factsFor(s, "US").entry_extended).toBe(false);
    expect(factsFor(s, "US").entry_office).toBe("US");
  });

  test("scenario facts copied", () => {
    const f = factsFor(scenario(), "EP");
    expect(f.route).toBe("pct");
    expect(f.ro).toBe("CH");
    expect(f.ep_states).toEqual(["DE", "FR"]);
    expect(f.up_requested).toBe(false);
    expect(f.years_budgeted).toBe(20);
  });
});

test.describe("countsFor", () => {
  test("claims_dependent = total - independent, never below 0", () => {
    const s = scenario();
    s.counts.claims_total = 15;
    s.counts.claims_independent = 2;
    expect(countsFor(s, "MD", "examination").claims_dependent).toBe(13);
    s.counts.claims_independent = 20;
    expect(countsFor(s, "MD", "examination").claims_dependent).toBe(0);
  });

  const s = scenario({
    overrides: {
      EP: { counts: { claims_total: 18, pages_total: 30 }, grant_counts: { claims_total: 12 } },
      JP: { counts: { claims_total: 22 } },
    },
  });

  test("no override: global counts", () => {
    expect(countsFor(s, "US", "entry").claims_total).toBe(25);
    expect(countsFor(s, "US", "grant").claims_total).toBe(25);
  });

  test("office counts override global", () => {
    const c = countsFor(s, "EP", "entry");
    expect(c.claims_total).toBe(18);
    expect(c.pages_total).toBe(30);
    expect(c.claims_independent).toBe(3);
  });

  test("grant stage: grant_counts over office counts over global", () => {
    const c = countsFor(s, "EP", "grant");
    expect(c.claims_total).toBe(12);
    expect(c.pages_total).toBe(30);
    expect(c.claims_independent).toBe(3);
  });

  test("priority_claims absent (scenario saved before the count existed): 0", () => {
    expect(countsFor(s, "US", "entry").priority_claims).toBe(0);
    expect(countsFor(scenario({ counts: { ...counts, priority_claims: 2 } }), "US", "entry").priority_claims).toBe(2);
  });

  test("grant stage without grant_counts: office counts", () => {
    expect(countsFor(s, "JP", "grant").claims_total).toBe(22);
  });
});

test.describe("record states", () => {
  const today = "2026-12-10";

  test("held: not used", () => {
    expect(usable(record({ held: { reason: "sources disagree" } }), office("2026-12-01"), today, settings)).toEqual({
      use: false,
      flag: "held",
    });
  });

  test("unapproved office: not covered", () => {
    expect(usable(record(), office(null), today, settings)).toEqual({ use: false, flag: "not_covered" });
    expect(usable(record({ held: { reason: "x" } }), office(null), today, settings)).toEqual({
      use: false,
      flag: "not_covered",
    });
  });

  test("checked_on older than stale_days: stale, still used", () => {
    // 2026-12-10 - 45 days = 2026-10-26
    expect(usable(record({ checked_on: "2026-10-26" }), office("2026-12-01"), today, settings)).toEqual({ use: true });
    expect(usable(record({ checked_on: "2026-10-25" }), office("2026-12-01"), today, settings)).toEqual({
      use: true,
      flag: "stale",
    });
  });

  test("fresh approved record: used, no flag", () => {
    expect(usable(record(), office("2026-12-01"), today, settings)).toEqual({ use: true });
  });
});

test.describe("calendar", () => {
  test("addMonths clamps to the target month's last day", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2027-01-31", 13)).toBe("2028-02-29");
    expect(addMonths("2026-12-10", 24)).toBe("2028-12-10");
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
  });

  test("addDays crosses month and year ends", () => {
    expect(addDays("2026-12-10", -45)).toBe("2026-10-26");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});
