import type { Condition, Facts } from "./types";

type FactValue = Exclude<Facts[string], undefined>;

// Missing fact -> every comparison false (so `not` of it is true); callers needing the fact check facts_needed first.
export function evaluate(c: Condition | undefined, facts: Facts): boolean {
  if (c === undefined) return true;
  if ("all" in c) return c.all.every((part) => evaluate(part, facts));
  if ("any" in c) return c.any.some((part) => evaluate(part, facts));
  if ("not" in c) return !evaluate(c.not, facts);
  const value = facts[c.fact];
  if (value === undefined) return false;
  if ("eq" in c) return same(value, c.eq);
  if ("in" in c) return c.in.some((option) => same(value, option));
  if ("contains" in c) return Array.isArray(value) && value.includes(c.contains);
  if (typeof value !== "number") return false;
  if ("gt" in c) return value > c.gt;
  if ("gte" in c) return value >= c.gte;
  if ("lt" in c) return value < c.lt;
  return value <= c.lte;
}

function same(a: FactValue, b: FactValue): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => item === b[i]);
  }
  return a === b;
}
