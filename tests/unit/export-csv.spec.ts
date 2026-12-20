import { expect, test } from "@playwright/test";
import type { Result } from "../../site/src/engine/calculate";
import type { Dataset, Scenario } from "../../site/src/engine/types";
import { buildCsv, guardFormula } from "../../site/src/ui/export";
import { scenarioSummary } from "../../site/src/ui/summary";

test("guardFormula: = + - @ (after spaces), tab and CR lead to an apostrophe; other text unchanged", () => {
  for (const value of ["=1+1", "+cmd", "-2+3", "@SUM(A1)", "\tx", "\rx", "  =x"]) expect(guardFormula(value)).toBe(`'${value}`);
  for (const value of ["Filing fee", "", "2027-01-15", "a=b"]) expect(guardFormula(value)).toBe(value);
});

test("buildCsv: a scenario not calculated is its version row and one row; label guarded; BOM and CRLF", () => {
  const data = { settings: { within_bucket_months: 24, rates_source: "ECB" }, offices: [], files: {} } as unknown as Dataset;
  const scenario = { label: "@budget" } as unknown as Scenario;
  const csv = buildCsv([scenario], [null], data, {});
  expect(csv.startsWith("\uFEFFScenario,")).toBe(true);
  const rows = csv.slice(1).split("\r\n");
  expect(rows).toHaveLength(4); // header, version, one row, empty after the last CRLF
  expect(rows[1]).toBe("'@budget,,,,,,,,,Version: Basic");
  expect(rows[2]).toBe("'@budget,,,Not calculated,,,,,,");
  expect(rows[3]).toBe("");
  const advanced = buildCsv([{ ...scenario, version: "advanced" }], [null], data, {}).slice(1).split("\r\n");
  expect(advanced[1]).toBe("'@budget,,,,,,,,,Version: Advanced");
});

test.describe("buildCsv: notes rows, refusals, missing authorities, rounded estimate", () => {
  const data = {
    settings: { within_bucket_months: 24, rates_source: "ECB" },
    offices: [{ code: "XA", name: "Office A", kind: "national" }],
    files: {},
  } as unknown as Dataset;
  const facts = { "applicant.nationality": { scope: "applicant", type: "string", label: "nationality" } } as const;
  const scenario = {
    label: "Base",
    route: "pct",
    ro: "US",
    chapter2: false,
    applicants: [{ kind: "company", nationality: "", residence: "" }],
    offices: ["XA"],
    ep_states: [],
    ext_states: [],
    up_requested: false,
    counts: { claims_total: 15, pages_total: 30 },
    years_budgeted: 10,
  } as unknown as Scenario;
  const line = {
    office: "XA",
    fee_id: "filing",
    name: "Filing fee",
    stage: "filing",
    due: "2027-01-01",
    bucket: "within",
    amount: 100,
    currency: "JPY",
    base_amount: 100,
    reductions: [],
    refused: [{ id: "small", why: "needs applicant.nationality", reason: "missing_fact", fact: "applicant.nationality", applicant: 0 }],
    sources: [],
    checked_on: "2026-12-01",
  };
  const result = {
    lines: [line],
    totals: {
      by_currency: { JPY: { within: 100, projected: 0 } },
      display: { currency: "JPY", within: 1234567.891, projected: 0.4, partial: false, missing: [], rate_date: "2026-12-01" },
    },
    timeline: [],
    not_covered: [],
    flags: [{ flag: "priority_lost" }],
    assumptions: [],
  } as unknown as Result;
  // RFC 4180 fields: quoted ones may hold commas, quotes doubled
  const cells = (row: string): string[] =>
    [...row.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((match) => match[1].replace(/^"|"$/g, "").replace(/""/g, '"'));
  const rows = () =>
    buildCsv([scenario], [result], data, facts)
      .slice(1)
      .split("\r\n")
      .map(cells);
  const column = (name: string) => rows()[0].indexOf(name);

  test("a line's refusals go in its notes", () => {
    const filing = rows().find((row) => row[column("Fee")] === "Filing fee")!;
    expect(filing[column("Notes")]).toContain("Not applied: answer 'nationality' for applicant 1");
  });

  test("calculation details: the page's summary, one sentence per row, before the fees", () => {
    const details = rows().filter((row) => row[column("Stage")] === "Calculation details");
    expect(details.map((row) => row[column("Notes")]).join(" ")).toBe(scenarioSummary(scenario, data));
    expect(details.length).toBeGreaterThan(1);
    expect(rows().findIndex((row) => row[column("Fee")] === "Filing fee")).toBe(2 + details.length + 1); // header, version, details, priority note
  });

  test("priority lost: one scenario row", () => {
    expect(rows().some((row) => row[column("Notes")] === "Priority claim lost: dates count from the international filing date.")).toBe(true);
  });

  test("priority restored: one scenario row", () => {
    const restored = { ...result, flags: [{ flag: "priority_restored" }] } as unknown as Result;
    const notes = buildCsv([scenario], [restored], data, facts).slice(1).split("\r\n").map(cells).map((row) => row[column("Notes")]);
    expect(notes).toContain(
      "Filed after the priority year: restoration of priority is assumed granted and recognised; its fee is not included.",
    );
  });

  test("a PCT role with no covered authority: a not-covered row", () => {
    const missing = rows().find((row) => row[column("Office")] === "International search: no covered authority for this choice")!;
    expect(missing[column("Fee")]).toBe("Not covered yet");
  });

  test("what the totals leave out: one notes row per scenario", () => {
    const text = "Official fees only. Not included: attorney and agent fees";
    expect(rows().filter((row) => row.join(",").includes(text))).toHaveLength(1);
  });

  test("no due date or bucket column; one Total row per currency; later-years notes row", () => {
    expect(rows()[0]).toEqual(["Scenario", "Office", "Stage", "Fee", "Amount", "Currency", "Reduction applied", "Source", "Checked on", "Notes"]);
    const totals = rows().filter((row) => row[column("Fee")] === "Total");
    expect(totals.map((row) => [row[column("Amount")], row[column("Currency")]])).toEqual([["100", "JPY"]]);
    expect(rows().filter((row) => row[column("Notes")] === "Amounts for later years assume today's published fees.")).toHaveLength(1);
    expect(rows().find((row) => row[column("Fee")] === "Filing fee")![column("Stage")]).toBe("Filing");
  });

  test("each fee is listed once: no By category repeat and no subtotal rows, so a column sum is right", () => {
    const international = { ...line, fee_id: "intl", name: "Transmittal", stage: "international", amount: 40, base_amount: 40 };
    const second = { ...line, fee_id: "pub", name: "Publication fee", amount: 7, base_amount: 7 };
    const mixed = { ...result, lines: [international, line, second] } as unknown as Result;
    const all = buildCsv([scenario], [mixed], data, facts).slice(1).split("\r\n").map(cells);
    const fees = all.map((row) => row[column("Fee")]);
    for (const name of ["Transmittal", line.name, "Publication fee"]) expect(fees.filter((fee) => fee === name)).toHaveLength(1);
    expect(all.some((row) => row[column("Fee")] === "Filing" && row[column("Amount")] === "")).toBe(false);
    expect(fees.some((fee) => (fee ?? "").startsWith("Subtotal"))).toBe(false);
  });

  test("no Office rows: the Fee column never starts with Office, and the fee rows' Amounts sum to the lines' amounts", () => {
    const international = { ...line, fee_id: "intl", name: "Transmittal", stage: "international", office: "IB", amount: 40, base_amount: 40 };
    const mixed = { ...result, lines: [international, line] } as unknown as Result;
    const all = buildCsv([scenario], [mixed], data, facts).slice(1).split("\r\n").map(cells);
    const fees = all.map((row) => row[column("Fee")] ?? "");
    expect(fees.some((fee) => fee.startsWith("Office"))).toBe(false);
    const feeRows = all.slice(1).filter((row) => row[column("Office")] && row[column("Amount")] !== "" && row[column("Amount")] !== undefined);
    const sum = feeRows.reduce((total, row) => total + Number(row[column("Amount")]), 0);
    expect(sum).toBe(140);
  });

  test("Stage column: fees of an international authority show International phase, as on screen", () => {
    const withAuthority = {
      ...data,
      offices: [...data.offices, { code: "ISA-XA", name: "Search authority A", kind: "international_authority" }],
    } as unknown as Dataset;
    const isaLine = { ...line, fee_id: "isa-search", name: "Search fee", stage: "search", office: "ISA-XA", amount: 30, base_amount: 30, refused: [] };
    const ro = { ...line, fee_id: "ro-filing", name: "Transmittal fee", stage: "filing", office: "ISA-XA", amount: 5, base_amount: 5, refused: [] };
    const mixed = { ...result, lines: [isaLine, ro, line] } as unknown as Result;
    const all = buildCsv([scenario], [mixed], withAuthority, facts).slice(1).split("\r\n").map(cells);
    const stage = (fee: string) => all.find((row) => row[column("Fee")] === fee)![column("Stage")];
    expect(stage("Search fee")).toBe("International phase");
    expect(stage("Transmittal fee")).toBe("International phase");
    expect(stage("Filing fee")).toBe("Filing");
  });

  test("estimate rounded to the display currency's minor unit", () => {
    const estimate = rows().find((row) => row[column("Fee")]?.startsWith("Estimate in JPY"))!;
    expect(estimate[column("Amount")]).toBe("1234568");
  });
});
