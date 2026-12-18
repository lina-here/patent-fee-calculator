import { expect, test } from "@playwright/test";
import { attorneyEstimate, serviceRange } from "../../site/src/engine/attorney";
import type { Line } from "../../site/src/engine/calculate";
import type { AttorneyFigure, Dataset, Scenario } from "../../site/src/engine/types";

const figure = (service: AttorneyFigure["service"], unit: AttorneyFigure["unit"], low: number, high: number | null, currency = "EUR") =>
  ({ service, unit, low, high, currency }) as AttorneyFigure;
const rates = { source: "", date: "2026-12-01", per_eur: { USD: 2 } };
const full = [
  figure("drafting", "case", 3000, 5000), figure("entry", "case", 500, 900), figure("prosecution", "office_action", 400, 600),
  figure("grant", "case", 100, 100), figure("renewal", "annuity", 50, 80),
];
const data = {
  rates, offices: [{ code: "EP", kind: "regional" }, { code: "UP", kind: "unitary" }],
  attorney: { US: { office: "US", figures: full }, EP: { office: "EP", figures: full }, JP: { office: "JP", figures: [figure("entry", "case", 700, null)] } },
} as unknown as Dataset;
const scenario = (change: Partial<Scenario>) =>
  ({ route: "direct", ro: "US", offices: ["US", "EP"], display_currency: "EUR", attorney: { quotes: {} }, ...change }) as Scenario;
const renewal = (office: string, due: string) => ({ office, stage: "renewal", due }) as Line;

test("a range runs from the lowest to the highest published price, converted", () => {
  const range = serviceRange([figure("entry", "case", 500, 900), figure("entry", "case", 800, 2400, "USD")], "entry", "EUR", rates)!;
  expect([range.low, range.high]).toEqual([400, 1200]);
});

test("a from price lowers the low end; only from prices leave the range open", () => {
  expect(serviceRange([figure("entry", "case", 300, null), figure("entry", "case", 500, 900)], "entry", "EUR", rates)).toMatchObject({ low: 300, high: 900 });
  expect(serviceRange([figure("entry", "case", 300, null)], "entry", "EUR", rates)).toMatchObject({ low: 300, high: null });
});

test("a from price above every closed price is the high end", () => {
  expect(serviceRange([figure("entry", "case", 2000, null), figure("entry", "case", 500, 900)], "entry", "EUR", rates)).toMatchObject({ low: 500, high: 2000 });
});

test("units are never mixed and hourly or unconvertible prices are not used", () => {
  const prices = [figure("prosecution", "office_action", 400, 600), figure("prosecution", "case", 5000, 9000), figure("prosecution", "hour", 200, 500)];
  expect(serviceRange(prices, "prosecution", "EUR", rates)).toMatchObject({ low: 400, high: 600 });
  expect(serviceRange([prices[2]], "prosecution", "EUR", rates)).toBeNull();
  expect(serviceRange([figure("entry", "case", 1, 1, "ARS")], "entry", "EUR", rates)).toBeNull();
});

test("direct: drafting once, at the first office, which has no foreign filing", () => {
  const estimate = attorneyEstimate(scenario({}), data, [])!;
  expect(estimate.offices.map((o) => o.services.map((x) => x.service))).toEqual([["drafting", "prosecution", "grant"], ["entry", "prosecution", "grant"]]);
  expect(estimate.total).toEqual({ low: 3500 + 1000, high: 5700 + 1600 });
});

test("PCT: no drafting until an office is named; a drafting office outside the choice adds drafting only", () => {
  expect(attorneyEstimate(scenario({ route: "pct" }), data, [])!.drafting).toBeNull();
  const estimate = attorneyEstimate(scenario({ route: "pct", offices: ["EP"], attorney: { drafted_in: "US", quotes: {} } }), data, [])!;
  expect(estimate.offices.map((o) => [o.office, o.services.map((x) => x.service)])).toEqual([["US", ["drafting"]], ["EP", ["entry", "prosecution", "grant"]]]);
});

test("renewals count years, not fee lines, and the Unitary Patent's go with the EPO", () => {
  const lines = [renewal("EP", "2029-01-01"), renewal("EP", "2029-01-01"), renewal("UP", "2030-01-01"), renewal("US", "2030-01-01")];
  const estimate = attorneyEstimate(scenario({}), data, lines)!;
  expect(estimate.offices[1].services.at(-1)).toMatchObject({ service: "renewal", times: 2, low: 100, high: 160 });
});

test("missing services are named, an open price opens the total, no figure at all gives no total", () => {
  const estimate = attorneyEstimate(scenario({ offices: ["US", "JP", "KR"] }), data, [])!;
  expect(estimate.offices[1]).toMatchObject({ missing: ["prosecution", "grant"], total: { low: 700, high: null } });
  expect(estimate.offices[2].total).toBeNull();
  expect(estimate.total!.high).toBeNull();
});

test("an own quote replaces the office's range", () => {
  const estimate = attorneyEstimate(scenario({ attorney: { quotes: { EP: { amount: 3000, currency: "USD" } } } }), data, [])!;
  expect(estimate.offices[1]).toMatchObject({ services: [], missing: [], total: { low: 1500, high: 1500 } });
});

test("off: no estimate", () => expect(attorneyEstimate(scenario({ attorney: undefined }), data, [])).toBeNull());

test("years paid together each count", () => {
  const fees = [3, 4, 5].map((year) => ({ id: `renewal_${year}`, due: { renewal_year: year } }));
  const paid = fees.map((fee) => ({ office: "EP", stage: "renewal", due: "2029-01-01", fee_id: fee.id }) as Line);
  const estimate = attorneyEstimate(scenario({}), { ...data, files: { EP: { fees } } } as unknown as Dataset, paid)!;
  expect(estimate.offices[1].services.at(-1)).toMatchObject({ service: "renewal", times: 3 });
});

test("direct, written elsewhere: the first office still needs its filing", () => {
  const estimate = attorneyEstimate(scenario({ offices: ["US"], attorney: { drafted_in: "EP", quotes: {} } }), data, [])!;
  expect(estimate.offices.map((o) => [o.office, o.services[0].service])).toEqual([["EP", "drafting"], ["US", "entry"]]);
});
