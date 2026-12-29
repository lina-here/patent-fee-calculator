import { addDays, addMonths, monthEnd } from "./calendar";
import { add, exact, type Fraction, toNumber } from "./rounding";
import type { FeeRecord, Scenario, Settings, Timing } from "./types";

const MONTHS_PER_YEAR = 12; // unit: calendar constant

export interface Dates {
  priority: string; // priority date; = intl_filing when the priority claim is lost
  filing: string;
  intl_filing?: string; // PCT route only
  entry?: string; // PCT route only: national/regional phase entry
  examination_request?: string;
  grant?: string; // absent when the office has no timing (IB, international-phase authorities)
  priority_lost?: true; // PCT: intl_filing after priority period + restoration window
}

type PriorityPeriods = Pick<Settings, "priority_months" | "priority_restoration_months">;

// day: month_end -> last day of the date's month; year_start -> 1 January of its year (SA Law Art. 18);
// day_before -> the day before (renewal year: last day of the preceding year, e.g. SI, CY, ME);
// month_end_before -> last day of the month holding the day before (BG: month in which the preceding year expires)
function onDay(iso: string, day: FeeRecord["due"]["day"]): string {
  if (day === "month_end") return monthEnd(iso);
  if (day === "day_before") return addDays(iso, -1);
  if (day === "month_end_before") return monthEnd(addDays(iso, -1));
  if (day === "year_start") return `${iso.slice(0, "yyyy".length)}-01-01`; // format
  return iso;
}

const BEFORE_YEAR_DAYS = new Set<FeeRecord["due"]["day"]>(["day_before", "month_end_before"]);

function addYears(iso: string, years: number): string {
  return addMonths(iso, years * MONTHS_PER_YEAR);
}

// Key dates of one office's application.
// PCT: intl_filing = s.intl_filing_date, absent = priority + priority_months; it is the office's filing date;
//   = priority -> PCT first filing. Later than priority + priority_months + priority_restoration_months -> priority
//   lost: priority-based dates (entry, base "priority") count from intl_filing. Earlier than priority -> RangeError
//   (schema: on or after priority_date; used as filing date it would end the budget window early, fees dropped).
// Direct: first office (s.ro, else offices[0]) files at priority, others priority + priority_months.
// Grant from entry (PCT) or filing (direct); grant_base "examination_request" -> from the examination request date.
// Examination request base "entry" on direct route -> filing.
// No timing (IB, international-phase authorities): scenario dates only (priority, filing, intl_filing).
export function scenarioDates(s: Scenario, office: string, timing: Timing | undefined, periods: PriorityPeriods): Dates {
  const override = s.overrides[office] ?? {};
  let priority = s.priority_date;
  let priority_lost = false;
  let filing: string;
  let intl_filing: string | undefined;
  let entry: string | undefined;
  if (s.route === "pct") {
    if (s.intl_filing_date !== undefined && s.intl_filing_date < s.priority_date) {
      throw new RangeError(
        `international filing date ${s.intl_filing_date} is before the priority date ${s.priority_date}`,
      );
    }
    intl_filing = s.intl_filing_date ?? addMonths(priority, periods.priority_months);
    filing = intl_filing;
    const restorationEnd = addMonths(priority, periods.priority_months + periods.priority_restoration_months);
    if (intl_filing > restorationEnd) {
      priority = intl_filing;
      priority_lost = true;
    }
    if (timing) {
      const extended = s.entry_extended[office] === true;
      const months = (extended ? timing.entry_months_extended : undefined) ?? timing.entry_months;
      if (months !== undefined) entry = addMonths(priority, months);
    }
  } else {
    const firstOffice = s.ro ?? s.offices[0];
    filing = office === firstOffice ? priority : addMonths(priority, periods.priority_months);
  }
  if (!timing) {
    const scenarioOnly: Dates = { priority, filing };
    if (intl_filing !== undefined) scenarioOnly.intl_filing = intl_filing;
    if (priority_lost) scenarioOnly.priority_lost = true;
    return scenarioOnly;
  }
  const requestMonths = override.examination_request_months ?? timing.examination_request_months;
  let examination_request: string;
  if (requestMonths === undefined) {
    examination_request = entry ?? filing;
  } else {
    const base = { priority, filing, entry }[timing.examination_request_base ?? "filing"];
    examination_request = addMonths(base ?? filing, requestMonths);
    // PCT: no request before entry into the national or regional phase; one computed earlier is made at entry
    if (entry !== undefined && examination_request < entry) examination_request = entry;
  }
  const grantBase = timing.grant_base === "examination_request" ? examination_request : (entry ?? filing);
  const grant = addMonths(grantBase, override.grant_after_months ?? timing.grant_after_months);
  const dates: Dates = { priority, filing, grant, examination_request };
  if (intl_filing !== undefined) dates.intl_filing = intl_filing;
  if (entry !== undefined) dates.entry = entry;
  if (priority_lost) dates.priority_lost = true;
  return dates;
}

// Due date of a fee: [] when it does not fall due within the budget, else one date.
// Months due: base + months; then day (onDay). payable: before_grant keeps due < grant,
//   after_grant keeps due >= grant.
// Renewal year N: starts base + (N-1) years. payable splits by that start (EPC Art. 86(2): the grant year is the
//   office's): before_grant keeps start <= grant, after_grant keeps start > grant. grant_year_and_after (CN: the
//   grant year's fee is paid at registration) also keeps the year containing grant (start <= grant < next start),
//   due at grant; years ending on or before grant dropped. Reported date: the start, then day (onDay), then
//   catch_up moves a date before entry/grant to that date ("none": no move). grant_calendar_year_and_after (MX):
//   year N = calendar year of base + N - 1; years before grant's calendar year dropped, that year due at grant,
//   later years at their start. Months dues: grant_year_and_after =
//   after_grant (schema allows it on renewal_year dues only).
// Budget end: due on or after filing + years_budgeted years dropped (day_before/month_end_before: by year start). A base or (for payable) grant date the
//   office lacks -> [].
export function dueDates(r: FeeRecord, d: Dates, s: Scenario): string[] {
  const base = d[r.due.base];
  if (base === undefined) return [];
  const grant = d.grant;
  let due: string;
  let budgetDate: string | undefined;
  if ("renewal_year" in r.due) {
    const yearStart = addYears(base, r.due.renewal_year - 1);
    if (r.payable === "before_grant" && (grant === undefined || yearStart > grant)) return [];
    if (r.payable === "after_grant" && (grant === undefined || yearStart <= grant)) return [];
    const grantYearRule = r.payable === "grant_year_and_after";
    if (grantYearRule && (grant === undefined || addYears(base, r.due.renewal_year) <= grant)) return [];
    // calendar-year count (MX Tarifa SEGUNDA): year N = calendar year of base + N - 1
    const calendarRule = r.payable === "grant_calendar_year_and_after";
    const calendarYear = yearStart.slice(0, "yyyy".length); // format
    if (calendarRule && (grant === undefined || calendarYear < grant.slice(0, "yyyy".length))) return []; // format
    if (calendarRule && grant !== undefined && calendarYear === grant.slice(0, "yyyy".length)) { // format
      due = grant; // the grant's calendar year: paid at grant
    } else if (grantYearRule && grant !== undefined && yearStart <= grant) {
      due = grant; // the year containing grant: paid at grant
    } else {
      due = onDay(yearStart, r.due.day);
      // a fee due before its year starts still pays for that year: the budget counts it by its year start
      if (BEFORE_YEAR_DAYS.has(r.due.day)) budgetDate = yearStart;
      const catchUp = r.due.catch_up === "none" ? undefined : d[r.due.catch_up];
      if (catchUp !== undefined && due < catchUp) due = budgetDate = catchUp;
    }
  } else {
    due = onDay(addMonths(base, r.due.months), r.due.day);
    if (r.payable === "before_grant" && (grant === undefined || due >= grant)) return [];
    if (
      (r.payable === "after_grant" || r.payable === "grant_year_and_after" || r.payable === "grant_calendar_year_and_after") &&
      (grant === undefined || due < grant)
    ) {
      return [];
    }
  }
  if ((budgetDate ?? due) >= addYears(d.filing, s.years_budgeted)) return [];
  return [due];
}

// "within" = due on or before today + within_bucket_months (past dates included); else "projected".
export function bucket(
  due: string,
  today: string,
  settings: Pick<Settings, "within_bucket_months">,
): "within" | "projected" {
  return due <= addMonths(today, settings.within_bucket_months) ? "within" : "projected";
}

// Sum of line amounts per calendar year of due date and currency, years ascending. Amounts as given (credits
// already negative); summed exactly (0.1 + 0.2 = 0.3).
export function timeline(
  lines: { due: string; amount: number; currency: string }[],
): { year: number; by_currency: Record<string, number> }[] {
  const byYear = new Map<number, Record<string, Fraction>>();
  for (const line of lines) {
    const year = Number(line.due.split("-")[0]);
    const totals = byYear.get(year) ?? {};
    totals[line.currency] = add(totals[line.currency] ?? exact(0), exact(line.amount));
    byYear.set(year, totals);
  }
  return [...byYear.keys()]
    .sort((a, b) => a - b)
    .map((year) => ({
      year,
      by_currency: Object.fromEntries(Object.entries(byYear.get(year)!).map(([cur, sum]) => [cur, toNumber(sum)])),
    }));
}
