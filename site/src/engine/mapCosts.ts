import { attorneyEstimate, type OfficeEstimate } from "./attorney";
import { calculate } from "./calculate";
import { convert } from "./currency";
import type { Dataset, FeeRecord, Scenario } from "./types";

// One standard patent per office for the world map: the calculator's own engine, one office at a time.
export type CostPart = "filing" | "examination" | "grant" | "renewal";
export const COST_PARTS: CostPart[] = ["filing", "examination", "grant", "renewal"];
// Stages a direct filing can have; a stage outside these would be lost from the bars, so it counts as filing.
export const PART_OF: Partial<Record<FeeRecord["stage"], CostPart>> = { search: "examination", examination: "examination", grant: "grant", validation: "grant", renewal: "renewal" };

export interface CountryCost {
  office: string;
  parts: Record<CostPart, number>; // official fees, display currency
  official: number; // everything this country alone costs
  agent: number | null; // middle of the published range; null: none published, or no upper end
  agentDetail: OfficeEstimate | null;
  reduced: boolean; // a reduction applied: the Basic version keeps those open to every applicant (online filing, first filing)
}

// standard(office): that office's scenario (direct filing there). null: the office's currency has no rate.
export function countryCost(office: string, standard: Scenario, data: Dataset, today: string): CountryCost | null {
  const scenario: Scenario = { ...standard, attorney: { quotes: {} } };
  const { lines } = calculate(scenario, data, today);
  const parts: Record<CostPart, number> = { filing: 0, examination: 0, grant: 0, renewal: 0 };
  for (const line of lines) {
    const amount = convert(line.amount, line.currency, scenario.display_currency, data.rates);
    if (amount === null) return null;
    parts[PART_OF[line.stage] ?? "filing"] += amount;
  }
  // ro left out: every country is priced as a filing of a text already written, none as the one it was written for
  const estimate = attorneyEstimate({ ...scenario, ro: undefined }, data, lines);
  const agentDetail = estimate?.offices[0] ?? null;
  const range = agentDetail?.total ?? null;
  return {
    office, parts, agentDetail,
    reduced: lines.some((line) => line.reductions.length > 0),
    official: sumParts(parts),
    // a step with no published price makes the sum a lower bound: shown as "from", left out of the colour
    agent: range && range.high !== null && agentDetail?.missing.length === 0 ? (range.low + range.high) / 2 : null, // unit: middle of two
  };
}

export const sumParts = (parts: Record<CostPart, number>): number => COST_PARTS.reduce((sum, part) => sum + parts[part], 0);

// 0 .. bands.length: how many thresholds the amount reaches.
export const bandOf = (amount: number, bands: number[]): number => bands.filter((band) => amount >= band).length;
