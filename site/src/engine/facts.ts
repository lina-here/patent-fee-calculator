import type { Facts, Scenario } from "./types";

// Scenario-scope facts for one office. Applicant facts ("applicant.<field>") are read per applicant by reductions.
export function factsFor(s: Scenario, office: string): Facts {
  return {
    route: s.route,
    ro: s.ro,
    isa: s.isa,
    ipea: s.ipea,
    sis: s.sis,
    chapter2: s.chapter2,
    iper_favourable: s.iper_favourable,
    filing_format: s.filing_format,
    language: s.language,
    entry_office: office,
    entry_extended: s.entry_extended[office] ?? false,
    ep_states: s.ep_states,
    ext_states: s.ext_states,
    up_requested: s.up_requested,
    years_budgeted: s.years_budgeted,
    priority_claims: s.counts.priority_claims ?? 0,
  };
}
