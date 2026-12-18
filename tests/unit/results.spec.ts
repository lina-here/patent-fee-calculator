import { expect, test } from "@playwright/test";
import type { Line, Result } from "../../site/src/engine/calculate";
import type { Dataset, Office } from "../../site/src/engine/types";
import {
  applicantQuestions,
  applicantQuestionsText,
  calculationProblem,
  dependsOnApplicants,
  currencyCodes,
  estimateTotal,
  renewalSummary,
  STAGE_TEXT,
  stageGroups,
  summaryLine,
  flagNote,
  missingAuthorities,
  currencyTotals,
  formatAmount,
  lineNotes,
  notCoveredName,
  officeGroups,
  officeRows,
  partialNote,
  refusalText,
  renewalRuns,
  shownRefusals,
  translationNotes,
} from "../../site/src/ui/results";

const line = (office: string, fee_id: string, stage: Line["stage"], due: string): Line => ({
  office,
  fee_id,
  name: fee_id,
  stage,
  due,
  bucket: "within",
  amount: 1,
  currency: "USD",
  base_amount: 1,
  reductions: [],
  refused: [],
  sources: [],
  checked_on: "2026-01-01",
});

const result = (lines: Line[], flags: Result["flags"] = [], not_covered: string[] = []): Result => ({
  lines,
  totals: { by_currency: {}, display: null },
  timeline: [],
  not_covered,
  flags,
  assumptions: [],
});

test.describe("results helpers", () => {
  test("formatAmount: whole amounts without decimals, others with two, grouping, code after", () => {
    expect(formatAmount(1234, "EUR")).toBe("1,234 EUR");
    expect(formatAmount(1234.5, "EUR")).toBe("1,234.50 EUR");
    expect(formatAmount(904.7619047619046, "EUR")).toBe("904.76 EUR");
    expect(formatAmount(0, "USD")).toBe("0 USD");
  });

  test("formatAmount: negative shown as a deduction", () => {
    expect(formatAmount(-1234, "EUR")).toBe("- 1,234 EUR");
  });

  test("partialNote: one code or several", () => {
    expect(partialNote(["GBP"])).toBe("Partial: GBP has no exchange rate and is left out of this estimate.");
    expect(partialNote(["GBP", "JPY"])).toBe(
      "Partial: GBP, JPY have no exchange rate and are left out of this estimate.",
    );
  });

  test("currencyTotals: within plus projected, summed exactly", () => {
    const r = result([]);
    r.totals.by_currency = { EUR: { within: 0.1, projected: 0.2 }, USD: { within: 5, projected: 0 } };
    expect(currencyTotals(r)).toEqual([
      ["EUR", 0.3],
      ["USD", 5],
    ]);
  });

  test("officeGroups: scenario order, not covered skipped, lines by stage then due, flags as notes", () => {
    const lines = [
      line("XA", "renewal", "renewal", "2027-01-01"),
      line("XB", "filing", "filing", "2026-06-01"),
      line("XA", "search", "search", "2026-03-01"),
      line("XA", "filing_late", "filing", "2026-09-01"),
      line("XA", "filing", "filing", "2026-02-01"),
    ];
    const flags: Result["flags"] = [
      { flag: "priority_lost" },
      { office: "XA", fee_id: "claims", flag: "held" },
      { office: "XA", fee_id: "search", flag: "stale" },
      { office: "XB", fee_id: "late", flag: "no_amount" },
    ];
    const groups = officeGroups(result(lines, flags, ["XD"]), ["XB", "XD", "XA"]);
    expect(groups.map((g) => g.code)).toEqual(["XB", "XA"]);
    expect(groups[1].lines.map((l) => l.fee_id)).toEqual(["filing", "filing_late", "search", "renewal"]);
    expect(groups[1].notes).toEqual([{ office: "XA", fee_id: "claims", flag: "held" }]);
    expect(groups[0].notes).toEqual([{ office: "XB", fee_id: "late", flag: "no_amount" }]);
  });

  test("notCoveredName: office name and Guide link, unknown code named as not in the data", () => {
    const data = { offices: [{ code: "XD", name: "Office D", guide_url: "https://guide.example.org/xd" }] } as unknown as Dataset;
    expect(notCoveredName(data, "XD")).toEqual({ name: "Office D", url: "https://guide.example.org/xd" });
    expect(notCoveredName(data, "UP")).toEqual({ name: "an office not in the data (UP)" });
  });

  test("notCoveredName: a validation state names why when the European patent itself is not covered", () => {
    const state = { code: "DE", name: "State D", kind: "validation_state", guide_url: "https://guide.example.org/de" };
    const ep = (approved_on: string | null) => ({ code: "EP", name: "EPO", kind: "regional", gate: { approved_on } });
    const data = (approved_on: string | null, files: Record<string, unknown>) =>
      ({ offices: [ep(approved_on), state], files }) as unknown as Dataset;
    const reason = "the European patent itself is not covered";
    expect(notCoveredName(data(null, { EP: {} }), "DE").reason).toBe(reason);
    expect(notCoveredName(data("2026-12-01", {}), "DE").reason).toBe(reason);
    expect(notCoveredName(data("2026-12-01", { EP: {} }), "DE").reason).toBeUndefined();
    expect(notCoveredName(data(null, {}), "EP").reason).toBeUndefined();
  });

  test("notCoveredName: the Unitary Patent names why when the European patent itself is not covered", () => {
    const unitary = { code: "UP", name: "Unitary Patent", kind: "unitary", guide_url: "https://guide.example.org/up" };
    const ep = (approved_on: string | null) => ({ code: "EP", name: "EPO", kind: "regional", gate: { approved_on } });
    const data = (approved_on: string | null) => ({ offices: [ep(approved_on), unitary], files: { EP: {} } }) as unknown as Dataset;
    expect(notCoveredName(data(null), "UP").reason).toBe("the European patent itself is not covered");
    expect(notCoveredName(data("2026-12-01"), "UP").reason).toBeUndefined();
  });

  test("translationNotes: a validation state's requirement and the costs note; none for other offices", () => {
    const translation = { requirement: "claims" as const, text: "Claims in German", sources: [] };
    const state = { code: "DE", kind: "validation_state", translation } as unknown as Office;
    expect(translationNotes(state)).toEqual(["Translation: Claims in German", "Translation costs are not included."]);
    expect(translationNotes({ code: "XA", kind: "national" } as unknown as Office)).toEqual([]);
  });

  test("refusalText: credit withheld because another office's reduction applies", () => {
    const refusal = { id: "reduction_75", why: "ISA-EP reduction reduction_75 applies", reason: "offset_withheld" as const };
    expect(refusalText(refusal, { reductions: [] }, { applicants: [] }, {})).toBe(
      "Not applied: a reduction on the fee this credit is based on already applies",
    );
  });

  test("refusalText: a credit refused by its own eligibility (the id is a fee id) reads like a reduction's refusal", () => {
    const applicant = (name: string) => ({ name, kind: "company" as const, nationality: "CH", residence: "CH" });
    const scenario = { applicants: [applicant("Large AG"), applicant("Small AG")] };
    const facts = { "applicant.employees": { label: "number of employees" } } as unknown as Parameters<typeof refusalText>[3];
    const refused = { id: "translation_compensation", why: "Large AG does not qualify", reason: "not_eligible" as const, applicant: 0 };
    expect(refusalText(refused, { reductions: [] }, scenario, facts)).toBe("Not applied: Large AG does not qualify");
    const missing = { id: "translation_compensation", why: "x", reason: "missing_fact" as const, fact: "applicant.employees", applicant: 1 };
    expect(refusalText(missing, { reductions: [] }, scenario, facts)).toBe("Not applied: answer 'company size' for Small AG");
  });

  test("lineNotes: a capped credit says so", () => {
    const data = { offices: [] } as unknown as Dataset;
    const credit: Line = { ...line("EP", "offset", "examination", "2028-01-01"), amount: -392, credit: true };
    expect(lineNotes(credit, data)).toEqual(["Refund or offset"]);
    expect(lineNotes({ ...credit, capped: true }, data)).toEqual(["Refund or offset", "Capped at the examination fee"]);
  });

  test("currencyCodes: one order for every table", () => {
    const r = result([]);
    r.totals.by_currency = { USD: { within: 1, projected: 0 }, CHF: { within: 1, projected: 0 }, EUR: { within: 0, projected: 1 } };
    expect(currencyCodes(r)).toEqual(["CHF", "EUR", "USD"]);
  });
});

test.describe("final fixes: authorities, wording, estimate rounding", () => {
  const pct = { route: "pct" as const, ro: "US", isa: "US", chapter2: false };

  test("missingAuthorities: a PCT role with no covered authority is listed, out of the totals", () => {
    expect(missingAuthorities(pct)).toEqual([]);
    expect(missingAuthorities({ ...pct, isa: undefined })).toEqual(["International search: no covered authority for this choice"]);
    expect(missingAuthorities({ ...pct, chapter2: true })).toEqual([
      "International preliminary examination: no covered authority for this choice",
    ]);
    expect(missingAuthorities({ ...pct, ro: undefined, isa: undefined })).toEqual([
      "Receiving Office: no covered office for this choice",
      "International search: no covered authority for this choice",
    ]);
  });

  test("missingAuthorities: direct route has no PCT authorities to miss", () => {
    expect(missingAuthorities({ route: "direct", ro: "XA", chapter2: false })).toEqual([]);
  });

  test("refusal with an unknown reason names a data problem, nothing about a report", () => {
    const refusal = { id: "r", why: "?", reason: "unknown" } as unknown as Parameters<typeof refusalText>[0];
    expect(refusalText(refusal, { reductions: [] }, { applicants: [] }, {})).toBe("Not applied: a problem in the fee data");
  });

  test("held fee note is neutral: not confirmed for this scenario", () => {
    expect(flagNote({ office: "XA", fee_id: "claims", flag: "held" })).toBe("left out of the totals (not confirmed for this scenario).");
  });

  test("estimate: one total rounded once to the display currency's minor unit", () => {
    expect(estimateTotal({ currency: "JPY", within: 1234567.891, projected: 0.4, rate_date: null, partial: false, missing: [] })).toBe(1234568);
    expect(estimateTotal({ currency: "EUR", within: 12345.678901234, projected: 0.004, rate_date: null, partial: false, missing: [] })).toBe(
      12345.68,
    );
  });

  test("calculation problem: an international filing date before the priority date is named", () => {
    const error = new RangeError("international filing date 2026-01-01 is before the priority date 2026-03-02");
    expect(calculationProblem(error)).toBe(
      "This scenario could not be calculated: the international filing date is before the priority date.",
    );
  });
});

test.describe("plain fee calculation helpers", () => {
  const priced = (fee_id: string, stage: Line["stage"], amount: number, currency = "USD"): Line => ({
    ...line("XA", fee_id, stage, "2027-01-01"),
    amount,
    currency,
  });
  const renewalRecord = (id: string, year?: number) => ({
    id,
    stage: "renewal",
    due: year === undefined ? { base: "grant", months: 42 } : { renewal_year: year, base: "filing", catch_up: "none" },
  });
  const files = (records: object[]) => ({ files: { XA: { fees: records } } }) as unknown as Pick<Dataset, "files">;

  test("stageGroups: headings in stage order, renewal fees last, only stages with lines", () => {
    const lines = [priced("renewal_3", "renewal", 1), priced("grant", "grant", 1), priced("entry", "entry", 1), priced("ib", "international", 1)];
    const groups = stageGroups(lines);
    expect(groups.map((g) => g.heading)).toEqual(["International phase", "National or regional entry", "Grant", "Renewal fees"]);
    expect(groups[3].lines.map((l) => l.fee_id)).toEqual(["renewal_3"]);
    expect(STAGE_TEXT.validation).toBe("Validation");
    expect(stageGroups([priced("v", "validation", 1), priced("x", "extension", 1), priced("r", "renewal", 1)]).map((g) => g.stage)).toEqual([
      "validation",
      "extension",
      "renewal",
    ]);
  });

  test("renewalSummary: years N to M from the records, amounts summed exactly per currency", () => {
    const lines = [priced("renewal_3", "renewal", 0.1, "EUR"), priced("renewal_4", "renewal", 0.2, "EUR"), priced("renewal_5", "renewal", 7, "CHF")];
    const records = [renewalRecord("renewal_3", 3), renewalRecord("renewal_4", 4), renewalRecord("renewal_5", 5)];
    expect(renewalSummary(lines, files(records))).toEqual({
      label: "Renewal fees, years 3 to 5",
      totals: [
        ["CHF", 7],
        ["EUR", 0.3],
      ],
    });
    expect(renewalSummary(lines.slice(0, 1), files(records)).label).toBe("Renewal fees, year 3");
  });

  test("renewalSummary: years not derivable -> number of payments", () => {
    const lines = [priced("maintenance_3_5", "renewal", 1), priced("maintenance_7_5", "renewal", 2)];
    const records = [renewalRecord("maintenance_3_5"), renewalRecord("maintenance_7_5")];
    expect(renewalSummary(lines, files(records))).toEqual({ label: "Renewal fees (2 payments)", totals: [["USD", 3]] });
  });

  test("summaryLine: one total per currency, no due-date split", () => {
    const r = result([]);
    r.totals.by_currency = { USD: { within: 950, projected: 800 }, GBP: { within: 300, projected: 0 } };
    expect(summaryLine(r)).toBe("Estimated fees: 300 GBP; 1,750 USD.");
    expect(summaryLine(result([]))).toBe("No fees to show for this scenario yet.");
  });
});

test.describe("applicant questions", () => {
  type Facts = Parameters<typeof applicantQuestions>[2];
  const facts = {
    "applicant.nationality": { label: "nationality" },
    "applicant.employees": { label: "number of employees" },
    language: { label: "filing language" },
  } as unknown as Facts;
  const missing = (fact: string, applicant?: number) => ({ id: "r", why: "?", reason: "missing_fact" as const, fact, applicant });
  const withRefusals = (fee: string, refused: Line["refused"]): Line => ({ ...line("XA", fee, "filing", "2027-01-01"), refused });
  const person = (name?: string) => ({ ...(name ? { name } : {}), kind: "company" as const, nationality: "", residence: "" });

  test("labels deduplicated, in first-seen order; scenario facts and other reasons left out", () => {
    const lines = [
      withRefusals("a", [missing("applicant.employees", 0), missing("language")]),
      withRefusals("b", [missing("applicant.nationality", 0), missing("applicant.employees", 0)]),
      withRefusals("c", [{ id: "r", why: "?", reason: "not_eligible", applicant: 0 }]),
    ];
    expect(applicantQuestions(lines, { applicants: [person()] }, facts)).toEqual(["company size", "nationality"]);
  });

  test("several applicants: each label names its applicant", () => {
    const lines = [withRefusals("a", [missing("applicant.nationality", 1), missing("applicant.nationality", 0)])];
    const scenario = { applicants: [person("Lab"), person()] };
    expect(applicantQuestions(lines, scenario, facts)).toEqual(["nationality (applicant 2)", "nationality (Lab)"]);
  });

  test("note text joins the labels", () => {
    expect(applicantQuestionsText(["nationality", "number of employees"])).toBe(
      "Some reductions depend on the applicants. Answer these questions to see whether they apply: nationality, number of employees.",
    );
  });

  test("screen refusals: applicant questions dropped, scenario questions kept", () => {
    const kept = missing("language");
    const refused = [missing("applicant.nationality", 0), kept, { id: "r", why: "?", reason: "competes" as const }];
    expect(shownRefusals(withRefusals("a", refused))).toEqual([kept, refused[2]]);
  });

  test("a credit withheld for an applicant question depends on the applicants; a reduced fee does not", () => {
    const credit: Line = { ...withRefusals("offset", [missing("applicant.nationality", 0)]), amount: 0, credit: true };
    expect(dependsOnApplicants(credit)).toBe(true);
    expect(dependsOnApplicants({ ...credit, refused: [missing("language")] })).toBe(false);
    expect(dependsOnApplicants({ ...credit, amount: -100 })).toBe(false);
    expect(dependsOnApplicants({ ...credit, credit: undefined })).toBe(false);
  });
});

test.describe("officeRows: fees by office", () => {
  const priced = (office: string, stage: Line["stage"], amount: number, currency: string): Line => ({
    ...line(office, `${office}-${stage}-${amount}-${currency}`, stage, "2027-01-01"),
    amount,
    currency,
  });
  const rates = { source: "ECB", date: "2026-12-01", per_eur: { USD: 2, GBP: 0.5 } } as unknown as Dataset["rates"];
  const data = {
    rates,
    files: {},
    offices: [
      { code: "XB", name: "Office B" },
      { code: "XA", name: "Office A" },
      { code: "IB", name: "International Bureau", kind: "international_authority" },
      { code: "ISA-XA", name: "Search authority A", kind: "international_authority" },
    ],
  } as unknown as Dataset;
  const scenarioOf = (route: string, offices: string[]) => ({ route, offices, ep_states: [], ext_states: [], up_requested: false }) as never;
  const lines = [
    priced("IB", "international", 0.1, "USD"),
    priced("RO-XA", "international", 0.2, "USD"),
    priced("XB", "filing", 0.3, "USD"),
    priced("XB", "renewal", 40, "GBP"),
    priced("XA", "filing", 5, "USD"),
    priced("ISA-XA", "search", 7, "USD"), // an authority's fee with a national stage: still the international phase
  ];
  // by_currency from the lines (exact to the cent), as the engine's totals are
  const withTotals = (list: Line[]): Result => {
    const r = result(list);
    const cents: Record<string, number> = {};
    for (const entry of list) cents[entry.currency] = (cents[entry.currency] ?? 0) + Math.round(entry.amount * 100); // unit: cents
    r.totals.by_currency = Object.fromEntries(
      Object.entries(cents).map(([currency, total]) => [currency, { within: total / 100, projected: 0 }]), // unit: cents
    );
    return r;
  };
  const sumBy = (rows: { amounts: Record<string, number> }[]): [string, number][] => {
    const sums: Record<string, number> = {};
    for (const row of rows) for (const [currency, amount] of Object.entries(row.amounts)) sums[currency] = (sums[currency] ?? 0) + amount;
    return Object.entries(sums).map(([currency, sum]): [string, number] => [currency, Math.round(sum * 100) / 100]).sort(); // unit: cents
  };

  test("the international row first, then the offices in scenario order", () => {
    const rows = officeRows(withTotals(lines), data, scenarioOf("pct", ["XB", "XA"]));
    expect(rows.map((row) => [row.code, row.heading])).toEqual([
      [null, "International phase"],
      ["XB", "Office B"],
      ["XA", "Office A"],
    ]);
    expect(rows[0].amounts).toEqual({ USD: 7.3 });
    expect(rows[1].amounts).toEqual({ GBP: 40, USD: 0.3 });
  });

  test("the office rows sum to the totals per currency", () => {
    const r = withTotals(lines);
    const rows = officeRows(r, data, scenarioOf("pct", ["XB", "XA"]));
    const totals = currencyTotals(r).map(([currency, total]): [string, number] => [currency, total]);
    expect(sumBy(rows)).toEqual(totals);
  });

  test("a line of an office outside the scenario still has a row, so the rows add up", () => {
    const r = withTotals([...lines, priced("XZ", "filing", 9, "USD")]);
    const rows = officeRows(r, data, scenarioOf("pct", ["XB", "XA"]));
    expect(rows.map((row) => row.code)).toEqual([null, "XB", "XA", "XZ"]);
    expect(sumBy(rows)).toEqual(currencyTotals(r).map(([currency, total]): [string, number] => [currency, total]));
  });

  test("no international row on the direct route; offices without lines left out", () => {
    const rows = officeRows(withTotals(lines.slice(2, 5)), data, scenarioOf("direct", ["XA", "XB", "XC"]));
    expect(rows.map((row) => row.code)).toEqual(["XA", "XB"]);
  });
});

test.describe("renewalRuns", () => {
  const year = (name: string, amount: number, extra: Partial<Line> = {}): Line => ({
    ...line("XA", name, "renewal", "2027-01-01"),
    name,
    amount,
    base_amount: amount,
    currency: "CNY",
    ...extra,
  });
  const labels = (lines: Line[]) => renewalRuns(lines).map((run) => [run.label, run.lines.length, run.total]);

  test("equal consecutive years become one run; a different amount starts a new one", () => {
    const lines = [4, 5, 6].map((n) => year(`Annual Fee (Invention), year ${n}`, 1200)).concat(year("Annual Fee (Invention), year 7", 2000));
    expect(labels(lines)).toEqual([
      ["Annual Fee (Invention), years 4 to 6", 3, 3600],
      ["Annual Fee (Invention), year 7", 1, 2000],
    ]);
  });

  test("ordinal year in the middle of the name", () => {
    const names = [3, 4, 5].map((n) => `Renewal fee for the European patent, ${n}${["rd", "th", "th"][n - 3]} year`);
    expect(labels(names.map((name) => year(name, 600)))).toEqual([["Renewal fee for the European patent, 3rd to 5th year", 3, 1800]]);
  });

  test("a gap in the years, another fee name, another reduction or a quantity breaks the run", () => {
    expect(renewalRuns([year("Fee, year 2", 1), year("Fee, year 4", 1)])).toHaveLength(2);
    expect(renewalRuns([year("Fee A, year 2", 1), year("Fee B, year 3", 1)])).toHaveLength(2);
    const reduced = { reductions: [{ id: "micro", explain: "x" }] } as Partial<Line>;
    expect(renewalRuns([year("Fee, year 2", 1), year("Fee, year 3", 1, reduced)])).toHaveLength(2);
    expect(renewalRuns([year("Fee, year 2", 1, { quantity: 2 }), year("Fee, year 3", 1, { quantity: 2 })])).toHaveLength(2);
    expect(renewalRuns([year("Fee, year 2", 1, { held_flat: true }), year("Fee, year 3", 1)])).toHaveLength(2);
  });

  test("a name without a number stays alone", () => {
    expect(labels([year("Renewal fee", 5), year("Renewal fee", 5)])).toEqual([["Renewal fee", 1, 5], ["Renewal fee", 1, 5]]);
  });
});
