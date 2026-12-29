import { expect, test } from "@playwright/test";
import { bucket, dueDates, scenarioDates, timeline } from "../../site/src/engine/dates";
import type { Dates } from "../../site/src/engine/dates";
import type { Counts, FeeRecord, Scenario, Settings, Timing } from "../../site/src/engine/types";

// Synthetic records only: months, dates and amounts here are test fixtures, not fee data.

const settings: Settings = {
  stale_days: 45,
  within_bucket_months: 24,
  default_years: 20,
  rates_source: "ECB",
  priority_months: 12,
  priority_restoration_months: 2,
  patent_term_years: 20,
  compare_max: 4,
  settings_sources: {},
};

const counts: Counts = {
  claims_total: 0,
  claims_independent: 0,
  claims_multiple_dependent: 0,
  pages_total: 0,
  pages_description: 0,
  sheets: 0,
  drawings_sheets: 0,
};

function scenario(extra: Partial<Scenario> = {}): Scenario {
  return {
    id: "s",
    label: "synthetic",
    route: "pct",
    ro: "CH",
    isa: "ISA-EP",
    chapter2: false,
    filing_format: "xml",
    language: "en",
    priority_date: "2026-01-15",
    applicants: [{ kind: "company", nationality: "CH", residence: "CH" }],
    counts,
    offices: ["EP", "US"],
    ep_states: [],
    ext_states: [],
    up_requested: false,
    entry_extended: {},
    years_budgeted: 20,
    display_currency: "EUR",
    overrides: {},
    ...extra,
  };
}

function timing(extra: Partial<Timing> = {}): Timing {
  return {
    entry_months: 30,
    grant_after_months: 36,
    sources: [{ url: "https://example.org", part: "x", page_updated: "2026-01-01" }],
    checked_on: "2026-12-01",
    ...extra,
  };
}

function record(due: FeeRecord["due"], extra: Partial<FeeRecord> = {}): FeeRecord {
  return {
    id: "fee",
    stage: "renewal",
    name: "Synthetic fee",
    versions: [{ amount: 100, currency: "EUR", valid_from: "2026-01-01" }],
    due,
    sources: [{ url: "https://example.org", part: "x", page_updated: "2026-01-01" }],
    checked_on: "2026-12-01",
    ...extra,
  };
}

function datesOf(s: Scenario, office: string, t: Timing): Dates {
  return scenarioDates(s, office, t, settings);
}

function renewal(year: number, catch_up: "entry" | "grant" | "none", extra: Partial<FeeRecord> = {}): FeeRecord {
  return record({ renewal_year: year, base: "filing", catch_up }, extra);
}

test.describe("scenario dates", () => {
  test("PCT entry 30 vs 31 months from priority, 32 with entry_extended", () => {
    const s = scenario();
    expect(datesOf(s, "EP", timing()).entry).toBe("2028-07-15");
    expect(datesOf(s, "EP", timing({ entry_months: 31 })).entry).toBe("2028-08-15");
    const extendable = timing({ entry_months: 30, entry_months_extended: 32 });
    expect(datesOf(s, "EP", extendable).entry).toBe("2028-07-15");
    expect(datesOf(scenario({ entry_extended: { EP: true } }), "EP", extendable).entry).toBe("2028-09-15");
    expect(datesOf(scenario({ entry_extended: { US: true } }), "EP", extendable).entry).toBe("2028-07-15");
  });

  test("PCT: international filing 12 months after priority is the filing date; grant from entry", () => {
    const d = datesOf(scenario(), "EP", timing());
    expect(d).toMatchObject({ priority: "2026-01-15", intl_filing: "2027-01-15", filing: "2027-01-15" });
    expect(d.grant).toBe("2031-07-15");
  });

  test("direct: first office filed at priority, others 12 months later; no entry; grant from filing", () => {
    const s = scenario({ route: "direct", ro: undefined, isa: undefined, offices: ["US", "EP"] });
    const first = datesOf(s, "US", timing());
    expect(first).toEqual({ priority: "2026-01-15", filing: "2026-01-15", grant: "2029-01-15", examination_request: "2026-01-15" });
    const other = datesOf(s, "EP", timing());
    expect(other.filing).toBe("2027-01-15");
    expect(other.entry).toBeUndefined();
    expect(other.intl_filing).toBeUndefined();
  });

  test("PCT intl_filing_date given: it is the filing date; equal to priority = no priority claim", () => {
    const later = datesOf(scenario({ intl_filing_date: "2026-09-01" }), "EP", timing());
    expect(later).toMatchObject({ intl_filing: "2026-09-01", filing: "2026-09-01", entry: "2028-07-15" });
    const firstFiling = datesOf(scenario({ intl_filing_date: "2026-01-15" }), "EP", timing());
    expect(firstFiling).toMatchObject({ priority: "2026-01-15", intl_filing: "2026-01-15", filing: "2026-01-15" });
  });

  test("priority kept up to the end of the restoration window, lost one day later", () => {
    const kept = datesOf(scenario({ intl_filing_date: "2027-03-15" }), "EP", timing());
    expect(kept).toMatchObject({ priority: "2026-01-15", intl_filing: "2027-03-15", entry: "2028-07-15" });
    expect(kept.priority_lost).toBeUndefined();
    const lostTiming = timing({ examination_request_months: 36, examination_request_base: "priority" });
    const lost = datesOf(scenario({ intl_filing_date: "2027-03-16" }), "EP", lostTiming);
    expect(lost).toMatchObject({ priority: "2027-03-16", filing: "2027-03-16", entry: "2029-09-16", priority_lost: true });
    expect(lost.examination_request).toBe("2030-03-16");
  });

  test("grant override replaces default", () => {
    const s = scenario({ overrides: { EP: { grant_after_months: 48 } } });
    expect(datesOf(s, "EP", timing()).grant).toBe("2032-07-15");
    expect(datesOf(s, "US", timing()).grant).toBe("2031-07-15");
  });

  test("grant_base examination_request, PCT: grant counted from the request, its months and base, override kept", () => {
    const fromRequest = timing({ grant_after_months: 25, grant_base: "examination_request" });
    expect(datesOf(scenario(), "EP", fromRequest)).toMatchObject({ entry: "2028-07-15", examination_request: "2028-07-15", grant: "2030-08-15" });
    const requestLater = timing({ grant_after_months: 25, grant_base: "examination_request", examination_request_months: 6, examination_request_base: "entry" });
    expect(datesOf(scenario(), "EP", requestLater)).toMatchObject({ examination_request: "2029-01-15", grant: "2031-02-15" });
    const overridden = scenario({ overrides: { EP: { grant_after_months: 30 } } });
    expect(datesOf(overridden, "EP", requestLater).grant).toBe("2031-07-15");
  });

  test("PCT: an examination request computed before entry is made at entry (EP: priority + 24 months)", () => {
    const fromPriority = timing({ entry_months: 31, grant_after_months: 25, grant_base: "examination_request", examination_request_months: 24, examination_request_base: "priority" });
    expect(datesOf(scenario(), "EP", fromPriority)).toMatchObject({ entry: "2028-08-15", examination_request: "2028-08-15", grant: "2030-09-15" });
  });

  test("grant_base examination_request, direct: grant counted from a request months after priority", () => {
    const s = scenario({ route: "direct", ro: undefined, isa: undefined, offices: ["EP"] });
    const fromRequest = timing({ grant_after_months: 25, grant_base: "examination_request", examination_request_months: 24, examination_request_base: "priority" });
    expect(datesOf(s, "EP", fromRequest)).toEqual({ priority: "2026-01-15", filing: "2026-01-15", examination_request: "2028-01-15", grant: "2030-02-15" });
    const atFiling = timing({ grant_after_months: 25, grant_base: "examination_request" });
    expect(datesOf(s, "EP", atFiling).grant).toBe("2028-02-15");
  });

  test("examination request: months from its base, override wins, absent months = entry", () => {
    const s = scenario();
    expect(datesOf(s, "JP", timing()).examination_request).toBe("2028-07-15");
    expect(datesOf(s, "JP", timing({ examination_request_months: 36 })).examination_request).toBe("2030-01-15");
    const fromPriority = timing({ examination_request_months: 36, examination_request_base: "priority" });
    expect(datesOf(s, "JP", fromPriority).examination_request).toBe("2029-01-15");
    const fromEntry = timing({ examination_request_months: 6, examination_request_base: "entry" });
    expect(datesOf(s, "JP", fromEntry).examination_request).toBe("2029-01-15");
    const overridden = scenario({ overrides: { JP: { examination_request_months: 24 } } });
    expect(datesOf(overridden, "JP", timing({ examination_request_months: 36 })).examination_request).toBe(
      "2029-01-15",
    );
  });

  test("no timing (IB, international-phase authority): scenario dates only", () => {
    expect(scenarioDates(scenario(), "IB", undefined, settings)).toEqual({
      priority: "2026-01-15",
      filing: "2027-01-15",
      intl_filing: "2027-01-15",
    });
    const lost = scenarioDates(scenario({ intl_filing_date: "2027-06-01" }), "IB", undefined, settings);
    expect(lost).toEqual({ priority: "2027-06-01", filing: "2027-06-01", intl_filing: "2027-06-01", priority_lost: true });
  });

  test("no timing: fees due on entry or grant, or payable by grant, give no date", () => {
    const d = scenarioDates(scenario(), "IB", undefined, settings);
    const s = scenario();
    expect(dueDates(record({ base: "intl_filing", months: 0 }), d, s)).toEqual(["2027-01-15"]);
    expect(dueDates(record({ base: "entry", months: 0 }), d, s)).toEqual([]);
    expect(dueDates(record({ base: "grant", months: 0 }), d, s)).toEqual([]);
    expect(dueDates(record({ base: "intl_filing", months: 0 }, { payable: "before_grant" }), d, s)).toEqual([]);
  });
});

test.describe("due dates", () => {
  const s = scenario();
  const entry31 = datesOf(s, "EP", timing({ entry_months: 31 })); // filing 2027-01-15, entry 2028-08-15
  const d = datesOf(s, "EP", timing()); // filing 2027-01-15, entry 2028-07-15, grant 2031-07-15

  test("months from a base", () => {
    expect(dueDates(record({ base: "entry", months: 0 }), d, s)).toEqual(["2028-07-15"]);
    expect(dueDates(record({ base: "examination_request", months: 6 }), d, s)).toEqual(["2029-01-15"]);
  });

  test("base absent on the route -> no due date", () => {
    const direct = scenario({ route: "direct", offices: ["EP"] });
    const dd = datesOf(direct, "EP", timing());
    expect(dueDates(record({ base: "entry", months: 0 }), dd, direct)).toEqual([]);
    expect(dueDates(record({ base: "intl_filing", months: 0 }), dd, direct)).toEqual([]);
  });

  test("EP renewal year 3 from filing, after a 31-month entry with a priority claim: its own date", () => {
    expect(dueDates(renewal(3, "entry"), entry31, s)).toEqual(["2029-01-15"]);
  });

  test("no-priority PCT: EP renewal year 3 falls before the 31-month entry and is due on the entry date", () => {
    const first = scenario({ intl_filing_date: "2026-01-15" });
    const dd = datesOf(first, "EP", timing({ entry_months: 31 })); // filing 2026-01-15, entry 2028-08-15
    const ep = (year: number) =>
      dueDates(record({ renewal_year: year, base: "filing", catch_up: "entry", day: "month_end" }), dd, first);
    expect(ep(3)).toEqual(["2028-08-15"]);
    expect(ep(4)).toEqual(["2029-01-31"]);
  });

  test("day year_start moves the computed date to 1 January of its year, so a 20-year budget holds 20 annual fees", () => {
    const annual = (year: number) =>
      dueDates(record({ renewal_year: year + 1, base: "filing", catch_up: "none", day: "year_start" }), { priority: "2026-06-01", filing: "2026-06-01" }, { ...s, years_budgeted: 20 });
    expect(annual(1)).toEqual(["2027-01-01"]);
    expect(annual(20)).toEqual(["2046-01-01"]);
    expect(annual(21)).toEqual([]);
  });

  test("day month_end moves the computed date to its month's last day; same keeps it", () => {
    expect(dueDates(record({ renewal_year: 3, base: "filing", catch_up: "none", day: "month_end" }), d, s)).toEqual([
      "2029-01-31",
    ]);
    expect(dueDates(record({ base: "priority", months: 1, day: "month_end" }), d, s)).toEqual(["2026-02-28"]);
    expect(dueDates(record({ base: "priority", months: 1, day: "same" }), d, s)).toEqual(["2026-02-15"]);
  });

  test("day day_before is the last day of the preceding patent year; month_end_before the end of that day's month", () => {
    const june = { priority: "2026-06-01", filing: "2026-06-01" };
    expect(dueDates(record({ renewal_year: 6, base: "filing", catch_up: "none", day: "day_before" }), june, s)).toEqual(["2031-05-31"]);
    expect(dueDates(record({ renewal_year: 6, base: "filing", catch_up: "none", day: "month_end_before" }), june, s)).toEqual(["2031-05-31"]);
    expect(dueDates(record({ renewal_year: 3, base: "filing", catch_up: "none", day: "month_end_before" }), d, s)).toEqual(["2029-01-31"]);
    // year 11 falls due inside year 10 but pays for year 11: outside a 10-year budget
    const ten = { ...s, years_budgeted: 10 };
    expect(dueDates(record({ renewal_year: 10, base: "filing", catch_up: "none", day: "day_before" }), june, ten)).toEqual(["2035-05-31"]);
    expect(dueDates(record({ renewal_year: 11, base: "filing", catch_up: "none", day: "day_before" }), june, ten)).toEqual([]);
  });

  test("catch_up none keeps the year's own start", () => {
    expect(dueDates(renewal(2, "none"), entry31, s)).toEqual(["2028-01-15"]);
  });

  test("years before grant accumulate and fall due at grant (catch_up grant), later years on their own date", () => {
    for (const year of [1, 2, 3]) expect(dueDates(renewal(year, "grant"), d, s)).toEqual(["2031-07-15"]);
    expect(dueDates(renewal(6, "grant"), d, s)).toEqual(["2032-01-15"]);
  });

  test("US maintenance 42 months from grant", () => {
    expect(dueDates(record({ base: "grant", months: 42 }), d, s)).toEqual(["2035-01-15"]);
  });

  test("EP renewal stops at grant (before_grant); UP renewal starts after (after_grant)", () => {
    const ep = (year: number) => dueDates(renewal(year, "entry", { payable: "before_grant" }), d, s);
    const up = (year: number) => dueDates(renewal(year, "none", { payable: "after_grant" }), d, s);
    expect(ep(5)).toEqual(["2031-01-15"]);
    expect(ep(6)).toEqual([]);
    expect(up(5)).toEqual([]);
    expect(up(6)).toEqual(["2032-01-15"]);
    // due exactly on grant: before_grant drops it, after_grant keeps it
    expect(dueDates(record({ base: "grant", months: 0 }, { payable: "before_grant" }), d, s)).toEqual([]);
    expect(dueDates(record({ base: "grant", months: 0 }, { payable: "after_grant" }), d, s)).toEqual(["2031-07-15"]);
  });

  test("renewal year split at grant by year start, not by month-end due date", () => {
    const at = (grant: string): Dates => ({ priority: "2026-01-15", filing: "2027-01-15", grant });
    const ep = (year: number, d: Dates) =>
      dueDates(
        record({ renewal_year: year, base: "filing", catch_up: "entry", day: "month_end" }, { payable: "before_grant" }),
        d,
        s,
      );
    const up = (year: number, d: Dates) =>
      dueDates(
        record({ renewal_year: year, base: "filing", catch_up: "none", day: "month_end" }, { payable: "after_grant" }),
        d,
        s,
      );
    const inMonth = at("2031-01-20"); // grant between year 5 anniversary and its month end
    expect(ep(5, inMonth)).toEqual(["2031-01-31"]);
    expect(up(5, inMonth)).toEqual([]);
    expect(ep(6, inMonth)).toEqual([]);
    expect(up(6, inMonth)).toEqual(["2032-01-31"]);
    const onAnniversary = at("2031-01-15"); // grant on year 5 start: year 5 is the grant year, still the EPO's
    expect(ep(5, onAnniversary)).toEqual(["2031-01-31"]);
    expect(up(5, onAnniversary)).toEqual([]);
    expect(up(6, onAnniversary)).toEqual(["2032-01-31"]);
  });

  test("grant_year_and_after: the year containing grant is due at grant, later years at their start", () => {
    const cn = (year: number, dd: Dates) => dueDates(renewal(year, "grant", { payable: "grant_year_and_after" }), dd, s);
    const at = (grant: string): Dates => ({ priority: "2026-01-15", filing: "2027-01-15", grant });
    const inside = at("2031-07-15"); // grant inside year 5 (2031-01-15 .. 2032-01-14)
    expect(cn(4, inside)).toEqual([]);
    expect(cn(5, inside)).toEqual(["2031-07-15"]);
    expect(cn(6, inside)).toEqual(["2032-01-15"]);
    const onStart = at("2031-01-15"); // grant exactly on year 5 start: year 4 ended, year 5 is the grant year
    expect(cn(4, onStart)).toEqual([]);
    expect(cn(5, onStart)).toEqual(["2031-01-15"]);
    expect(cn(6, onStart)).toEqual(["2032-01-15"]);
    const monthEnd = (year: number, dd: Dates) =>
      dueDates(
        record({ renewal_year: year, base: "filing", catch_up: "none", day: "month_end" }, { payable: "grant_year_and_after" }),
        dd,
        s,
      );
    expect(monthEnd(5, at("2031-01-20"))).toEqual(["2031-01-20"]);
    expect(monthEnd(6, at("2031-01-20"))).toEqual(["2032-01-31"]);
  });

  test("grant_calendar_year_and_after: years counted by calendar year; the grant's calendar year due at grant", () => {
    const mx = (year: number, dd: Dates) =>
      dueDates(renewal(year, "none", { payable: "grant_calendar_year_and_after" }), dd, s);
    // filed June 2027: year 1 = calendar 2027, year 4 = 2030, year 5 = 2031
    const april = { priority: "2026-06-01", filing: "2027-06-01", grant: "2031-04-01" };
    expect(mx(4, april)).toEqual([]); // calendar 2030: covered by the title fee
    expect(mx(5, april)).toEqual(["2031-04-01"]); // calendar 2031 = grant year: paid at grant
    expect(mx(6, april)).toEqual(["2032-06-01"]); // later years in the filing anniversary month
    const october = { priority: "2026-06-01", filing: "2027-06-01", grant: "2031-10-01" };
    expect(mx(4, october)).toEqual([]);
    expect(mx(5, october)).toEqual(["2031-10-01"]);
    expect(mx(6, october)).toEqual(["2032-06-01"]);
    expect(mx(5, { priority: "2026-06-01", filing: "2027-06-01" })).toEqual([]); // no grant date
    const newYear = { priority: "2026-06-01", filing: "2027-06-01", grant: "2031-01-01" };
    expect(mx(4, newYear)).toEqual([]);
    expect(mx(5, newYear)).toEqual(["2031-01-01"]);
    const yearEnd = { priority: "2026-06-01", filing: "2027-06-01", grant: "2030-12-31" };
    expect(mx(4, yearEnd)).toEqual(["2030-12-31"]);
    expect(mx(5, yearEnd)).toEqual(["2031-06-01"]);
  });

  test("grant_year_and_after without a grant date: nothing due", () => {
    const noGrant: Dates = { priority: "2026-01-15", filing: "2027-01-15" };
    for (const year of [1, 5, 6]) {
      expect(dueDates(renewal(year, "grant", { payable: "grant_year_and_after" }), noGrant, s)).toEqual([]);
    }
  });

  test("years_budgeted 10 drops year 11+", () => {
    const ten = scenario({ years_budgeted: 10 });
    const dd = datesOf(ten, "EP", timing());
    expect(dueDates(renewal(10, "none"), dd, ten)).toEqual(["2036-01-15"]);
    expect(dueDates(renewal(11, "none"), dd, ten)).toEqual([]);
    expect(dueDates(record({ base: "filing", months: 120 }), dd, ten)).toEqual([]);
  });
});

test.describe("bucket", () => {
  test("edge on the last day of the window", () => {
    const today = "2026-12-10";
    expect(bucket("2028-12-10", today, settings)).toBe("within");
    expect(bucket("2028-12-11", today, settings)).toBe("projected");
    expect(bucket("2026-11-01", today, settings)).toBe("within");
  });
});

test.describe("timeline", () => {
  test("sums per year and currency, years ascending", () => {
    const lines = [
      { due: "2028-01-01", amount: 10, currency: "EUR" },
      { due: "2027-03-01", amount: 100, currency: "EUR" },
      { due: "2027-05-01", amount: 30, currency: "USD" },
      { due: "2027-11-30", amount: 50, currency: "EUR" },
    ];
    expect(timeline(lines)).toEqual([
      { year: 2027, by_currency: { EUR: 150, USD: 30 } },
      { year: 2028, by_currency: { EUR: 10 } },
    ]);
  });

  test("sums exactly: 0.1 + 0.2 = 0.3", () => {
    const lines = [
      { due: "2028-01-01", amount: 0.1, currency: "EUR" },
      { due: "2028-02-01", amount: 0.2, currency: "EUR" },
    ];
    expect(timeline(lines)).toEqual([{ year: 2028, by_currency: { EUR: 0.3 } }]);
  });
});
