// Shapes of the files in data/ (data/schema.md) and of the calculator's input. Field names = JSON keys.
// Exported names are shared vocabulary for every later module: change only together with data/schema.md.

type IsoDate = string; // YYYY-MM-DD
type DateBase = "priority" | "filing" | "intl_filing" | "entry" | "grant" | "examination_request";
type Measure =
  | "claims_total"
  | "claims_independent"
  | "claims_dependent" // claims_total - claims_independent
  | "claims_multiple_dependent"
  | "pages_total"
  | "pages_description"
  | "sheets"
  | "drawings_sheets"
  | "priority_claims"
  | "states_designated"
  | "member_states" // states chosen at a regional office charging per state, at least one
  | "states_extension";
type FactValue = string | number | boolean | string[];

interface Source {
  url: string;
  part: string;
  page_updated: IsoDate;
  amount?: number; // amount stated; differs from its version or another source -> record held
  currency?: string; // currency of amount; omitted = the version's; other currencies are not compared
  valid_from?: IsoDate; // version the amount is for; omitted = the only version
}

export interface Version {
  amount: number;
  currency: string; // ISO 4217
  valid_from: IsoDate;
  valid_to?: IsoDate; // inclusive; absent = still valid
}

// n = count of measure (a list: counts summed); billable = max(0, min(n, upto ?? n) - over); with block:
// ceil(billable / block); whole_blocks: floor (only full blocks charged)
export interface Quantity {
  measure: Measure | Measure[];
  over: number;
  upto?: number;
  block?: number;
  whole_blocks?: boolean;
}

// day: "same" (default) | "month_end" = last day of the computed date's month | "year_start" = 1 January of its year
// | "day_before" = the day before | "month_end_before" = last day of the month holding the day before
export type Due =
  | { base: DateBase; months: number; day?: "same" | "month_end" | "year_start" | "day_before" | "month_end_before" }
  | { renewal_year: number; base: DateBase; catch_up: "entry" | "grant" | "none"; day?: "same" | "month_end" | "year_start" | "day_before" | "month_end_before" };

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { fact: string; eq: FactValue }
  | { fact: string; in: FactValue[] }
  | { fact: string; gt: number }
  | { fact: string; gte: number }
  | { fact: string; lt: number }
  | { fact: string; lte: number }
  | { fact: string; contains: string };

export interface FeeRecord {
  id: string;
  stage:
    | "international"
    | "filing"
    | "entry"
    | "search"
    | "examination"
    | "grant"
    | "renewal"
    | "validation"
    | "extension"
    | "other";
  name: string;
  versions: Version[];
  quantity?: Quantity;
  when?: Condition;
  due: Due;
  // grant_year_and_after: renewal_year dues only; the year containing grant falls due at grant, later years as after_grant
  // grant_calendar_year_and_after: as grant_year_and_after, years counted by calendar year (MX)
  payable?: "before_grant" | "after_grant" | "grant_year_and_after" | "grant_calendar_year_and_after" | "always";
  payer_office?: string; // offices.json code collecting the fee, when not this file's office; "RO" = the chosen receiving Office
  credit?: boolean; // true = amount credited back (refund or offset): subtracts from totals
  // credit withheld (0 + refusal) unless eligibility holds per join (as a reduction's); missing facts never earn it
  credit_eligibility?: { eligibility: Condition; join: "all" | "any" | "first"; facts_needed: string[]; explain: string };
  credit_if?: string; // reduction id (same file): credit only when that reduction's eligibility holds, else 0 + refusal
  // credit withheld (0 + refusal) unless that file's reduction is decided not eligible: eligible or undecided withholds
  credit_unless?: { office: string; reduction: string };
  // fee ids (same file): credit's size capped at the sum of their line amounts (after reductions); none has a line -> 0
  credit_cap?: string[];
  priced_on?: "intl_filing"; // version picked by the international filing date, not the due date (PCT; else due)
  sources: Source[];
  checked_on: IsoDate;
  held?: { reason: string }; // held records stay out of totals
}

// A reduction as applied to a line.
export type AppliedReduction = Pick<Reduction, "id" | "explain" | "name">;

export interface Reduction {
  id: string;
  applies_to: string[]; // fee ids in the same file
  // exactly one of pct, amount_versions, payable_fraction
  pct?: number; // percent taken off
  amount_versions?: Version[]; // reduced amount payable
  payable_fraction?: [number, number]; // pay base * numerator / denominator, then round
  eligibility: Condition;
  join: "all" | "any" | "first"; // every applicant qualifies | one does | the first listed decides
  order: number;
  stacks: boolean;
  facts_needed: string[];
  explain: string;
  name?: string; // short visitor name ("Reductions applied"); absent -> derived from explain (ui/results.ts)
  sources: Source[];
  checked_on: IsoDate;
}

// Months: entry from priority; grant from entry (PCT) or filing (direct), or from the examination request when
// grant_base says so; examination request from its base.
export interface Timing {
  entry_months?: number; // absent: office outside the PCT (direct_only)
  entry_months_extended?: number;
  grant_after_months: number;
  grant_base?: "examination_request"; // absent = entry (PCT) or filing (direct)
  examination_request_months?: number;
  examination_request_base?: "priority" | "filing" | "entry"; // absent = filing
  sources: Source[];
  checked_on: IsoDate;
}

export interface OfficeFile {
  office: string;
  timing?: Timing;
  rounding: Record<string, { step: number; mode: "half_up" | "down" | "up"; sources: Source[]; checked_on: IsoDate }>;
  fees: FeeRecord[];
  reductions: Reduction[];
  assumptions: string[];
}

export interface Office {
  code: string; // WIPO code (US, EP), IB, UP, or <ROLE>-<CODE> (ISA-EP)
  name: string;
  // extension_state: non-EPC state whose extension fee is an EP-file record; covered when EP is (no gate of its own)
  kind: "national" | "regional" | "international_authority" | "unitary" | "validation_state" | "extension_state";
  roles: ("RO" | "ISA" | "IPEA" | "SISA" | "DO")[];
  guide_url: string;
  schedule_url: string;
  gate: { approved_on: IsoDate | null; approved_by: string | null; sheet: string | null };
  competence?: Competence; // ISA, IPEA, SISA entries: which filings may use it; absent = not restricted
  translation?: Translation; // validation_state entries only (required there)
  fee_note?: string; // regional offices: what their total leaves out, shown once chosen
  member_states?: string[]; // regional offices with a fee per state: country codes the applicant chooses from
  direct_only?: boolean; // national or regional office outside the PCT: no national phase, direct filing only
  pct_note?: string; // direct_only office joining the PCT: shown instead of "not in the PCT"
  up_participant?: boolean; // validation_state entries only: state takes part in the Unitary Patent
}

// Translation a validation state requires of the granted European patent; its cost is not in the totals.
export interface Translation {
  requirement: "none" | "claims" | "full" | "other";
  text: string; // plain English, shown to visitors
  sources: Source[];
}

// ro: RO codes (suffix of RO-<CODE>) that may use the authority; isa: it acts only when one of these ISAs searched;
// isa_excluded: not when one of these searched.
export interface Competence {
  ro: string[];
  isa?: string[];
  isa_excluded?: string[];
  isa_by_ro?: Record<string, string[]>; // for these receiving Offices, this list replaces isa
  sources?: Source[]; // guide pages the lists come from (PCT Applicant's Guide Annex C/E); recheck watches them
}

export interface Settings {
  applicant_discounts?: boolean;
  stale_days: number;
  within_bucket_months: number;
  default_years: number;
  rates_source: string;
  priority_months: number; // Paris Convention priority period
  priority_restoration_months: number; // PCT restoration window after the priority period
  patent_term_years: number; // TRIPS Art. 33 minimum term: upper bound of years_budgeted
  compare_max: number; // product rule: most scenarios compared side by side
  settings_sources: Record<string, { url: string; part: string }[]>; // by setting key
}

export interface Applicant {
  name?: string; // shown in explanations; absent -> "applicant <position>"
  kind: "natural_person" | "company" | "university" | "public_research" | "nonprofit";
  nationality: string;
  residence: string;
  size?: "micro" | "smallUnder25" | "small25" | "medium" | "large" | "small" | "sme" | "mid" | "upTo500" | "nonMicro" | "nonMicroTo500" | "nonSme" | "allSme"; // company size choice (engine/size.ts; the last eight from older links): its facts replace the numbers below
  employees?: number;
  turnover_eur?: number;
  balance_sheet_eur?: number;
  gross_income_usd?: number;
  prior_filings_ep_5y?: number;
  prior_us_applications?: number;
  licensed_to_large?: boolean;
  owned_by_larger?: boolean;
  stake_in_same_field_company?: boolean;
  is_inventor?: boolean;
  is_student?: boolean;
}

export interface Counts {
  claims_total: number;
  claims_independent: number;
  claims_multiple_dependent: number;
  pages_total: number;
  pages_description: number;
  sheets: number;
  drawings_sheets: number;
  priority_claims?: number; // absent (scenario saved before this count existed) = 0
}

// data/attorney/<CODE>.json: published attorney and agent prices, official fees excluded (estimates, never a fee record).
export type AttorneyService = "drafting" | "entry" | "prosecution" | "grant" | "renewal";
export interface AttorneyFigure {
  service: AttorneyService;
  unit: "case" | "office_action" | "annuity" | "hour" | "claim"; // what one price buys
  low: number;
  high: number | null; // null: a "from" price
  currency: string;
  excludes_official_fees: true;
  basis: string;
  country_of_firm?: string; // firm based elsewhere than the office's country
  source: { publisher: string; kind: "office" | "university" | "law_firm"; url: string; published: string | null; checked_on: IsoDate; quote: string };
}
export interface AttorneyFile {
  office: string;
  figures: AttorneyFigure[];
}
// Present = the visitor added attorney and agent fees (advanced). quotes: own figure per office, replaces the range.
export interface AttorneyChoice {
  drafted_in?: string; // absent: the first filing office on the direct route, nothing on the PCT route
  quotes: Record<string, { amount: number; currency: string }>;
}

export interface Scenario {
  attorney?: AttorneyChoice;
  version?: "advanced"; // absent = simple (standard fees, advanced values ignored): ui/version.ts
  protection?: "patent" | "utility_model";
  id: string;
  label: string;
  route: "pct" | "direct";
  ro?: string;
  isa?: string;
  ipea?: string;
  sis?: string;
  chapter2: boolean;
  iper_favourable?: boolean; // Chapter II report positive on all claims; absent = unknown -> conditions on it false
  filing_format: "xml" | "pdf" | "paper";
  language: string;
  priority_date: IsoDate;
  intl_filing_date?: IsoDate; // PCT only; absent = priority + priority_months; = priority_date -> no priority claim
  applicants: Applicant[];
  counts: Counts;
  offices: string[];
  ep_states: string[];
  ext_states: string[];
  member_states?: Record<string, string[]>; // by regional office: member states chosen; none = one state budgeted
  up_requested: boolean;
  entry_extended: Record<string, boolean>;
  years_budgeted: number;
  include_renewals?: boolean; // absent = true; false -> no renewal-stage lines (totals, flags, credit targets)
  display_currency: string;
  display_currency_auto?: boolean; // true: the app picks it (one fee currency -> that, else EUR); a visitor's pick clears it
  overrides: Record<
    string,
    {
      counts?: Partial<Counts>;
      grant_counts?: Partial<Counts>;
      grant_after_months?: number;
      examination_request_months?: number;
    }
  >;
}

// Values conditions read, by fact name (data/facts.json); applicant facts per applicant as "applicant.<field>".
export interface Facts {
  [fact: string]: FactValue | undefined;
  route?: "pct" | "direct";
  ro?: string;
  isa?: string;
  ipea?: string;
  sis?: string;
  chapter2?: boolean;
  iper_favourable?: boolean;
  filing_format?: "xml" | "pdf" | "paper";
  language?: string;
  entry_office?: string;
  entry_extended?: boolean;
  ep_states?: string[];
  ext_states?: string[];
  up_requested?: boolean;
  years_budgeted?: number;
}

interface Example {
  id: string;
  title: string;
  scenario: Scenario;
  today: IsoDate;
  expected: {
    lines: { fee_id: string; amount: number; currency: string }[];
    total_by_currency: Record<string, number>;
  };
  worked: string;
  author: "independent";
  checked_on: IsoDate;
}

// data/searching-authorities.json: what an International Searching Authority offers, in plain words (PCT Applicant's Guide,
// Annex D). limits: by receiving Office, "*" = every one.
export interface SearchingAuthority {
  languages: string;
  earlier_search?: string;
  lower_fees?: string;
  limits?: Record<string, string>;
  later?: string;
  other?: string;
  sources: Source[];
  checked_on: IsoDate;
}

// data/reduction-guide.json: who gets lower fees at an office, in plain words. counts: reduction ids of the office's fee
// file (the calculator applies them); without it the rule is information only and has its own source.
export interface ReductionRule {
  saving: string;
  who: string;
  counts?: string[];
  source?: { url: string; part: string; checked_on: IsoDate };
}

export interface Dataset {
  settings: Settings;
  offices: Office[];
  files: Record<string, OfficeFile>; // by office code
  rates: {
    source: string; date: IsoDate; per_eur: Record<string, number>;
    other?: { source: string; name: string; date: IsoDate; per_eur: Record<string, number> }; // currencies the first source lacks
  } | null;
  examples: Record<string, Example[]>; // by office code
  attorney?: Record<string, AttorneyFile>; // by office code
  searching_authorities?: Record<string, SearchingAuthority>; // by ISA code
  reduction_guide?: Record<string, ReductionRule[]>; // by office code; empty list = the office has none
}
