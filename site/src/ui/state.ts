import { isCompanySize } from "../engine/size";
import type { Counts, Dataset, Scenario, Settings } from "../engine/types";
import { normalise } from "./choices";

// Scenario <-> location.hash ("#s=" + base64url of its JSON); a comparison of 2+ scenarios -> "#c=" + base64url of
// {active, scenarios}. Nothing is stored elsewhere (no storage, no cookies).

export interface FactDefinition {
  scope: "scenario" | "applicant";
  type: "enum" | "boolean" | "string" | "number" | "string[]";
  label: string;
  values?: string[];
  hint?: string; // shown while the field has focus
}
export type FactDefinitions = Record<string, FactDefinition>;

export const HASH_PREFIX = "#s=";
export const COMPARE_PREFIX = "#c=";
export const COUNT_FIELDS: (keyof Counts)[] = [
  "claims_total",
  "claims_independent",
  "claims_multiple_dependent",
  "pages_total",
  "pages_description",
  "sheets",
  "drawings_sheets",
  "priority_claims",
];
// Counts a saved scenario may lack (saved before the count existed); the engine reads absent as 0.
const OPTIONAL_COUNTS: (keyof Counts)[] = ["priority_claims"];
const REQUIRED = [
  "id",
  "label",
  "route",
  "chapter2",
  "filing_format",
  "language",
  "priority_date",
  "applicants",
  "counts",
  "offices",
  "ep_states",
  "ext_states",
  "up_requested",
  "entry_extended",
  "years_budgeted",
  "display_currency",
  "overrides",
];
const OPTIONAL_CODES = ["ro", "isa", "ipea", "sis"];
const OPTIONAL_FLAGS = ["iper_favourable", "include_renewals", "display_currency_auto"];
const OVERRIDE_MONTHS = ["grant_after_months", "examination_request_months"];
const OVERRIDE_COUNTS = ["counts", "grant_counts"];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/; // format
export const DEFAULT_LANGUAGE = "en";
export const RATE_BASE_CURRENCY = "EUR"; // rates.json quotes per euro; default display currency
const DEFAULT_KIND = "company";

// Bounds a scenario must keep, from settings.json.
export type ScenarioLimits = Pick<Settings, "patent_term_years">;
// Bounds a comparison must keep: each scenario's, and at most compare_max scenarios.
export type ComparisonLimits = Pick<Settings, "patent_term_years" | "compare_max">;

// Scenarios compared side by side; the form edits scenarios[active].
export interface Comparison {
  active: number;
  scenarios: Scenario[];
}

// A real calendar date YYYY-MM-DD, four-digit year: rejects 2026-02-30 and 5-digit years (years below 100 too).
export function isRealDate(text: string): boolean {
  const parts = ISO_DATE.exec(text);
  if (!parts) return false;
  const [year, month, day] = parts.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Whole years 1..patent_term_years.
export const isYearsInRange = (value: unknown, limits: ScenarioLimits): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= limits.patent_term_years;

// Local calendar date as YYYY-MM-DD.
export function todayIso(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0"); // format
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

export function defaultScenario(data: Dataset, facts: FactDefinitions, today: string): Scenario {
  const counts = Object.fromEntries(COUNT_FIELDS.map((field) => [field, 0])) as unknown as Counts;
  counts.claims_total = 1;
  counts.claims_independent = 1;
  // priority_claims stays 0: no priority claim unless the visitor enters one (Lina 2026-12-16)
  return normalise(
    {
      id: "scenario",
      label: "",
      route: "pct",
      chapter2: false,
      filing_format: (facts.filing_format?.values?.[0] ?? "xml") as Scenario["filing_format"],
      language: DEFAULT_LANGUAGE,
      priority_date: today,
      applicants: [{ kind: DEFAULT_KIND, nationality: "", residence: "" }],
      counts,
      offices: [],
      ep_states: [],
      ext_states: [],
      up_requested: false,
      entry_extended: {},
      years_budgeted: data.settings.default_years,
      include_renewals: true,
      display_currency: RATE_BASE_CURRENCY,
      display_currency_auto: true,
      overrides: {},
    },
    data,
  );
}

function toBase64Url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): string {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))); // format
}

export const encodeHash = (s: Scenario): string => HASH_PREFIX + toBase64Url(JSON.stringify(s));

// "empty": no scenario in the hash (blank, or another kind of hash such as an in-page anchor); "invalid": a scenario
// hash that cannot be read (corrupt, an older shape, or values out of range).
export function decodeHash(hash: string, facts: FactDefinitions, limits: ScenarioLimits): Scenario | "empty" | "invalid" {
  if (!hash.startsWith(HASH_PREFIX)) return "empty";
  try {
    const value: unknown = JSON.parse(fromBase64Url(hash.slice(HASH_PREFIX.length)));
    return isScenario(value, facts, limits) ? value : "invalid";
  } catch {
    return "invalid";
  }
}

// One scenario -> "#s=" (the single-scenario hash, unchanged); more -> "#c=".
export const encodeComparison = (c: Comparison): string =>
  c.scenarios.length === 1 ? encodeHash(c.scenarios[0]) : COMPARE_PREFIX + toBase64Url(JSON.stringify(c));

// Either hash kind as a comparison: "#s=" -> one scenario; "#c=" -> 1..compare_max valid scenarios, active among them.
export function decodeComparison(hash: string, facts: FactDefinitions, limits: ComparisonLimits): Comparison | "empty" | "invalid" {
  if (!hash.startsWith(COMPARE_PREFIX)) {
    const single = decodeHash(hash, facts, limits);
    return typeof single === "string" ? single : { active: 0, scenarios: [single] };
  }
  try {
    const value: unknown = JSON.parse(fromBase64Url(hash.slice(COMPARE_PREFIX.length)));
    return isComparison(value, facts, limits) ? value : "invalid";
  } catch {
    return "invalid";
  }
}

function isComparison(value: unknown, facts: FactDefinitions, limits: ComparisonLimits): value is Comparison {
  if (!isObject(value) || !onlyKeys(value, ["active", "scenarios"]) || !Array.isArray(value.scenarios)) return false;
  const count = value.scenarios.length;
  return (
    count >= 1 &&
    count <= limits.compare_max &&
    value.scenarios.every((scenario) => isScenario(scenario, facts, limits)) &&
    typeof value.active === "number" &&
    Number.isInteger(value.active) &&
    value.active >= 0 &&
    value.active < count
  );
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isCount = (value: unknown): boolean => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isTextList = (value: unknown): boolean => Array.isArray(value) && value.every(isText);
const onlyKeys = (value: Json, allowed: string[]): boolean => Object.keys(value).every((key) => allowed.includes(key));
const inValues = (value: unknown, fact: FactDefinition | undefined): boolean =>
  isText(value) && (fact?.values?.includes(value) ?? false);

function isPartialCounts(value: unknown): boolean {
  return isObject(value) && onlyKeys(value, COUNT_FIELDS) && Object.values(value).every(isCount);
}

// Applicant fields: name (text) and every applicant fact of facts.json, typed as declared there.
function isApplicant(value: unknown, facts: FactDefinitions): boolean {
  if (!isObject(value) || !isText(value.nationality) || !isText(value.residence)) return false;
  if (!inValues(value.kind, facts["applicant.kind"])) return false;
  return Object.entries(value).every(([key, field]) => {
    if (key === "name") return isText(field);
    if (key === "size") return isCompanySize(field); // company size band: not a facts.json fact, derived into three
    const fact = facts[`applicant.${key}`];
    if (!fact) return false;
    if (fact.type === "number") return typeof field === "number" && Number.isFinite(field) && field >= 0;
    if (fact.type === "boolean") return typeof field === "boolean";
    if (fact.type === "enum") return inValues(field, fact);
    return isText(field);
  });
}

function isOverride(value: unknown): boolean {
  if (!isObject(value) || !onlyKeys(value, [...OVERRIDE_COUNTS, ...OVERRIDE_MONTHS])) return false;
  return (
    OVERRIDE_COUNTS.every((key) => value[key] === undefined || isPartialCounts(value[key])) &&
    OVERRIDE_MONTHS.every((key) => value[key] === undefined || isCount(value[key]))
  );
}

function isAttorneyChoice(value: unknown): boolean {
  if (!isObject(value) || !onlyKeys(value, ["drafted_in", "quotes"]) || !isObject(value.quotes)) return false;
  if (value.drafted_in !== undefined && !isText(value.drafted_in)) return false;
  return Object.values(value.quotes).every((quote) =>
    isObject(quote) && onlyKeys(quote, ["amount", "currency"]) && isText(quote.currency) &&
    typeof quote.amount === "number" && Number.isFinite(quote.amount) && quote.amount >= 0);
}

// Full shape check: every required key, no unknown key, types as in Scenario (engine/types.ts), real dates (an
// international filing date on or after the priority date), years within limits.
export function isScenario(value: unknown, facts: FactDefinitions, limits: ScenarioLimits): value is Scenario {
  if (!isObject(value)) return false;
  if (!REQUIRED.every((key) => key in value)) return false;
  if (!onlyKeys(value, [...REQUIRED, ...OPTIONAL_CODES, ...OPTIONAL_FLAGS, "intl_filing_date", "protection", "version", "attorney", "member_states"])) return false;
  const v = value;
  return (
    (v.version === undefined || v.version === "advanced") &&
    (v.protection === undefined || v.protection === "patent" || v.protection === "utility_model") &&
    isText(v.id) &&
    isText(v.label) &&
    inValues(v.route, facts.route) &&
    OPTIONAL_CODES.every((key) => v[key] === undefined || isText(v[key])) &&
    typeof v.chapter2 === "boolean" &&
    OPTIONAL_FLAGS.every((key) => v[key] === undefined || typeof v[key] === "boolean") &&
    inValues(v.filing_format, facts.filing_format) &&
    isText(v.language) &&
    isText(v.priority_date) &&
    isRealDate(v.priority_date) &&
    (v.intl_filing_date === undefined ||
      // ISO dates compare as text; earlier than priority: the engine refuses it (RangeError)
      (isText(v.intl_filing_date) && isRealDate(v.intl_filing_date) && v.intl_filing_date >= v.priority_date)) &&
    Array.isArray(v.applicants) &&
    v.applicants.length > 0 &&
    v.applicants.every((applicant) => isApplicant(applicant, facts)) &&
    isObject(v.counts) &&
    onlyKeys(v.counts, COUNT_FIELDS) &&
    COUNT_FIELDS.every((key) => {
      const count = (v.counts as Json)[key];
      return isCount(count) || (count === undefined && OPTIONAL_COUNTS.includes(key));
    }) &&
    isTextList(v.offices) &&
    isTextList(v.ep_states) &&
    isTextList(v.ext_states) &&
    (v.member_states === undefined || (isObject(v.member_states) && Object.values(v.member_states).every(isTextList))) &&
    typeof v.up_requested === "boolean" &&
    isObject(v.entry_extended) &&
    Object.values(v.entry_extended).every((flag) => typeof flag === "boolean") &&
    isYearsInRange(v.years_budgeted, limits) &&
    isText(v.display_currency) &&
    isObject(v.overrides) &&
    Object.values(v.overrides).every(isOverride) &&
    (v.attorney === undefined || isAttorneyChoice(v.attorney))
  );
}
