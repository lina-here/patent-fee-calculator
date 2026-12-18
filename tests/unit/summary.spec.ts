import { expect, test } from "@playwright/test";
import type { Dataset, Scenario } from "../../site/src/engine/types";
import { countryOptions, languageName, languageOptions } from "../../site/src/ui/form";
import { listText, scenarioSummary } from "../../site/src/ui/summary";

const office = (code: string, name: string) => ({ code, name }) as Dataset["offices"][number];
const data = (discounts: boolean) =>
  ({
    offices: [office("EP", "European Patent Office"), office("US", "United States"), office("JP", "Japan"), office("FR", "France"), office("DE", "Germany")],
    settings: { applicant_discounts: discounts },
  }) as unknown as Pick<Dataset, "offices" | "settings">;

const base = {
  route: "pct", ro: "EP", isa: "EP", ipea: undefined, chapter2: false, offices: ["EP", "US"], ep_states: ["FR", "DE"], ext_states: [],
  up_requested: true, applicants: [{ kind: "company", size: "micro" }], counts: { claims_total: 15, pages_total: 30 },
  years_budgeted: 10, include_renewals: true, version: "advanced",
} as unknown as Scenario;

test.describe("scenario summary", () => {
  test("listText joins with commas and a final and", () => {
    expect(listText([])).toBe("");
    expect(listText(["A"])).toBe("A");
    expect(listText(["A", "B", "C"])).toBe("A, B and C");
  });

  test("PCT scenario: route, authorities, offices, European states, applicant, size, renewals", () => {
    expect(scenarioSummary(base, data(true))).toBe(
      "Advanced version: tailored to your situation, including fee reductions and extra fees. A patent filed as an international (PCT) application (receiving office European Patent Office, search by European Patent Office), " +
        "then national phase in European Patent Office and United States. " +
        "European patent: unitary effect requested; validated in France and Germany. " +
        "Applicant: Company (micro); reductions apply where these qualify. " +
        "Application size: 15 claims, 30 pages. Fees shown: official fees for filing, search, examination and grant, renewal fees for 10 years.",
    );
  });

  test("direct utility model, reductions off, renewals off: no applicant sentence", () => {
    const s = { ...base, route: "direct", protection: "utility_model", offices: ["JP"], include_renewals: false } as Scenario;
    expect(scenarioSummary(s, data(false))).toBe(
      "Advanced version: tailored to your situation, including fee reductions and extra fees. A utility model filed directly in Japan. Application size: 15 claims, 30 pages. Fees shown: official fees for filing, search, examination and grant, renewal fees not included.",
    );
  });

  test("simple version: standard official fees, no applicant sentence, application size at the office defaults", () => {
    const simple = { ...base } as Scenario;
    delete simple.version;
    expect(scenarioSummary(simple, data(true))).toBe(
      "Basic version: standard official fees. " +
        "A patent filed as an international (PCT) application (receiving office European Patent Office, search by European Patent Office), " +
        "then national phase in European Patent Office and United States. " +
        "European patent: unitary effect requested; validated in France and Germany. " +
        "Application size: the office defaults. Fees shown: official fees for filing, search, examination and grant, renewal fees for 10 years.",
    );
  });

  test("filing language: full names from fee conditions, the default, then Other language", () => {
    const files = { JP: { fees: [{ conditions: { fact: "language", eq: "ja" } }] }, UP: { fees: [{ when: { fact: "language", in: ["es", "it"] } }] } };
    const options = languageOptions({ files } as unknown as Dataset, "en");
    expect(options.map((o) => o.text)).toEqual(["English", "Italian", "Japanese", "Spanish", "Other language"]);
    expect(options.map((o) => o.value)).toEqual(["en", "it", "ja", "es", "other"]);
  });

  test("filing language: only the chosen offices' files count; the current answer is always listed", () => {
    const files = { JP: { fees: [{ conditions: { fact: "language", eq: "ja" } }] }, UP: { fees: [{ when: { fact: "language", in: ["es", "it"] } }] } };
    const jp = languageOptions({ files } as unknown as Dataset, "en", ["JP"]);
    expect(jp.map((o) => o.value)).toEqual(["en", "ja", "other"]);
    expect(languageOptions({ files } as unknown as Dataset, "fr", []).map((o) => o.value)).toEqual(["en", "fr", "other"]);
  });

  test("filing language: an ill-formed or unknown saved value never throws and stays selectable under its own text", () => {
    for (const saved of ["e", "en_US", "english1234"]) {
      expect(languageName(saved)).toBe(saved);
      const options = languageOptions({ files: {} } as unknown as Dataset, saved);
      expect(options.find((o) => o.value === saved)?.text).toBe(saved);
    }
  });

  test("filing language: an empty saved value shows as Not answered", () => {
    const options = languageOptions({ files: {} } as unknown as Dataset, "");
    expect(options[0]).toEqual({ value: "", text: "Not answered" });
    expect(options.filter((o) => o.value === "")).toHaveLength(1);
  });

  test("countries: an ill-formed or empty saved value never throws; empty is Not answered", () => {
    for (const saved of ["e", "en_US"]) expect(countryOptions(["CH"], saved).find((o) => o.value === saved)?.text).toBe(saved);
    const options = countryOptions(["CH"], "");
    expect(options[0]).toEqual({ value: "", text: "Not answered" });
    expect(options.map((o) => o.value)).toEqual(["", "CH"]);
  });

  test("summary: reductions are not claimed until an applicant question is answered; no office, no fees claim", () => {
    const unanswered = { ...base, applicants: [{ kind: "company" }] } as unknown as Scenario;
    expect(scenarioSummary(unanswered, data(true))).toContain("Applicant: Company; reductions are not applied until the applicant questions are answered.");
    const answered = { ...base, applicants: [{ kind: "company", nationality: "CH", residence: "" }] } as unknown as Scenario;
    expect(scenarioSummary(answered, data(true))).toContain("Applicant: Company; reductions apply where these qualify.");
    const none = { ...base, route: "direct", offices: [], ep_states: [], up_requested: false } as unknown as Scenario;
    const text = scenarioSummary(none, data(true));
    expect(text).toContain("no office chosen yet");
    expect(text).toContain("No fees shown until an office is chosen.");
    expect(text).not.toContain("official fees");
  });
});
