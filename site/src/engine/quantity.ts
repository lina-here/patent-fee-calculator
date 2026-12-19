import type { Counts, Quantity, Scenario } from "./types";

type DerivedMeasure = "claims_dependent" | "states_designated" | "states_extension" | "member_states";
// Counts (priority_claims filled) plus dependent claims and the state-list sizes; countsFor fills them.
export type MeasureCounts = Required<Counts> & Record<DerivedMeasure, number>;

// n = count of measure, a measure list summed; billable = max(0, min(n, upto ?? n) - over); with block:
// ceil(billable / block), or floor with whole_blocks (a part block not charged). No quantity -> 1.
export function quantityFor(q: Quantity | undefined, counts: Counts & Partial<Record<DerivedMeasure, number>>): number {
  if (q === undefined) return 1;
  let n = 0;
  for (const measure of Array.isArray(q.measure) ? q.measure : [q.measure]) {
    const count = counts[measure];
    if (count === undefined) throw new Error(`quantity: no count for ${measure}`);
    n += count;
  }
  const billable = Math.max(0, Math.min(n, q.upto ?? n) - q.over);
  if (q.block === undefined) return billable;
  return q.whole_blocks ? Math.floor(billable / q.block) : Math.ceil(billable / q.block);
}

// Per field: grant stage -> grant_counts, then office counts override, then global; other stages skip grant_counts.
// priority_claims absent everywhere -> 0. member_states: those chosen at this office, at least one (a patent needs one).
export function countsFor(s: Scenario, office: string, stage: string): MeasureCounts {
  const override = s.overrides[office];
  const layers = [override?.counts, stage === "grant" ? override?.grant_counts : undefined];
  const merged: Required<Counts> = { ...s.counts, priority_claims: s.counts.priority_claims ?? 0 };
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer ?? {}) as [keyof Counts, number | undefined][]) {
      if (value !== undefined) merged[key] = value;
    }
  }
  const claims_dependent = Math.max(0, merged.claims_total - merged.claims_independent);
  return { ...merged, claims_dependent, states_designated: s.ep_states.length, states_extension: s.ext_states.length, member_states: Math.max(1, s.member_states?.[office]?.length ?? 0) };
}
