import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { calculate, matchesExample } from "../../site/src/engine/calculate";
import { convert } from "../../site/src/engine/currency";
import { loadDataset } from "../../site/src/engine/load";
import type { Dataset, FeeRecord, Office, OfficeFile, Reduction, Scenario } from "../../site/src/engine/types";

// Synthetic records only: amounts, periods, rates and rounding rules here are test fixtures, not fee data.

const today = "2026-12-10";
const checked = "2026-12-01";
const source = [{ url: "https://example.org", part: "x", page_updated: "2026-01-01" }];

function office(code: string, approved: boolean, kind: Office["kind"] = "national"): Office {
  return {
    code,
    name: code,
    kind,
    roles: ["DO"],
    guide_url: "https://example.org",
    schedule_url: "https://example.org",
    gate: approved
      ? { approved_on: "2026-12-01", approved_by: "Lina", sheet: "x" }
      : { approved_on: null, approved_by: null, sheet: null },
  };
}

function fee(id: string, amount: number, currency: string, extra: Partial<FeeRecord> = {}): FeeRecord {
  return {
    id,
    stage: "entry",
    name: id,
    versions: [{ amount, currency, valid_from: "2026-01-01" }],
    due: { base: "entry", months: 0 },
    sources: source,
    checked_on: checked,
    ...extra,
  };
}

const rounding: OfficeFile["rounding"] = {
  CHF: { step: 1, mode: "half_up", sources: source, checked_on: checked },
  USD: { step: 0.01, mode: "half_up", sources: source, checked_on: checked },
};

function file(code: string, fees: FeeRecord[], extra: Partial<OfficeFile> = {}): OfficeFile {
  return {
    office: code,
    timing: { entry_months: 30, grant_after_months: 36, sources: source, checked_on: checked },
    rounding,
    fees,
    reductions: [],
    assumptions: [],
    ...extra,
  };
}

function dataset(files: OfficeFile[], extra: Partial<Dataset> = {}): Dataset {
  return {
    settings: {
      stale_days: 45,
      within_bucket_months: 24,
      default_years: 20,
      rates_source: "ECB",
      priority_months: 12,
      priority_restoration_months: 2,
      patent_term_years: 20,
      compare_max: 4,
      settings_sources: {},
    },
    offices: [...files.map((f) => office(f.office, true)), office("XX", false)],
    files: Object.fromEntries(files.map((f) => [f.office, f])),
    rates: { source: "ECB", date: "2026-12-09", per_eur: { USD: 1.5, CHF: 0.9 } },
    examples: {},
    ...extra,
  };
}

// PCT, priority 2026-01-15: intl filing 2027-01-15, entry 2028-07-15, grant 2031-07-15.
function scenario(extra: Partial<Scenario> = {}): Scenario {
  return {
    id: "s",
    label: "synthetic",
    route: "pct",
    chapter2: false,
    filing_format: "xml",
    language: "en",
    priority_date: "2026-01-15",
    applicants: [{ kind: "company", nationality: "CH", residence: "CH" }],
    counts: {
      claims_total: 23,
      claims_independent: 1,
      claims_multiple_dependent: 0,
      pages_total: 30,
      pages_description: 20,
      sheets: 30,
      drawings_sheets: 5,
    },
    offices: ["CH"],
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

const ids = (r: ReturnType<typeof calculate>) => r.lines.map((l) => l.fee_id);

test.describe("calculate", () => {
  test("member_states: a fee per state chosen at that office, one when none is chosen", () => {
    const data = dataset([file("AP", [fee("designation", 100, "CHF", { quantity: { measure: "member_states", over: 0 } })])]);
    const amount = (extra: Partial<Scenario>) => calculate(scenario({ offices: ["AP"], ...extra }), data, today).lines[0].amount;
    expect(amount({})).toBe(100);
    expect(amount({ member_states: { AP: ["KE", "UG", "ZM"] } })).toBe(300);
    expect(amount({ member_states: { EA: ["KZ", "AM"] } })).toBe(100);
  });

  test("payer_office RO: the line names the scenario's receiving Office", () => {
    const search = fee("search", 800, "CHF", { payer_office: "RO" });
    const r = calculate(scenario({ ro: "AT", isa: "EP", offices: [] }), dataset([file("ISA-EP", [search])]), today);
    expect(r.lines.map((line) => line.payer_office)).toEqual(["RO-AT"]);
  });

  test("held fee absent: no line, flagged held", () => {
    const data = dataset([file("CH", [fee("national", 1000, "CHF"), fee("disputed", 500, "CHF", { held: { reason: "x" } })])]);
    const r = calculate(scenario(), data, today);
    expect(ids(r)).toEqual(["national"]);
    expect(r.flags).toContainEqual({ office: "CH", fee_id: "disputed", flag: "held" });
    expect(r.totals.by_currency.CHF).toEqual({ within: 1000, projected: 0 });
  });

  test("held record that does not apply (when false, outside the budget): no held flag", () => {
    const fees = [
      fee("national", 1000, "CHF"),
      fee("other_route", 500, "CHF", { held: { reason: "x" }, when: { fact: "route", eq: "direct" } }),
      fee("too_late", 500, "CHF", { held: { reason: "x" }, due: { base: "entry", months: 600 } }),
      fee("applies", 500, "CHF", { held: { reason: "x" } }),
    ];
    const r = calculate(scenario(), dataset([file("CH", fees)]), today);
    expect(r.flags).toEqual([{ office: "CH", fee_id: "applies", flag: "held" }]);
    expect(ids(r)).toEqual(["national"]);
  });

  test("PCT international filing date before the priority date: RangeError naming both dates", () => {
    const data = dataset([file("CH", [fee("national", 1000, "CHF")])]);
    const run = () => calculate(scenario({ intl_filing_date: "2025-06-01" }), data, today);
    expect(run).toThrow(RangeError);
    expect(run).toThrow(/2025-06-01.*2026-01-15|2026-01-15.*2025-06-01/);
    expect(calculate(scenario({ intl_filing_date: "2026-01-15" }), data, today).lines).toHaveLength(1); // same day: PCT first filing
  });

  test("international filing after the priority year, within the restoration window: restoration assumption", () => {
    const data = dataset([file("CH", [fee("national", 1000, "CHF")])]);
    const restored = calculate(scenario({ intl_filing_date: "2027-02-15" }), data, today);
    expect(restored.assumptions).toContain(
      "Filed after the priority year: restoration of priority assumed granted and recognised; its fee not included",
    );
    expect(restored.flags).toEqual([{ flag: "priority_restored" }]); // shown on screen, CSV and print
    const onTime = calculate(scenario({ intl_filing_date: "2027-01-15" }), data, today);
    expect(onTime.assumptions.some((a) => a.startsWith("Filed after the priority year"))).toBe(false);
    const lost = calculate(scenario({ intl_filing_date: "2027-03-16" }), data, today);
    expect(lost.assumptions.some((a) => a.startsWith("Filed after the priority year"))).toBe(false);
  });

  test("unapproved office and office without a file: not_covered, no lines", () => {
    const data = dataset([file("CH", [fee("national", 1000, "CHF")])]);
    data.files.XX = file("XX", [fee("national", 700, "CHF")]);
    const r = calculate(scenario({ offices: ["CH", "XX", "ZZ"] }), data, today);
    expect(r.not_covered).toEqual(["IB", "XX", "ZZ"]); // PCT route needs IB: no file here
    expect(r.lines.map((l) => l.office)).toEqual(["CH"]);
  });

  test("EP states: a state with a file applies, one without is not covered; extension states without a file skipped", () => {
    const data = dataset([file("CH", [fee("national", 1000, "CHF")]), file("LI", [fee("validation", 50, "CHF")])]);
    const r = calculate(scenario({ offices: [], ep_states: ["LI", "MC"], ext_states: ["BA"] }), data, today);
    expect(r.lines.map((l) => `${l.office}/${l.fee_id}`)).toEqual(["LI/validation"]);
    expect(r.not_covered).toEqual(["IB", "MC"]); // BA: extension fees are EP-file records
  });

  test("held flat label: projected line past the last version carries held_flat", () => {
    const renewal = fee("renewal", 400, "CHF", { stage: "renewal", due: { base: "grant", months: 0 } });
    const r = calculate(scenario(), dataset([file("CH", [fee("national", 1000, "CHF"), renewal])]), today);
    const line = r.lines.find((l) => l.fee_id === "renewal")!;
    expect(line.due).toBe("2031-07-15");
    expect(line.held_flat).toBe(true);
    expect(line.bucket).toBe("projected");
    expect(r.lines.find((l) => l.fee_id === "national")!.held_flat).toBeUndefined();
    expect(r.totals.by_currency.CHF).toEqual({ within: 1000, projected: 400 });
  });

  test("include_renewals false: no renewal lines, totals or flags; absent or true keeps them", () => {
    const renewal = fee("renewal", 400, "CHF", { stage: "renewal", due: { base: "grant", months: 0 } });
    const heldRenewal = fee("renewal_held", 90, "CHF", {
      stage: "renewal",
      due: { base: "grant", months: 0 },
      held: { reason: "x" },
    });
    const data = dataset([file("CH", [fee("national", 1000, "CHF"), renewal, heldRenewal])]);
    const off = calculate(scenario({ include_renewals: false }), data, today);
    expect(ids(off)).toEqual(["national"]);
    expect(off.totals.by_currency.CHF).toEqual({ within: 1000, projected: 0 });
    expect(off.flags.some((f) => "fee_id" in f && f.fee_id === "renewal_held")).toBe(false);
    expect(ids(calculate(scenario({ include_renewals: true }), data, today))).toEqual(["national", "renewal"]);
    expect(ids(calculate(scenario(), data, today))).toEqual(["national", "renewal"]);
  });

  test("credit line subtracts", () => {
    const data = dataset([file("CH", [fee("national", 1000, "CHF"), fee("refund", 300, "CHF", { credit: true })])]);
    const r = calculate(scenario(), data, today);
    const credit = r.lines.find((l) => l.fee_id === "refund")!;
    expect(credit.amount).toBe(-300);
    expect(credit.credit).toBe(true);
    expect(r.totals.by_currency.CHF.within).toBe(700);
    expect(r.timeline).toEqual([{ year: 2028, by_currency: { CHF: 700 } }]);
  });

  test.describe("credit gated by a reduction's eligibility (credit_if)", () => {
    const micro: Reduction = {
      id: "micro",
      applies_to: ["national"],
      pct: 30,
      eligibility: { fact: "applicant.employees", lt: 10 },
      join: "all",
      order: 1,
      stacks: true,
      facts_needed: ["applicant.employees"],
      explain: "Micro-entity reduction.",
      sources: source,
      checked_on: checked,
    };
    const gated = (employees?: number) => {
      const offset = fee("offset", 300, "CHF", { credit: true, credit_if: "micro" });
      const data = dataset([file("CH", [fee("national", 1000, "CHF"), offset], { reductions: [micro] })]);
      const applicant = { kind: "company" as const, nationality: "CH", residence: "CH", ...(employees === undefined ? {} : { employees }) };
      return calculate(scenario({ applicants: [applicant] }), data, today).lines.find((l) => l.fee_id === "offset")!;
    };

    test("applicant qualifies: the credit subtracts", () => {
      const line = gated(5);
      expect(line.amount).toBe(-300);
      expect(line.refused).toEqual([]);
    });

    test("applicant does not qualify: 0, refused not_eligible", () => {
      const line = gated(50);
      expect(line.amount).toBe(0);
      expect(line.refused).toMatchObject([{ id: "micro", reason: "not_eligible", applicant: 0 }]);
    });

    test("fact missing: 0, refused missing_fact naming it, never assumed", () => {
      const line = gated(undefined);
      expect(line.amount).toBe(0);
      expect(line.refused).toMatchObject([{ id: "micro", reason: "missing_fact", fact: "applicant.employees", applicant: 0 }]);
    });
  });

  test.describe("credit gated by applicant facts on the fee itself (credit_eligibility)", () => {
    const eligibility: FeeRecord["credit_eligibility"] = {
      eligibility: {
        all: [
          { fact: "applicant.residence", in: ["CH", "DE"] },
          { fact: "applicant.employees", lt: 250 }, // unit
        ],
      },
      join: "all",
      facts_needed: ["applicant.residence", "applicant.employees"],
      explain: "Small residents.",
    };
    const gated = (applicants: Scenario["applicants"], language = "de") => {
      const compensation = fee("compensation", 500, "CHF", {
        credit: true,
        credit_eligibility: eligibility,
        when: { fact: "language", in: ["de"] },
      });
      const data = dataset([file("CH", [fee("national", 1000, "CHF"), compensation])]);
      return calculate(scenario({ applicants, language }), data, today).lines.find((l) => l.fee_id === "compensation");
    };
    const small = { name: "Small AG", kind: "company" as const, nationality: "CH", residence: "CH", employees: 5 };
    const large = { name: "Large AG", kind: "company" as const, nationality: "CH", residence: "CH", employees: 5000 }; // unit

    test("the one applicant qualifies: the credit subtracts", () => {
      const line = gated([small])!;
      expect(line.amount).toBe(-500); // unit
      expect(line.refused).toEqual([]);
    });

    test("two applicants, one large: 0, refused not_eligible naming that applicant", () => {
      const line = gated([small, large])!;
      expect(line.amount).toBe(0);
      expect(line.refused).toMatchObject([{ id: "compensation", reason: "not_eligible", applicant: 1 }]);
      expect(line.refused[0].why).toContain("Large AG");
    });

    test("employees missing: 0, refused missing_fact naming it, never assumed", () => {
      const line = gated([{ kind: "company", nationality: "CH", residence: "CH" }])!;
      expect(line.amount).toBe(0);
      expect(line.refused).toMatchObject([
        { id: "compensation", reason: "missing_fact", fact: "applicant.employees", applicant: 0 },
      ]);
    });

    test("no applicants entered: 0, refused missing_fact", () => {
      const line = gated([])!;
      expect(line.amount).toBe(0);
      expect(line.refused).toMatchObject([{ id: "compensation", reason: "missing_fact" }]);
    });

    test("the fee's own when still applies: language en gives no line", () => {
      expect(gated([small], "en")).toBeUndefined();
    });
  });

  test.describe("credit withheld while another file's reduction may apply (credit_unless)", () => {
    const lowIncome: Reduction = {
      id: "low_income",
      applies_to: ["search"],
      pct: 75,
      eligibility: { fact: "applicant.employees", lt: 10 },
      join: "all",
      order: 1,
      stacks: true,
      facts_needed: ["applicant.employees"],
      explain: "Search fee reduction.",
      sources: source,
      checked_on: checked,
    };
    const gated = (employees?: number) => {
      const offset = fee("offset", 300, "CHF", { credit: true, credit_unless: { office: "ISA-CH", reduction: "low_income" } });
      const isa = file("ISA-CH", [fee("search", 1000, "CHF")], { reductions: [lowIncome] });
      const data = dataset([file("CH", [fee("national", 1000, "CHF"), offset]), isa]);
      const applicant = { kind: "company" as const, nationality: "CH", residence: "CH", ...(employees === undefined ? {} : { employees }) };
      return calculate(scenario({ applicants: [applicant] }), data, today).lines.find((l) => l.fee_id === "offset")!;
    };

    test("reduction does not apply: the credit subtracts", () => {
      const line = gated(50);
      expect(line.amount).toBe(-300);
      expect(line.refused).toEqual([]);
    });

    test("reduction applies: 0, refused naming it", () => {
      const line = gated(5);
      expect(line.amount).toBe(0);
      expect(line.refused).toMatchObject([{ id: "low_income", reason: "offset_withheld" }]);
    });

    test("reduction undecided (fact missing): 0, refused missing_fact naming it", () => {
      const line = gated(undefined);
      expect(line.amount).toBe(0);
      expect(line.refused).toMatchObject([{ id: "low_income", reason: "missing_fact", fact: "applicant.employees", applicant: 0 }]);
    });
  });

  test.describe("credit capped at the listed fees' amounts (credit_cap)", () => {
    const quarter: Reduction = {
      id: "quarter",
      applies_to: ["exam"],
      pct: 75,
      eligibility: { fact: "route", eq: "pct" },
      join: "all",
      order: 1,
      stacks: true,
      facts_needed: [],
      explain: "Examination fee reduced by 75%.",
      sources: source,
      checked_on: checked,
    };
    const run = (exam: FeeRecord) => {
      const offset = fee("offset", 300, "CHF", { credit: true, credit_cap: ["exam", "other_exam"] });
      const data = dataset([file("CH", [offset, exam, fee("national", 1000, "CHF")], { reductions: [quarter] })]);
      return calculate(scenario(), data, today);
    };
    const offset = (r: ReturnType<typeof calculate>) => r.lines.find((l) => l.fee_id === "offset")!;

    test("cap below the credit: credit cut to the listed fee after reductions, marked capped", () => {
      const r = run(fee("exam", 1000, "CHF")); // 1000 - 75% = 250 < 300
      expect(offset(r).amount).toBe(-250);
      expect(offset(r).capped).toBe(true);
      expect(r.totals.by_currency.CHF.within).toBe(1000);
    });

    test("cap above the credit: full credit, not marked capped", () => {
      const r = run(fee("exam", 1600, "CHF")); // 400 > 300
      expect(offset(r).amount).toBe(-300);
      expect(offset(r).capped).toBeUndefined();
    });

    test("no listed fee has a line: nothing to set the credit against, no credit line", () => {
      const r = run(fee("exam", 1000, "CHF", { when: { fact: "route", eq: "direct" } }));
      expect(ids(r)).toEqual(["national"]);
      expect(r.totals.by_currency.CHF.within).toBe(1000);
    });

    test("listed fee reduced to 0: credit capped at 0, marked capped", () => {
      const free: Reduction = { ...quarter, id: "free", pct: 100 };
      const offsetFee = fee("offset", 300, "CHF", { credit: true, credit_cap: ["exam"] });
      const data = dataset([file("CH", [offsetFee, fee("exam", 1000, "CHF")], { reductions: [free] })]);
      const r = calculate(scenario(), data, today);
      expect(offset(r).amount).toBe(0);
      expect(offset(r).capped).toBe(true);
    });

    test("several listed fees: cap is their sum", () => {
      const r = run(fee("exam", 800, "CHF")); // exam 200 after 75%; other_exam absent
      expect(offset(r).amount).toBe(-200);
      const offsetFee = fee("offset", 300, "CHF", { credit: true, credit_cap: ["exam", "other_exam"] });
      const fees = [offsetFee, fee("exam", 800, "CHF"), fee("other_exam", 50, "CHF")];
      const summed = calculate(scenario(), dataset([file("CH", fees, { reductions: [quarter] })]), today);
      expect(offset(summed).amount).toBe(-250); // 200 + 50
      expect(offset(summed).capped).toBe(true);
    });

    test("cap equal to the credit: full credit, not marked capped", () => {
      const r = run(fee("exam", 1200, "CHF")); // 300 = 300
      expect(offset(r).amount).toBe(-300);
      expect(offset(r).capped).toBeUndefined();
    });

    test("listed fee in another currency does not count toward the cap", () => {
      const r = run(fee("exam", 1000, "USD")); // USD line only: no CHF target
      expect(ids(r)).toEqual(["exam", "national"]);
      expect(r.totals.by_currency.CHF.within).toBe(1000);
      expect(r.totals.by_currency.USD.within).toBe(250);
    });
  });

  test("priced_on intl_filing: version picked by the international filing date, not the due date", () => {
    const versions = [
      { amount: 100, currency: "CHF", valid_from: "2026-01-01", valid_to: "2026-12-31" },
      { amount: 200, currency: "CHF", valid_from: "2027-01-01" },
    ];
    const data = dataset([file("CH", [fee("offset", 0, "CHF", { versions, credit: true, priced_on: "intl_filing" })])]);
    const amount = (extra: Partial<Scenario>) => calculate(scenario(extra), data, today).lines[0].amount;
    expect(amount({})).toBe(-200); // intl filing 2027-01-15
    expect(amount({ intl_filing_date: "2026-12-01" })).toBe(-100); // due (entry 2028) would pick 200
  });

  test("priced_on intl_filing: an amount-type reduction's version is picked by the same date as the fee's", () => {
    const versions = [
      { amount: 100, currency: "CHF", valid_from: "2026-01-01", valid_to: "2026-12-31" },
      { amount: 200, currency: "CHF", valid_from: "2027-01-01" },
    ];
    const reducedAmounts: Reduction = {
      id: "reduced",
      applies_to: ["priced"],
      amount_versions: [
        { amount: 80, currency: "CHF", valid_from: "2026-01-01", valid_to: "2026-12-31" },
        { amount: 160, currency: "CHF", valid_from: "2027-01-01" },
      ],
      eligibility: { fact: "route", eq: "pct" },
      join: "all",
      order: 1,
      stacks: true,
      facts_needed: [],
      explain: "Reduced.",
      sources: source,
      checked_on: checked,
    };
    const priced = fee("priced", 0, "CHF", { versions, priced_on: "intl_filing" });
    const data = dataset([file("CH", [priced], { reductions: [reducedAmounts] })]);
    const line = calculate(scenario({ intl_filing_date: "2026-12-01" }), data, today).lines[0];
    expect(line.base_amount).toBe(100);
    expect(line.amount).toBe(80); // due (entry 2028) would pick 160 against a base of 100
  });

  test("extension state: covered through an approved EP, never on its own gate", () => {
    const states = file("BA", [fee("extension", 102, "CHF")]);
    const withEp = (approved: boolean): Dataset => ({
      ...dataset([file("EP", [fee("regional", 1000, "CHF")])]),
      offices: [office("EP", approved, "regional"), office("BA", false, "extension_state")],
      files: { EP: file("EP", [fee("regional", 1000, "CHF")]), BA: states },
    });
    const s = scenario({ offices: ["EP"], ext_states: ["BA"] });
    expect(calculate(s, withEp(true), today).lines.map((l) => `${l.office}/${l.fee_id}`)).toEqual(["EP/regional", "BA/extension"]);
    expect(calculate(s, withEp(false), today).not_covered).toEqual(["IB", "EP", "BA"]);
  });

  test("missing rate: converted total omits that line, partial, lists the currency", () => {
    const ib = file("IB", [fee("transmittal", 150, "USD", { stage: "international", due: { base: "intl_filing", months: 0 } })], {
      timing: undefined,
    });
    const data = dataset([file("CH", [fee("national", 1000, "CHF")]), ib], {
      rates: { source: "ECB", date: "2026-12-09", per_eur: { USD: 1.5 } },
    });
    const r = calculate(scenario({ display_currency: "EUR" }), data, today);
    expect(r.totals.display).toEqual({
      currency: "EUR",
      within: 100,
      projected: 0,
      partial: true,
      missing: ["CHF"],
      rate_date: "2026-12-09",
    });
  });

  test("office without timing: scenario dates only; a fee due on a base it lacks gives no line", () => {
    const ib = file(
      "IB",
      [
        fee("transmittal", 150, "USD", { stage: "international", due: { base: "intl_filing", months: 0 } }),
        fee("at_entry", 99, "USD", { due: { base: "entry", months: 0 } }),
        fee("at_grant", 99, "USD", { due: { base: "grant", months: 0 } }),
      ],
      { timing: undefined },
    );
    const r = calculate(scenario({ offices: [] }), dataset([ib]), today);
    expect(r.lines.map((l) => [l.fee_id, l.due])).toEqual([["transmittal", "2027-01-15"]]);
  });

  test("PCT authority files apply by scenario: RO, ISA, SISA, IPEA only with chapter2", () => {
    const intl = (code: string) =>
      file(code, [fee(`${code}-fee`, 10, "CHF", { due: { base: "intl_filing", months: 0 } })], { timing: undefined });
    const data = dataset(["IB", "RO-CH", "ISA-EP", "IPEA-EP", "SISA-AT"].map(intl));
    const without = calculate(scenario({ offices: [], ro: "CH", isa: "EP", ipea: "EP" }), data, today);
    expect(ids(without).sort()).toEqual(["IB-fee", "ISA-EP-fee", "RO-CH-fee"]);
    const all = calculate(scenario({ offices: [], ro: "CH", isa: "EP", ipea: "EP", chapter2: true, sis: "AT" }), data, today);
    expect(ids(all).sort()).toEqual(["IB-fee", "IPEA-EP-fee", "ISA-EP-fee", "RO-CH-fee", "SISA-AT-fee"]);
    const direct = calculate(scenario({ route: "direct", offices: [], ro: "CH", isa: "EP" }), data, today);
    expect(direct.lines).toEqual([]);
  });

  test("quantity fee: amount reduction per unit, then times quantity", () => {
    const claims = fee("claims", 100, "CHF", { quantity: { measure: "claims_total", over: 20 } });
    const reduced: Reduction = {
      id: "small",
      applies_to: ["claims"],
      amount_versions: [{ amount: 40, currency: "CHF", valid_from: "2026-01-01" }],
      eligibility: { fact: "route", eq: "pct" },
      join: "all",
      order: 1,
      stacks: true,
      facts_needed: [],
      explain: "x",
      sources: source,
      checked_on: checked,
    };
    const r = calculate(scenario(), dataset([file("CH", [claims], { reductions: [reduced] })]), today);
    const line = r.lines[0];
    expect([line.amount, line.base_amount]).toEqual([120, 300]);
    expect(line.reductions.map((x) => x.id)).toEqual(["small"]);
  });

  test("quantity fee: pct reduction on the line total, rounded once", () => {
    // per unit 10.01 * 0.5 = 5.005 -> 5.01, * 3 = 15.03; on the line 30.03 * 0.5 = 15.015 -> 15.02
    const claims = fee("claims", 10.01, "USD", { quantity: { measure: "claims_total", over: 20 } });
    const half: Reduction = {
      id: "half",
      applies_to: ["claims"],
      pct: 50,
      eligibility: { fact: "route", eq: "pct" },
      join: "all",
      order: 1,
      stacks: true,
      facts_needed: [],
      explain: "x",
      sources: source,
      checked_on: checked,
    };
    const r = calculate(scenario(), dataset([file("CH", [claims], { reductions: [half] })]), today);
    expect(r.lines[0].amount).toBe(15.02);
  });

  test("quantity 0: line omitted", () => {
    const claims = fee("claims", 100, "CHF", { quantity: { measure: "claims_total", over: 20 } });
    const s = scenario();
    s.counts.claims_total = 20;
    expect(calculate(s, dataset([file("CH", [claims])]), today).lines).toEqual([]);
  });

  test("priority claims: counted where the office's application claims priority; none on a first filing", () => {
    const priority = fee("priority", 80, "CHF", { quantity: { measure: "priority_claims", over: 0 }, due: { base: "filing", months: 0 } });
    const data = dataset([file("CH", [priority]), file("LI", [priority])]);
    const withClaims = (extra: Partial<Scenario> = {}) => {
      const s = scenario(extra);
      s.counts = { ...s.counts, priority_claims: 2 };
      return s;
    };
    const lines = (s: Scenario) => calculate(s, data, today).lines.map((l) => `${l.office}/${l.amount}`);
    expect(lines(withClaims())).toEqual(["CH/160"]);
    expect(lines(withClaims({ intl_filing_date: "2026-01-15" }))).toEqual([]); // PCT first filing: no priority
    expect(lines(withClaims({ route: "direct", ro: "CH", offices: ["CH", "LI"] }))).toEqual(["LI/160"]);
    expect(lines(scenario())).toEqual([]); // count absent (older saved scenario): 0
  });

  test("priority claims: an explicit per-office count wins over the forced 0 on a first filing", () => {
    const priority = fee("priority", 80, "CHF", { quantity: { measure: "priority_claims", over: 0 }, due: { base: "filing", months: 0 } });
    const data = dataset([file("CH", [priority])]);
    const s = scenario({ intl_filing_date: "2026-01-15", overrides: { CH: { counts: { priority_claims: 1 } } } });
    expect(calculate(s, data, today).lines.map((l) => `${l.office}/${l.amount}`)).toEqual(["CH/80"]);
  });

  test("several currencies in force: display currency when among them, else the record's first", () => {
    const both = fee("intl", 0, "CHF", {
      versions: [
        { amount: 1330, currency: "CHF", valid_from: "2026-01-01" },
        { amount: 1500, currency: "USD", valid_from: "2026-01-01" },
      ],
    });
    const data = dataset([file("CH", [both])]);
    expect(calculate(scenario({ display_currency: "USD" }), data, today).lines[0]).toMatchObject({ amount: 1500, currency: "USD" });
    expect(calculate(scenario({ display_currency: "EUR" }), data, today).lines[0]).toMatchObject({ amount: 1330, currency: "CHF" });
  });

  test("several currencies in force, display not among them: the currency of the earliest valid_from, not the first listed", () => {
    const both = fee("intl", 0, "CHF", {
      versions: [
        { amount: 1330, currency: "CHF", valid_from: "2026-03-01" },
        { amount: 1500, currency: "USD", valid_from: "2026-01-01" },
      ],
    });
    const r = calculate(scenario({ display_currency: "EUR" }), dataset([file("CH", [both])]), today);
    expect(r.lines[0]).toMatchObject({ amount: 1500, currency: "USD" });
  });

  test("no version in force on the due date: no line, flagged", () => {
    const late = fee("late", 10, "CHF", { versions: [{ amount: 10, currency: "CHF", valid_from: "2030-01-01" }] });
    const r = calculate(scenario(), dataset([file("CH", [late])]), today);
    expect(r.lines).toEqual([]);
    expect(r.flags).toContainEqual({ office: "CH", fee_id: "late", flag: "no_amount" });
  });

  test("stale record: used, line flagged", () => {
    const old = fee("old", 10, "CHF", { checked_on: "2026-01-01" });
    const r = calculate(scenario(), dataset([file("CH", [old])]), today);
    expect(r.lines[0].flag).toBe("stale");
    expect(r.flags).toContainEqual({ office: "CH", fee_id: "old", flag: "stale" });
  });

  test("priority lost: assumption and flag", () => {
    const r = calculate(scenario({ intl_filing_date: "2027-06-01" }), dataset([file("CH", [fee("national", 1000, "CHF")])]), today);
    expect(r.assumptions).toContain("Priority claim lost: dates count from the international filing date");
    expect(r.flags).toContainEqual({ flag: "priority_lost" });
    expect(r.lines[0].due).toBe("2029-12-01");
  });

  test("office assumptions carried with the office code", () => {
    const r = calculate(scenario(), dataset([file("CH", [], { assumptions: ["Grant 36 months after entry."] })]), today);
    expect(r.assumptions).toEqual(["CH: Grant 36 months after entry."]);
    expect(r.not_covered).toEqual(["IB"]);
  });
});

test.describe("convert", () => {
  const rates: Dataset["rates"] = { source: "ECB", date: "2026-12-09", per_eur: { USD: 1.5, CHF: 0.75 } };

  test("same currency: unchanged, even without rates", () => {
    expect(convert(10, "CHF", "CHF", null)).toBe(10);
  });

  test("through the euro", () => {
    expect(convert(150, "USD", "EUR", rates)).toBe(100);
    expect(convert(100, "EUR", "USD", rates)).toBe(150);
    expect(convert(150, "USD", "CHF", rates)).toBe(75);
  });

  test("missing rate or no rates: null", () => {
    expect(convert(1, "JPY", "EUR", rates)).toBeNull();
    expect(convert(1, "USD", "EUR", null)).toBeNull();
  });
});

// data/ served as the site serves site/data: index.json = sorted list of data/**/*.json.
const DATA = fileURLToPath(new URL("../../data", import.meta.url));
function dataFetch(url: string): Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }> {
  const path = url.replace(/^data\//, "");
  if (path === "index.json") {
    const files = (readdirSync(DATA, { recursive: true }) as string[])
      .filter((name) => name.endsWith(".json"))
      .map((name) => relative(DATA, join(DATA, name)).split("\\").join("/"))
      .sort();
    return Promise.resolve({ ok: true, status: 200, json: async () => files });
  }
  const parsed = JSON.parse(readFileSync(join(DATA, path), "utf-8"));
  // Examples are checked before approval (gate sheets do the same): every office counts as switched on here.
  if (path === "offices.json") {
    for (const office of parsed) office.gate = { ...office.gate, approved_on: office.gate.approved_on ?? "2000-01-01", approved_by: "Lina" };
  }
  return Promise.resolve({ ok: true, status: 200, json: async () => parsed });
}

test("every data/examples example reproduces exactly", async () => {
  const data = await loadDataset("data", dataFetch);
  const mismatched: string[] = [];
  for (const [code, examples] of Object.entries(data.examples)) {
    for (const example of examples) {
      if (!matchesExample(example, calculate(example.scenario, data, example.today))) mismatched.push(`${code}/${example.id}`);
    }
  }
  expect(mismatched).toEqual([]);
});

// Real EP data: the micro-entity offset (30% of the EPO search fee paid) never takes EP below a fee paid.
test.describe("EP micro-entity offset (real data)", () => {
  const applicant = (nationality: string) => ({
    kind: "natural_person" as const,
    nationality,
    residence: nationality,
    prior_filings_ep_5y: 0,
  });
  const epScenario = (extra: Partial<Scenario> = {}): Scenario => ({
    ...scenario(),
    ro: "EP",
    isa: "EP",
    priority_date: "2026-06-01",
    applicants: [applicant("DE")],
    offices: ["EP"],
    years_budgeted: 5,
    display_currency: "EUR",
    ...extra,
  });
  const run = async (extra: Partial<Scenario> = {}) => calculate(epScenario(extra), await loadDataset("data", dataFetch), "2026-12-11");
  const offset = (r: ReturnType<typeof calculate>) => r.lines.find((l) => l.fee_id === "micro_entity_isa_offset");

  test("ISA EP, micro-entity: offset credited", async () => {
    expect(offset(await run())?.amount).toBe(-565.5);
  });

  test("ISA EP and IPEA EP: offset capped at the examination fee left, which nets to 0", async () => {
    const r = await run({ chapter2: true, ipea: "EP" });
    const exam = r.lines.find((l) => l.fee_id === "nat_exam_fee_iper_ep")!;
    expect(exam.amount).toBeGreaterThan(0);
    expect(offset(r)?.amount).toBe(0 - exam.amount);
    expect(offset(r)?.capped).toBe(true);
    expect(exam.amount + offset(r)!.amount).toBe(0);
  });

  test("ISA-EP 75% search fee reduction applies: offset withheld", async () => {
    const line = offset(await run({ applicants: [applicant("IN")] }))!;
    expect(line.amount).toBe(0);
    expect(line.refused).toMatchObject([{ id: "reduction_75", reason: "offset_withheld" }]);
  });

  test("international filing before the 2026 search fee: no offset amount, flagged", async () => {
    const r = await run({ priority_date: "2025-03-01", intl_filing_date: "2026-03-01" });
    expect(offset(r)).toBeUndefined();
    expect(r.flags).toContainEqual({ office: "EP", fee_id: "micro_entity_isa_offset", flag: "no_amount" });
  });
});

test.describe("matchesExample", () => {
  const data = dataset([file("CH", [fee("national", 1000, "CHF"), fee("refund", 300, "CHF", { credit: true })])]);
  const result = calculate(scenario(), data, today);
  const example = (lines: { fee_id: string; amount: number; currency: string }[], total: number) => ({
    id: "e",
    title: "e",
    scenario: scenario(),
    today,
    expected: { lines, total_by_currency: { CHF: total } },
    worked: "x",
    author: "independent" as const,
    checked_on: checked,
  });

  test("same lines in any order and same totals: match", () => {
    const lines = [
      { fee_id: "refund", amount: -300, currency: "CHF" },
      { fee_id: "national", amount: 1000, currency: "CHF" },
    ];
    expect(matchesExample(example(lines, 700), result)).toBe(true);
  });

  test("a different amount or total: no match", () => {
    expect(matchesExample(example([{ fee_id: "national", amount: 1000, currency: "CHF" }], 1000), result)).toBe(false);
    const lines = [
      { fee_id: "refund", amount: -300, currency: "CHF" },
      { fee_id: "national", amount: 1000, currency: "CHF" },
    ];
    expect(matchesExample(example(lines, 701), result)).toBe(false);
  });
});

test.describe("validation states", () => {
  // EP timing from file(): entry 30 months from priority, grant 36 months after entry. Priority 2026-01-15, PCT:
  // filing (international) 2027-01-15, entry 2028-07-15, EP grant 2031-07-15. The state file has no timing.
  const validationFee = fee("validation", 80, "CHF", { stage: "validation", due: { base: "grant", months: 3 } });
  const renewal = (year: number) =>
    fee(`renewal-${year}`, 60, "CHF", {
      stage: "renewal",
      due: { renewal_year: year, base: "filing", catch_up: "grant", day: "month_end" },
      payable: "after_grant",
    });
  const stateFile = file("DE", [validationFee, renewal(5), renewal(6)], { timing: undefined });
  const withEp = (epApproved: boolean, stateApproved = true, epFile = true): Dataset => ({
    ...dataset([]),
    offices: [office("EP", epApproved, "regional"), office("DE", stateApproved, "validation_state")],
    files: epFile ? { EP: file("EP", []), DE: stateFile } : { DE: stateFile },
  });
  const s = scenario({ offices: ["EP"], ep_states: ["DE"] });
  const dues = (data: Dataset, sc: Scenario = s) => calculate(sc, data, today).lines.map((l) => [l.fee_id, l.due]);

  test("dates are EP's: validation fee 3 months after EP grant, renewal years from filing after EP grant", () => {
    // renewal year 5 starts 2031-01-15, before grant: dropped; year 6 starts 2032-01-15: end of that month
    expect(dues(withEp(true))).toEqual([
      ["validation", "2031-10-15"],
      ["renewal-6", "2032-01-31"],
    ]);
  });

  test("EP overrides apply to the state's dates", () => {
    // grant 40 months after entry: 2031-11-15
    const overridden = scenario({ offices: ["EP"], ep_states: ["DE"], overrides: { EP: { grant_after_months: 40 } } });
    expect(dues(withEp(true), overridden)).toEqual([
      ["renewal-6", "2032-01-31"],
      ["validation", "2032-02-15"],
    ]);
  });

  test("EP not covered: the state is not covered even with its own gate approved", () => {
    expect(calculate(s, withEp(false), today).not_covered).toEqual(["IB", "EP", "DE"]);
    const noEpFile = calculate(s, withEp(true, true, false), today);
    expect(noEpFile.not_covered).toEqual(["IB", "EP", "DE"]);
    expect(noEpFile.lines).toEqual([]);
  });

  test("EP covered: the state's own gate decides", () => {
    const stateOff = calculate(s, withEp(true, false), today);
    expect(stateOff.not_covered).toEqual(["IB", "DE"]);
    expect(stateOff.lines).toEqual([]);
  });
});

test.describe("unitary patent office", () => {
  // Same EP timing as the validation states above: EP grant 2031-07-15. The UP file has no timing: EP's dates.
  const renewal = (year: number) =>
    fee(`up-renewal-${year}`, 35, "EUR", {
      stage: "renewal",
      due: { renewal_year: year, base: "filing", catch_up: "grant", day: "month_end" },
      payable: "after_grant",
    });
  const upFile = file("UP", [renewal(5), renewal(6)], { timing: undefined });
  const withEp = (epApproved: boolean, upApproved = true): Dataset => ({
    ...dataset([]),
    offices: [office("EP", epApproved, "regional"), office("UP", upApproved, "unitary")],
    files: { EP: file("EP", []), UP: upFile },
  });
  const s = scenario({ offices: ["EP"], up_requested: true });

  test("dates are EP's: renewal years from filing, payable after EP grant", () => {
    // renewal year 5 starts 2031-01-15, before grant: dropped; year 6 starts 2032-01-15: end of that month
    expect(calculate(s, withEp(true), today).lines.map((l) => [l.fee_id, l.due])).toEqual([["up-renewal-6", "2032-01-31"]]);
  });

  test("EP not covered: the UP office is not covered even with its own gate approved", () => {
    const result = calculate(s, withEp(false), today);
    expect(result.not_covered).toEqual(["IB", "EP", "UP"]);
    expect(result.lines).toEqual([]);
  });
});

// Real EP data: language-related 30% reduction (Rule 7a(1)-(2) EPC, RFees Art. 14(1)), before micro-entity (Art. 14(3)).
test.describe("EP language-related reduction (real data)", () => {
  const sme = (residence: string, nationality = residence) =>
    ({ kind: "company" as const, size: "sme" as const, residence, nationality, prior_filings_ep_5y: 0 });
  const micro = (residence: string) => ({ ...sme(residence), size: "micro" as const });
  const run = async (extra: Partial<Scenario>) => calculate({
    ...scenario(),
    route: "direct",
    ro: "EP",
    language: "it",
    priority_date: "2026-06-01",
    applicants: [sme("IT")],
    counts: { ...scenario().counts, pages_total: 40 },
    offices: ["EP"],
    years_budgeted: 5,
    display_currency: "EUR",
    ...extra,
  }, await loadDataset("data", dataFetch), "2026-12-11");
  const amount = (r: ReturnType<typeof calculate>, id: string) => r.lines.find((l) => l.fee_id === id)?.amount;

  test("Italian SME filing in Italian, direct: filing, page and examination fees 30% off", async () => {
    const r = await run({});
    expect([amount(r, "filing_fee"), amount(r, "pages_fee"), amount(r, "exam_fee")]).toEqual([94.5, 59.5, 1407]);
    expect(amount(r, "search_fee")).toBe(1595);
  });

  test("Italian micro-entity filing in Italian: language then micro-entity, sequential (0.7 x 0.7)", async () => {
    const r = await run({ applicants: [micro("IT")] });
    expect([amount(r, "filing_fee"), amount(r, "exam_fee")]).toEqual([66.15, 984.9]);
    expect(amount(r, "search_fee")).toBe(1116.5);
  });

  test("Italian national resident abroad filing in Italian: reduced", async () => {
    expect(amount(await run({ applicants: [sme("US", "IT")] }), "filing_fee")).toBe(94.5);
  });

  test("no reduction: German resident in German, Italian SME in English, large Italian company", async () => {
    expect(amount(await run({ language: "de", applicants: [sme("DE")] }), "filing_fee")).toBe(135);
    expect(amount(await run({ language: "en" }), "filing_fee")).toBe(135);
    const large = await run({ applicants: [{ ...sme("IT"), size: "large" }] });
    expect([amount(large, "filing_fee"), amount(large, "exam_fee")]).toEqual([135, 2010]);
  });

  test("Euro-PCT: filing fee not reduced, examination fee 30% off (after the 75% IPER reduction)", async () => {
    const pct = { route: "pct" as const, ro: "IT", isa: "EP" };
    const r = await run(pct);
    expect([amount(r, "nat_filing_fee"), amount(r, "nat_exam_fee_no_ses")]).toEqual([135, 1568]);
    const iper = await run({ ...pct, chapter2: true, ipea: "EP" });
    expect(amount(iper, "nat_exam_fee_iper_ep")).toBe(392);
  });
});
