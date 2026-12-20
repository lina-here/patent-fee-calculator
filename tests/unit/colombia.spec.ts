import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { calculate } from "../../site/src/engine/calculate";
import { loadDataset } from "../../site/src/engine/load";
import type { Scenario } from "../../site/src/engine/types";

const day = "2026-12-20";
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const load = () => loadDataset("site/data", async url => ({ ok: true, status: 200, json: async () => read(url) }));

test("Colombia changes online tariffs on January 1, including the eleventh claim", async () => {
  const data = await load();
  const s: Scenario = read("data/examples/CO.json")[0].scenario;
  s.counts.claims_total = 11;
  for (const [date, amounts] of [["2026-12-31", [118000,59000,1830000]], ["2027-01-01", [126000,63000,1957000]]] as const) {
    const result = calculate({ ...s, priority_date: date }, data, day);
    expect(Object.fromEntries(result.lines.map(l => [l.fee_id,l.amount]))).toEqual({
      filing_fee: amounts[0], extra_claim_fee: amounts[1], direct_exam_fee: amounts[2],
    });
  }
});

test("Colombian online utility models use the tariff at filing or 31-month PCT entry", async () => {
  const data = await load();
  const examples = read("data/examples/CO.json");
  for (const pct of [false, true]) {
    const s: Scenario = examples[pct ? 2 : 0].scenario;
    s.protection = "utility_model";
    s.version = "advanced";
    s.include_renewals = false;
    s.years_budgeted = 10;
    s.counts.claims_total = 12;
    s.overrides.CO = { counts: { priority_claims: 1 } };
    for (const next of [false, true]) {
      const date = next ? "2027-01-01" : "2026-12-01";
      s.priority_date = pct ? (next ? "2024-06-01" : "2024-05-01") : date;
      if (pct) s.intl_filing_date = next ? "2025-06-01" : "2025-05-01";
      const lines = calculate(s, data, day).lines;
      expect(lines.every(l => l.office === "CO" && l.currency === "COP" && l.due === date)).toBe(true);
      expect(Object.fromEntries(lines.map(l => [l.fee_id, l.amount]))).toEqual({
        model_filing: next ? 111500 : 104500,
        model_extra_claim: next ? 69000 : 65000,
        [pct ? "model_exam_pct" : "model_exam"]: pct ? (next ? 901000 : 842500) : (next ? 1105500 : 1034000),
        ...(pct ? {} : { priority_claim_fee: next ? 325000 : 304000 }),
      });
    }
  }
});

test("Colombian utility model renewals stop at ten years from filing", async () => {
  const data = await load();
  for (const index of [0, 2]) {
    const s: Scenario = read("data/examples/CO.json")[index].scenario;
    s.protection = "utility_model";
    s.years_budgeted = 20;
    s.counts.claims_total = 10;
    const lines = calculate(s, data, day).lines;
    const annual = lines.filter(l => l.stage === "renewal");
    expect(annual.length).toBe(index === 0 ? 6 : 5);
    expect(annual.every(l => l.amount === 385500)).toBe(true);
    expect(annual.at(-1)?.fee_id).toBe("model_year_10");
    expect(lines.some(l => l.fee_id === "model_extra_claim" || l.fee_id === "priority_claim_fee")).toBe(false);
  }
});
