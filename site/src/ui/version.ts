import { withoutApplicantNotes } from "../engine/protection";
import type { Dataset, Scenario } from "../engine/types";
import { defaultScenario, type FactDefinitions, todayIso } from "./state";

// Two versions of a scenario: simple (version absent) = standard fees for the offices chosen; advanced = the visitor's
// situation (applicants, counts, filing details, per-office assumptions). Advanced values stay stored in a simple
// scenario (links, duplicates, compare keep them) but never reach its calculation.

export type Version = "simple" | "advanced";
export const ADVANCED = "advanced" satisfies Version;

export const versionOf = (s: Pick<Scenario, "version">): Version => (s.version === ADVANCED ? ADVANCED : "simple");

export const VERSION_TEXT: Record<Version, string> = { simple: "Basic", advanced: "Advanced" };
export const VERSION_HINT: Record<Version, string> = {
  simple: "Standard official fees for the offices you choose, the same for every applicant.",
  advanced: "Tailored to your situation, including fee reductions and extra fees.",
};

// Set by the advanced form only; in simple each takes defaultScenario's value (absent there = removed). The priority
// date too: simple calculates from today, whatever was entered in advanced. entry_extended: per-office assumption.
const ADVANCED_FIELDS = [
  "applicants",
  "counts",
  "language",
  "filing_format",
  "chapter2",
  "ipea",
  "iper_favourable",
  "sis",
  "intl_filing_date",
  "priority_date",
  "entry_extended",
  "overrides",
  "attorney",
] as const satisfies readonly (keyof Scenario)[];

// The scenario as calculated: advanced unchanged; simple a copy with the advanced fields at their defaults.
export function effectiveScenario(s: Scenario, data: Dataset, today = todayIso(), facts: FactDefinitions = {}): Scenario {
  if (versionOf(s) === ADVANCED) return s;
  const defaults = defaultScenario(data, facts, today);
  const copy = structuredClone(s) as unknown as Record<string, unknown>;
  for (const key of ADVANCED_FIELDS) {
    const value = defaults[key];
    if (value === undefined) delete copy[key];
    else copy[key] = structuredClone(value);
  }
  return copy as unknown as Scenario;
}

// Simple version's data: the full data without what depends on who the applicant is: applicant reductions, every
// credit that reads one (credit_if: same file; credit_unless: another file) or reads applicant facts itself, and the
// notes about them. Reductions everyone gets (electronic filing, an authority's search report) stay.
export const readsApplicant = (value: unknown): boolean => JSON.stringify(value ?? null).includes('"applicant.');
export function simpleFees(data: Dataset): Dataset {
  const dropped = new Map<string, Set<string>>();
  for (const [code, file] of Object.entries(data.files)) {
    dropped.set(code, new Set(file.reductions.filter((reduction) => readsApplicant(reduction.eligibility)).map((reduction) => reduction.id)));
  }
  const names = (office: string, id: string): boolean => dropped.get(office)?.has(id) ?? false;
  const files: Dataset["files"] = {};
  for (const [code, file] of Object.entries(data.files)) {
    const fees = file.fees.filter((fee) =>
      !readsApplicant(fee.credit_eligibility?.eligibility) &&
      !(fee.credit_if !== undefined && names(code, fee.credit_if)) &&
      !(fee.credit_unless !== undefined && names(fee.credit_unless.office, fee.credit_unless.reduction)));
    const reductions = file.reductions.filter((reduction) => !names(code, reduction.id));
    files[code] = { ...file, fees, reductions, assumptions: withoutApplicantNotes(code, file.assumptions) };
  }
  return { ...data, files };
}

// Fee data a scenario calculates with: advanced -> the full data (applicant reductions when switched on); simple ->
// simpleFees(full) when applicant discounts are on, else standardFees(full); built once by the caller.
export const versionData = (s: Scenario, full: Dataset, standard: Dataset): Dataset => (versionOf(s) === ADVANCED ? full : standard);
