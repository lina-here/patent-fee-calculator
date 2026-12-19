import { expect, test } from "@playwright/test";
import type { Dataset, Office, Scenario } from "../../site/src/engine/types";
import { ipeaChoices, normalise } from "../../site/src/ui/choices";
import { receivingOptions } from "../../site/src/ui/form";
import { feeText, offerFacts, searchOffers } from "../../site/src/ui/searchingAuthorities";

// Synthetic offices and amounts.
const TODAY = "2026-12-19";
const on = { approved_on: "2026-12-01", approved_by: "Lina", sheet: "gates/x.md" };
const authority = (code: string, name: string, extra: Partial<Office> = {}): Office => ({
  code,
  name,
  kind: "international_authority",
  roles: [code.split("-")[0] as Office["roles"][number]],
  guide_url: "https://guide.example.org",
  schedule_url: "https://fees.example.org",
  gate: on,
  ...extra,
});
const searchFile = (code: string, amount: number, currency: string) => ({
  office: `ISA-${code}`,
  rounding: { [currency]: { step: 0.01, mode: "half_up", sources: [], checked_on: TODAY } },
  fees: [{ id: "search", stage: "search", name: "Search", versions: [{ amount, currency, valid_from: "2026-01-01" }], due: { base: "intl_filing", months: 1 }, payer_office: "RO", sources: [], checked_on: TODAY }],
  reductions: [],
  assumptions: [],
});
const data = {
  settings: { stale_days: 45, within_bucket_months: 24, default_years: 20, priority_months: 12, priority_restoration_months: 2, patent_term_years: 20, compare_max: 4 },
  offices: [
    authority("RO-US", "USPTO (receiving Office)"),
    authority("RO-AT", "Austrian Patent Office (receiving Office)"),
    authority("RO-PE", "National Institute (Peru) (receiving Office)"),
    authority("ISA-US", "USPTO (International Searching Authority)", { competence: { ro: ["US"] } }),
    authority("ISA-EP", "European Patent Office (International Searching Authority)", { competence: { ro: ["US", "AT", "PE"] } }),
    authority("ISA-AT", "Austrian Patent Office (International Searching Authority)", { competence: { ro: ["AT", "PE"] } }),
    authority("IPEA-EP", "European Patent Office (IPEA)", { competence: { ro: ["US", "AT", "PE"], isa: ["EP", "AT"], isa_by_ro: { PE: ["EP"] } } }),
    authority("IPEA-AT", "Austrian Patent Office (IPEA)", { competence: { ro: ["AT", "PE"] } }),
  ],
  files: { "ISA-US": searchFile("US", 2400, "USD"), "ISA-EP": searchFile("EP", 1800, "EUR"), "ISA-AT": searchFile("AT", 900, "EUR") },
  rates: { source: "ECB", date: "2026-12-18", per_eur: { USD: 1.5 } },
  examples: {},
  searching_authorities: {
    EP: { languages: "English, French or German", limits: { US: "Up to ten a year.", "*": "Online only." }, sources: [], checked_on: TODAY },
  },
} as unknown as Dataset;
const scenario = (extra: Partial<Scenario>): Scenario =>
  ({
    id: "s", label: "", version: "advanced", route: "pct", chapter2: false, filing_format: "xml", language: "en", priority_date: "2026-06-01",
    applicants: [{ kind: "company", nationality: "AT", residence: "AT" }],
    counts: { claims_total: 10, claims_independent: 1, claims_multiple_dependent: 0, pages_total: 30, pages_description: 20, sheets: 30, drawings_sheets: 2 },
    offices: [], ep_states: [], ext_states: [], up_requested: false, entry_extended: {}, years_budgeted: 20, display_currency: "EUR", overrides: {}, ...extra,
  }) as Scenario;

test("a receiving Office that is also a searching and examining authority is chosen by default", () => {
  const s = normalise(scenario({ ro: "AT", chapter2: true }), data);
  expect([s.isa, s.ipea]).toEqual(["AT", "AT"]);
});

test("isa_by_ro replaces the general list for that receiving Office only", () => {
  const codes = (ro: string, isa: string) => ipeaChoices(data, ro, isa).map((office) => office.code);
  expect(codes("AT", "AT")).toEqual(["IPEA-EP", "IPEA-AT"]);
  expect(codes("PE", "AT")).toEqual(["IPEA-AT"]);
  expect(codes("PE", "EP")).toEqual(["IPEA-EP", "IPEA-AT"]);
});

test("receiving Offices: busiest first, then by country, role words and repeated country dropped", () => {
  const options = receivingOptions(data.offices.filter((office) => office.code.startsWith("RO-")));
  expect(options.map((option) => [option.group, option.text])).toEqual([
    ["Most used", "United States: USPTO"],
    ["All others, A to Z", "Austria: Austrian Patent Office"],
    ["All others, A to Z", "Peru: National Institute"],
  ]);
});

test("search offers: those the receiving Office accepts, cheapest first, in the display currency", () => {
  const offers = searchOffers(scenario({ ro: "US", isa: "US" }), data, TODAY);
  expect(offers.map((offer) => [offer.code, offer.fee, offer.examines])).toEqual([["US", 1600, false], ["EP", 1800, true]]);
  expect(feeText(offers[0], "EUR")).toBe("about 1,600 EUR");
});

test("offer without a rate: no amount, listed last", () => {
  const offers = searchOffers(scenario({ ro: "US", display_currency: "EUR" }), { ...data, rates: null }, TODAY);
  expect(offers.map((offer) => [offer.code, offer.fee])).toEqual([["EP", 1800], ["US", null]]);
  expect(feeText(offers[1], "EUR")).toBe("see the Guide");
});

test("facts: limits for every office and for the chosen one only", () => {
  const [, ep] = searchOffers(scenario({ ro: "US" }), data, TODAY);
  expect(offerFacts(ep, scenario({ ro: "US" }), data)).toEqual([
    ["Languages", "English, French or German"],
    ["Limits", "Online only. Up to ten a year."],
    ["Preliminary examination", "Also available here."],
  ]);
  expect(offerFacts(ep, scenario({ ro: "AT" }), data)[1]).toEqual(["Limits", "Online only."]);
});
