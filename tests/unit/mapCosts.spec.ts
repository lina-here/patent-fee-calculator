import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { calculate } from "../../site/src/engine/calculate";
import { loadDataset } from "../../site/src/engine/load";
import { bandOf, countryCost, sumParts } from "../../site/src/engine/mapCosts";
import type { Dataset, Scenario } from "../../site/src/engine/types";
import { normalise } from "../../site/src/ui/choices";
import { chosenCountries, withCountry } from "../../site/src/ui/mapChoice";
import { regionalRoutes } from "../../site/src/ui/mapRegional";
import { countryOfShape, routesOf } from "../../site/src/ui/mapRoutes";
import { defaultScenario } from "../../site/src/ui/state";
import { simpleFees } from "../../site/src/ui/version";

const TODAY = "2026-12-18";
const read = (path: string) => JSON.parse(readFileSync(`data/${path}`, "utf-8"));
const load = async (): Promise<Dataset> => {
  const files = (readdirSync("data", { recursive: true }) as string[]).filter((name) => name.endsWith(".json"));
  return simpleFees(await loadDataset("data", async (url) => {
    const path = url.replace(/^data\//, "");
    return { ok: true, status: 200, json: async () => (path === "index.json" ? files : read(path)) };
  }));
};
const standard = (data: Dataset, code: string): Scenario =>
  normalise({ ...defaultScenario(data, read("facts.json"), TODAY), route: "direct", ro: code, offices: [code] }, data);

test("every approved office is on the map and its parts add up to the calculator's estimate", async () => {
  const data = await load();
  const map = read("map.json") as { areas: Record<string, string[]> };
  for (const office of data.offices.filter((o) => o.kind === "national" && o.gate.approved_on)) {
    expect(Object.keys(map.areas)).toContain(office.code);
    const scenario = standard(data, office.code);
    const cost = countryCost(office.code, scenario, data, TODAY)!;
    const display = calculate(scenario, data, TODAY).totals.display!;
    expect(Math.abs(cost.official - Number(display.within) - Number(display.projected)), office.code).toBeLessThan(0.05);
    expect(cost.parts.renewal, office.code).toBeGreaterThan(0);
  }
});

test("each area belongs to one country and has a shape or a dot", () => {
  const map = read("map.json") as { areas: Record<string, string[]>; dots: Record<string, unknown> };
  const ids = Object.values(map.areas).flat();
  expect(new Set(ids).size).toBe(ids.length);
  const geometry = JSON.parse(readFileSync("site/geo/countries-110m.json", "utf-8")).objects.countries.geometries as { id?: string }[];
  const drawn = new Set(geometry.map((shape) => shape.id));
  for (const [code, list] of Object.entries(map.areas)) expect(code in map.dots || list.every((id) => drawn.has(id)), code).toBe(true);
});

test("a European country is its national patent: no European Patent Office fee, also beside a European patent", async () => {
  const data = await load();
  data.offices.find((office) => office.code === "NAT-DE")!.gate.approved_on = TODAY;
  const blank = { ...defaultScenario(data, read("facts.json"), TODAY), offices: [], ep_states: [], display_currency: "EUR" };
  const scenario = withCountry(blank, "NAT-DE", data);
  expect(scenario).toMatchObject({ route: "direct", ro: "NAT-DE", offices: ["NAT-DE"], ep_states: [] });
  expect(new Set(calculate(scenario, data, TODAY).lines.map((line) => line.office))).toEqual(new Set(["NAT-DE"]));
  const cost = countryCost("NAT-DE", scenario, data, TODAY)!;
  expect([cost.parts.filing, cost.parts.examination, cost.parts.grant]).toEqual([40, 350, 0]); // EUR, German schedule of fees
  const european = { ...scenario, offices: ["EP"], ep_states: ["DE"] };
  expect(chosenCountries(european, data).has("NAT-DE")).toBe(false);
  expect(withCountry(european, "NAT-DE", data)).toMatchObject({ offices: ["EP", "NAT-DE"], ep_states: ["DE"] });
});

test("the agent fee is the middle of a closed range for every step; an open, partial or missing one is left out", async () => {
  const data = await load();
  const scenario = standard(data, "US");
  const figure = (service: string, unit: string, low: number, high: number | null) => ({ service, unit, low, high, currency: "EUR" });
  const withFigures = (figures: object[]) => ({ ...data, attorney: { US: { office: "US", figures } } }) as unknown as Dataset;
  const others = [figure("prosecution", "office_action", 200, 400), figure("grant", "case", 100, 100), figure("renewal", "annuity", 50, 50)];
  const full = countryCost("US", scenario, withFigures([figure("entry", "case", 500, 900), ...others]), TODAY)!;
  expect(full.agentDetail!.missing).toEqual([]);
  expect(full.agent).toBe((full.agentDetail!.total!.low + full.agentDetail!.total!.high!) / 2);
  expect(countryCost("US", scenario, withFigures([figure("entry", "case", 500, null), ...others]), TODAY)!.agent).toBeNull();
  expect(countryCost("US", scenario, withFigures([figure("entry", "case", 500, 900)]), TODAY)!.agent).toBeNull(); // other steps unpriced: a lower bound only
  expect(countryCost("US", scenario, { ...data, attorney: {} }, TODAY)!.agent).toBeNull();
});

test("a threshold belongs to the band above it", () => {
  expect([0, 999, 1000, 2500, 50000].map((amount) => bandOf(amount, [1000, 2500]))).toEqual([0, 0, 1, 2, 2]);
});

test("India: an agent price for each year from 3 to 20, the years paid together at grant included", async () => {
  const data = await load();
  const renewal = countryCost("IN", standard(data, "IN"), data, TODAY)!.agentDetail!.services.find((item) => item.service === "renewal")!;
  expect(renewal.times).toBe(18);
});

test("the Unitary Patent: EPO fees to grant, then its own renewals to year 20, as the calculator", async () => {
  const data = await load();
  const scenario = withCountry({ ...defaultScenario(data, read("facts.json"), TODAY), offices: [], ep_states: [], display_currency: "EUR" }, "UP", data);
  expect(scenario).toMatchObject({ route: "direct", ro: "EP", offices: ["EP"], ep_states: [], up_requested: true, years_budgeted: data.settings.patent_term_years });
  expect(chosenCountries(scenario, data).has("UP")).toBe(true);
  const cost = countryCost("UP", scenario, data, TODAY)!;
  const { lines, totals } = calculate(scenario, data, TODAY);
  expect(Math.abs(cost.official - Number(totals.display!.within) - Number(totals.display!.projected))).toBeLessThan(0.05);
  expect(lines.some((line) => line.fee_id === "up_renewal_20")).toBe(true);
  expect(cost.parts.filing + cost.parts.examination + cost.parts.grant).toBe(5595); // EUR, worked by hand: 135 + 1,595 + 720 + 2,010 + 1,135
});

test("regional routes: each member country is named on its shape, and the right offices reach it", async () => {
  const data = await load();
  const map = read("map.json");
  const shapes = countryOfShape(map);
  const routes = routesOf(map, data);
  const geometry = JSON.parse(readFileSync("site/geo/countries-110m.json", "utf-8")).objects.countries.geometries as { id?: string }[];
  const drawn = new Set(geometry.map((shape) => shape.id));
  for (const id of Object.values(map.ids as Record<string, string>)) expect(drawn.has(id), id).toBe(true);
  expect(shapes.get("288")).toBe("GH"); // inside the ARIPO area
  expect(shapes.get("276")).toBe("DE");
  expect(routes.get("DE")).toEqual(["EP"]);
  expect(routes.get("KE")).toEqual(["AP"]);
  expect(routes.get("RU")).toEqual(["EA"]);
  expect(routes.get("SN")).toEqual(["OA"]);
  expect(routes.get("MD")).toEqual(["EP"]); // member state since 1 June 2026, from map.json
  expect(routes.get("US")).toBeUndefined();
  expect(shapes.get("304")).toBe("GL"); // Greenland, drawn with Denmark
  expect(routes.get("GL")).toBeUndefined(); // a European patent does not cover it
});

test("regional view: each country in one regional patent, each patent priced; ARIPO kept in all its members", async () => {
  const data = await load();
  const map = read("map.json");
  const base = { ...defaultScenario(data, read("facts.json"), TODAY), display_currency: "EUR" };
  const routes = regionalRoutes(map, data, base);
  const countries = routes.flatMap((route) => route.countries);
  expect(new Set(countries).size).toBe(countries.length);
  expect(routes.map((route) => route.key)).toEqual(expect.arrayContaining(["UP", "EA", "AP-ALL", "OA", "EP-GB"]));
  const aripo = routes.find((route) => route.key === "AP-ALL")!;
  expect(aripo.scenario.member_states?.AP).toEqual(aripo.countries);
  expect(routes.find((route) => route.key === "EP-GB")!.scenario.ep_states).toEqual(["GB"]);
  for (const route of routes) expect(countryCost(route.office, route.scenario, data, TODAY)?.official, route.key).toBeGreaterThan(0);
});
