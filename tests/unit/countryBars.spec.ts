import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { calculate } from "../../site/src/engine/calculate";
import { loadDataset } from "../../site/src/engine/load";
import type { Dataset } from "../../site/src/engine/types";
import { countryBars } from "../../site/src/ui/countryBars";
import { chosenCountries, withCountry } from "../../site/src/ui/mapChoice";
import { estimateTotal } from "../../site/src/ui/results";
import { defaultScenario } from "../../site/src/ui/state";

const TODAY = "2026-12-18";
const read = (path: string) => JSON.parse(readFileSync(`data/${path}`, "utf-8"));
const load = async (): Promise<Dataset> => {
  const files = (readdirSync("data", { recursive: true }) as string[]).filter((name) => name.endsWith(".json"));
  return loadDataset("data", async (url) => {
    const path = url.replace(/^data\//, "");
    return { ok: true, status: 200, json: async () => (path === "index.json" ? files : read(path)) };
  });
};
const blank = (data: Dataset) => defaultScenario(data, read("facts.json"), TODAY);

test("a first country: direct filing there for the full term; further ones are added, the rest untouched", async () => {
  const data = await load();
  const first = withCountry(blank(data), "US", data);
  expect(first).toMatchObject({ route: "direct", ro: "US", offices: ["US"], years_budgeted: data.settings.patent_term_years });
  const second = withCountry({ ...first, years_budgeted: 7 }, "DE", data);
  expect(second).toMatchObject({ ro: "US", offices: ["US", "EP"], ep_states: ["DE"], up_requested: false, years_budgeted: 7 });
  expect(withCountry(second, "DE", data)).toEqual(second);
  expect([...chosenCountries(second, data)].sort()).toEqual(["DE", "EP", "US"]);
});

test("with unitary effect asked: a state it covers is already chosen, another office leaves it on", async () => {
  const data = await load();
  const unitary = { ...withCountry(blank(data), "GB", data), up_requested: true };
  expect(chosenCountries(unitary, data).has("DE")).toBe(true);
  expect(withCountry(unitary, "DE", data)).toMatchObject({ ep_states: ["GB"], up_requested: true });
  expect(withCountry(unitary, "US", data).up_requested).toBe(true);
});

for (const route of ["direct", "pct"] as const) {
  test(`bars (${route}): parts add up to each row, rows to the total`, async () => {
    const data = await load();
    const chosen = ["US", "DE", "FR", "KR", "CN"].reduce((s, code) => withCountry(s, code, data), blank(data));
    const scenario = { ...chosen, route, ...(route === "pct" ? { ro: blank(data).ro, isa: blank(data).isa } : {}), attorney: { quotes: {} } };
    const result = calculate(scenario, data, TODAY);
    const bars = countryBars(result, data, scenario);
    expect(bars.some((bar) => bar.parts.international)).toBe(route === "pct");
    for (const bar of bars) {
      const { agent: _, ...official } = bar.parts;
      expect(Math.abs(Object.values(official).reduce((a, b) => a + b, 0) - bar.estimate), bar.heading).toBeLessThan(0.02);
    }
    expect(Math.abs(bars.reduce((sum, bar) => sum + bar.estimate, 0) - estimateTotal(result.totals.display!))).toBeLessThan(0.1);
    expect(bars.find((bar) => bar.code === "KR")!.parts.agent).toBeGreaterThan(0);
    const china = bars.find((bar) => bar.code === "CN")!; // only starting prices: named, no length
    expect(china.parts.agent).toBeUndefined();
    expect(china.agentText).toMatch(/from/);
  });
}
