import { expect, test } from "@playwright/test";
import type { Dataset, Office, Scenario } from "../../site/src/engine/types";
import { applicantFieldsAsked, changedChoices, normalise, relevantApplicantFacts, usFavourableAsked } from "../../site/src/ui/choices";
import { defaultScenario, type FactDefinitions } from "../../site/src/ui/state";

const approved = { approved_on: "2026-12-01", approved_by: "Lina", sheet: "gates/x.md" };
const office = (code: string, kind: Office["kind"], extra: Partial<Office> = {}): Office => ({
  code,
  name: `Office ${code}`,
  kind,
  roles: ["DO"],
  guide_url: "https://guide.example.org",
  schedule_url: "https://fees.example.org",
  gate: approved,
  ...extra,
});
const data = (unitaryCovered = true): Dataset =>
  ({
    offices: [
      office("EP", "regional"),
      office("DE", "validation_state", { up_participant: true }),
      office("CH", "validation_state"),
      office("UP", "unitary", unitaryCovered ? {} : { gate: { approved_on: null, approved_by: null, sheet: null } }),
    ],
    files: {},
  }) as unknown as Dataset;
const scenario = (extra: Partial<Scenario>): Scenario =>
  ({
    id: "s",
    label: "",
    route: "direct",
    chapter2: false,
    filing_format: "xml",
    language: "en",
    priority_date: "2026-03-02",
    applicants: [],
    counts: {},
    offices: ["EP"],
    ep_states: ["DE", "CH"],
    ext_states: [],
    up_requested: false,
    entry_extended: {},
    years_budgeted: 20,
    display_currency: "EUR",
    overrides: {},
    ...extra,
  }) as Scenario;

test("normalise: country codes of the applicants are upper case", () => {
  const s = normalise(scenario({ applicants: [{ kind: "company", nationality: "ch", residence: "De" }] }), data());
  expect([s.applicants[0].nationality, s.applicants[0].residence]).toEqual(["CH", "DE"]);
});

test.describe("normalise: Unitary Patent participants", () => {
  test("unitary effect requested: participating states leave ep_states, others stay", () => {
    expect(normalise(scenario({ up_requested: true }), data()).ep_states).toEqual(["CH"]);
  });

  test("no unitary effect: participating states stay", () => {
    expect(normalise(scenario({}), data()).ep_states).toEqual(["DE", "CH"]);
  });

  test("Unitary Patent not covered: the request is dropped, participating states stay", () => {
    const s = normalise(scenario({ up_requested: true }), data(false));
    expect(s.up_requested).toBe(false);
    expect(s.ep_states).toEqual(["DE", "CH"]);
  });
});

test.describe("relevantApplicantFacts: facts left once the applicant kind is known", () => {
  test("a known filing language drops a condition tied to another language", () => {
    const tied = { all: [{ fact: "language", in: ["it"] }, { fact: "applicant.residence", in: ["IT"] }, { fact: "applicant.employees", lt: 250 }] };
    expect([...relevantApplicantFacts([tied], "company", undefined, { language: "en" })]).toEqual([]);
    expect([...relevantApplicantFacts([tied], "company", undefined, { language: "it" })].sort()).toEqual(["applicant.employees", "applicant.residence"]);
  });

  const kind = (...values: string[]) => ({ fact: "applicant.kind", in: values });
  const employees = { fact: "applicant.employees", lt: 10 };
  const turnover = { fact: "applicant.turnover_eur", lte: 2000000 };
  const micro = { all: [{ fact: "applicant.kind", eq: "company" }, employees, { any: [turnover, { fact: "applicant.balance_sheet_eur", lte: 2000000 }] }] };
  const small = { any: [kind("natural_person", "university"), { all: [{ fact: "applicant.kind", eq: "company" }, { fact: "applicant.employees", lte: 500 }] }] };

  test("a company still depends on its size facts", () => {
    expect([...relevantApplicantFacts([micro], "company")].sort()).toEqual(["applicant.balance_sheet_eur", "applicant.employees", "applicant.turnover_eur"]);
  });

  test("another kind decides the condition without them", () => {
    expect([...relevantApplicantFacts([micro], "natural_person")]).toEqual([]);
    expect([...relevantApplicantFacts([small], "university")]).toEqual([]);
    expect([...relevantApplicantFacts([small], "company")]).toEqual(["applicant.employees"]);
  });

  test("any with a true part and not are simplified", () => {
    expect([...relevantApplicantFacts([{ any: [kind("company"), employees] }], "company")]).toEqual([]);
    expect([...relevantApplicantFacts([{ all: [kind("company"), employees] }], "company")]).toEqual(["applicant.employees"]);
    expect([...relevantApplicantFacts([{ not: kind("company") }], "company")]).toEqual([]);
    expect([...relevantApplicantFacts([{ not: { all: [kind("company"), employees] } }], "company")]).toEqual(["applicant.employees"]);
    expect([...relevantApplicantFacts([{ all: [kind("university"), employees] }], "company")]).toEqual([]);
  });

  test("facts not about the applicant are kept as they are", () => {
    expect([...relevantApplicantFacts([{ all: [{ fact: "route", eq: "pct" }, employees] }], "company")].sort()).toEqual(["applicant.employees", "route"]);
  });
});

test.describe("applicantFieldsAsked: fields of reductions and of credit_eligibility, per applicant kind", () => {
  const withFiles = (): Dataset => {
    const base = data();
    const fee = {
      id: "compensation",
      credit: true,
      credit_eligibility: { eligibility: { all: [{ fact: "applicant.kind", eq: "company" }, { fact: "applicant.employees", lt: 10 }] } },
    };
    const reduction = { eligibility: { fact: "applicant.turnover_eur", lte: 5 } };
    return { ...base, files: { UP: { fees: [fee], reductions: [] }, EP: { fees: [], reductions: [reduction] } } } as unknown as Dataset;
  };

  test("a credit_eligibility fact is asked of a company when its office is selected; always-asked fields are not repeated", () => {
    const asked = applicantFieldsAsked(scenario({ up_requested: true, ep_states: [] }), withFiles(), "company");
    expect([...asked].sort()).toEqual(["employees", "turnover_eur"]);
  });

  test("not asked when its office is not selected", () => {
    expect([...applicantFieldsAsked(scenario({ ep_states: [] }), withFiles(), "company")]).toEqual(["turnover_eur"]);
  });

  test("not asked when the kind decides the condition", () => {
    const asked = applicantFieldsAsked(scenario({ up_requested: true, ep_states: [] }), withFiles(), "natural_person");
    expect([...asked]).toEqual(["turnover_eur"]); // the credit needs a company; the reduction does not name a kind
  });

  test("a credit_if / credit_unless reduction is asked even when no active fee is in its applies_to", () => {
    const base = data();
    const fee = { id: "offset", credit: true, credit_if: "micro" };
    const micro = { id: "micro", applies_to: ["not_active"], eligibility: { fact: "applicant.prior_filings_ep_5y", lt: 1 } };
    const other = { id: "reduced", applies_to: ["not_active"], eligibility: { fact: "applicant.is_student", eq: true } };
    const unless = { id: "offset2", credit: true, credit_unless: { office: "UP", reduction: "reduced" } };
    const files = { EP: { fees: [fee, unless], reductions: [micro] }, UP: { fees: [], reductions: [other] } };
    const asked = applicantFieldsAsked(scenario({ ep_states: [] }), { ...base, files } as unknown as Dataset, "natural_person");
    expect([...asked].sort()).toEqual(["is_student", "prior_filings_ep_5y"]);
  });

  test("normalise clears answers hidden for the applicant's kind and migrates numbers to a size band", () => {
    const s = scenario({
      version: "advanced", // the simple version keeps hidden answers for later
      up_requested: true,
      ep_states: [],
      applicants: [
        { kind: "natural_person", nationality: "CH", residence: "CH", employees: 5, turnover_eur: 1, size: "micro" },
        { kind: "company", nationality: "CH", residence: "CH", employees: 5, turnover_eur: 1000, balance_sheet_eur: 1000 },
      ] as Scenario["applicants"],
    });
    const out = normalise(s, withFiles());
    expect(out.applicants[0]).toEqual({ kind: "natural_person", nationality: "CH", residence: "CH" });
    expect(out.applicants[1]).toEqual({ kind: "company", nationality: "CH", residence: "CH", size: "micro" });
  });
});

// PCT dataset: RO-US and ISA-US/ISA-KR, IPEA-US (with ISA US only), national US and JP; `pending` codes not approved.
const pctData = (pending: string[] = []): Dataset =>
  ({
    offices: [
      office("RO-US", "international_authority", { name: "USPTO as receiving Office" }),
      office("ISA-US", "international_authority", { name: "USPTO as search authority", competence: { ro: ["US"] } }),
      office("ISA-KR", "international_authority", { name: "KIPO as search authority", competence: { ro: ["US"] } }),
      office("IPEA-US", "international_authority", { name: "USPTO as examining authority", competence: { ro: ["US"], isa: ["US"] } }),
      office("US", "national", { name: "United States Patent and Trademark Office" }),
      office("JP", "national", { name: "Japan Patent Office" }),
      office("EP", "regional", { name: "European Patent Office" }),
      office("DE", "validation_state", { name: "Germany", up_participant: true }),
      office("UP", "unitary", { name: "Unitary Patent" }),
    ].map((entry) => (pending.includes(entry.code) ? { ...entry, gate: { approved_on: null, approved_by: null, sheet: null } } : entry)),
    files: {},
  }) as unknown as Dataset;
const pct = (extra: Partial<Scenario>): Scenario =>
  scenario({ route: "pct", ro: "US", isa: "US", offices: ["US", "JP"], ep_states: [], ...extra });

test.describe("normalise: repeated codes from a crafted hash", () => {
  test("offices, EP states and extension states keep each code once", () => {
    const s = normalise(scenario({ offices: ["EP", "EP"], ep_states: ["CH", "CH"] }), data());
    expect(s.offices).toEqual(["EP"]);
    expect(s.ep_states).toEqual(["CH"]);
  });
});

test.describe("default scenario and normalise: include_renewals", () => {
  test("default scenario includes renewal fees; normalise keeps the choice", () => {
    const withSettings = { ...data(), settings: { default_years: 20 } } as unknown as Dataset;
    const facts = { filing_format: { scope: "scenario", type: "enum", label: "", values: ["xml"] } } as unknown as FactDefinitions;
    expect(defaultScenario(withSettings, facts, "2026-12-12").include_renewals).toBe(true);
    expect(normalise(scenario({ include_renewals: false }), data()).include_renewals).toBe(false);
    expect(normalise(scenario({ include_renewals: true }), data()).include_renewals).toBe(true);
  });
});

test.describe("US favourable report question", () => {
  test("asked when the US is chosen and the search authority is the USPTO", () => {
    expect(usFavourableAsked(pct({}))).toBe(true);
  });

  test("asked with Chapter II and the USPTO as examining authority, whatever the search authority", () => {
    expect(usFavourableAsked(pct({ isa: "KR", chapter2: true, ipea: "US" }))).toBe(true);
  });

  test("not asked without the US among the offices, or when neither USPTO role is chosen", () => {
    expect(usFavourableAsked(pct({ offices: ["JP"] }))).toBe(false);
    expect(usFavourableAsked(pct({ isa: "KR", chapter2: true, ipea: "KR" }))).toBe(false);
    expect(usFavourableAsked(pct({ isa: "KR", chapter2: false, ipea: "US" }))).toBe(false);
  });

  test("normalise keeps the answer on that condition, without Chapter II too", () => {
    expect(normalise(pct({ version: "advanced", iper_favourable: true }), pctData()).iper_favourable).toBe(true);
    expect(normalise(pct({ version: "advanced", isa: "KR", iper_favourable: true }), pctData()).iper_favourable).toBeUndefined();
    expect(normalise(pct({ version: "advanced", offices: ["JP"], iper_favourable: true }), pctData()).iper_favourable).toBeUndefined();
    // simple version: kept for the advanced version
    expect(normalise(pct({ isa: "KR", iper_favourable: true }), pctData()).iper_favourable).toBe(true);
  });
});

test.describe("changedChoices: what normalise changed in a saved link, by office name", () => {
  test("nothing changed: no entries", () => {
    const before = pct({});
    expect(changedChoices(before, normalise(before, pctData()), pctData())).toEqual([]);
  });

  test("an office no longer covered is named", () => {
    const before = pct({});
    const data = pctData(["JP"]);
    expect(changedChoices(before, normalise(before, data), data)).toEqual(["Japan Patent Office not covered"]);
  });

  test("an office missing from the data is named by its code", () => {
    const before = pct({ offices: ["US", "XZ"] });
    expect(changedChoices(before, normalise(before, pctData()), pctData())).toEqual(["an office not in the data (XZ) not covered"]);
  });

  test("search authority swapped for the first covered one", () => {
    const before = pct({ isa: "KR" });
    const data = pctData(["ISA-KR"]);
    expect(changedChoices(before, normalise(before, data), data)).toEqual(["search authority changed to USPTO as search authority"]);
  });

  test("no covered authority left: the authority is named as not covered", () => {
    const before = pct({});
    const data = pctData(["ISA-US", "ISA-KR"]);
    expect(changedChoices(before, normalise(before, data), data)).toEqual(["search authority USPTO as search authority not covered"]);
  });

  test("unitary effect request and the favourable report answer dropped", () => {
    const before = pct({ version: "advanced", offices: ["EP"], up_requested: true, isa: "US", iper_favourable: true });
    const data = pctData(["UP"]);
    expect(changedChoices(before, normalise(before, data), data)).toEqual([
      "Unitary Patent not covered",
      "answer on the USPTO favourable report removed",
    ]);
  });

  test("repeated codes are not reported as changes", () => {
    const before = pct({ offices: ["US", "US"] });
    expect(changedChoices(before, normalise(before, pctData()), pctData())).toEqual([]);
  });
});
  test("renewals off: saved timing overrides are dropped, other overrides kept", () => {
    const overrides = { DE: { grant_after_months: 40, examination_request_months: 12 }, CH: { grant_after_months: 30, counts: { claims_total: 5 } } };
    const off = normalise(scenario({ include_renewals: false, overrides } as Partial<Scenario>), data());
    expect(off.overrides).toEqual({ CH: { counts: { claims_total: 5 } } });
    const on = normalise(scenario({ overrides } as Partial<Scenario>), data());
    expect(on.overrides.DE).toEqual({ grant_after_months: 40, examination_request_months: 12 });
  });

test("Basic version calculates a patent: a utility model choice applies in Advanced only", () => {
  expect(normalise(scenario({ protection: "utility_model" }), data()).protection).toBeUndefined();
  expect(normalise(scenario({ version: "advanced", protection: "utility_model" }), data()).protection).toBe("utility_model");
});

test.describe("an office outside the PCT", () => {
  const withDirectOnly = (): Dataset => {
    const base = data();
    return { ...base, offices: [...base.offices, office("PK", "national", { direct_only: true })] };
  };

  test("is dropped on the PCT route and kept on the direct route", () => {
    const offices = ["EP", "PK"];
    expect(normalise(scenario({ route: "pct", offices }), withDirectOnly()).offices).toEqual(["EP"]);
    expect(normalise(scenario({ route: "direct", offices }), withDirectOnly()).offices).toEqual(offices);
  });
});

test.describe("member states of a regional office", () => {
  const regional = { offices: [office("AP", "regional", { member_states: ["KE", "UG"] })], files: {} } as unknown as Dataset;

  test("only its own member states are kept, each once", () => {
    const s = normalise(scenario({ offices: ["AP"], member_states: { AP: ["KE", "KE", "DE"], XX: ["KE"] } }), regional);
    expect(s.member_states).toEqual({ AP: ["KE"] });
  });

  test("office not chosen: its states are dropped", () => {
    expect(normalise(scenario({ offices: [], member_states: { AP: ["KE"] } }), regional).member_states).toBeUndefined();
  });
});
