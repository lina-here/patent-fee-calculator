import sizes from "../../../data/company-size.json" with { type: "json" };
import type { Applicant, Facts } from "./types";

// Company size bands: the UI asks one question, the engine keeps numeric facts. Edges = every threshold the data
// reads on these facts (EP micro, UP SME, US small entity); tests/unit/size.spec.ts fails when data thresholds
// no longer match, so a band never falls across a threshold.
export type CompanySize = "micro" | "sme" | "mid" | "large";

export const SIZE_FACTS = ["applicant.employees", "applicant.turnover_eur", "applicant.balance_sheet_eur"] as const;
export type SizeFact = (typeof SIZE_FACTS)[number];

export interface Edge {
  op: "lt" | "lte";
  value: number;
}
// Thresholds per fact: operator and value exactly as in the data.
export const SIZE_EDGES = sizes.edges as Record<SizeFact, Edge[]>;
export const SIZE_BANDS = sizes.bands as { size: CompanySize; label: string; facts: Record<SizeFact, number> }[];
export const SIZE_LABELS: Record<SizeAnswer, string> = sizes.labels;

// An office may only distinguish two groups. Keep the range the user actually answered.
export type SizeAnswer = NonNullable<Applicant["size"]>;
export const SIZE_GROUPS: Record<SizeAnswer, CompanySize[]> = {
  micro: ["micro"], sme: ["sme"], mid: ["mid"], large: ["large"],
  upTo500: ["micro", "sme", "mid"], nonMicro: ["sme", "mid", "large"],
  nonMicroTo500: ["sme", "mid"], nonSme: ["mid", "large"], allSme: ["micro", "sme"],
};
export const isCompanySize = (value: unknown): value is SizeAnswer =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(SIZE_GROUPS, value);

// The one place a band becomes facts: applicant facts of the engine (reductions.ts).
export function sizeFacts(size: CompanySize): Facts {
  return { ...SIZE_BANDS.find((band) => band.size === size)!.facts };
}

const passes = (edge: Edge, value: number): boolean => (edge.op === "lt" ? value < edge.value : value <= edge.value);
const position = (fact: SizeFact, value: number): boolean[] => SIZE_EDGES[fact].map((edge) => passes(edge, value));

// Band of numeric answers saved before the size question: the one band deciding every edge as the answers do;
// none, or several, or not enough answers (below 250 employees turnover and balance sheet are needed) -> undefined.
export function sizeOfNumbers(applicant: Pick<Applicant, "employees" | "turnover_eur" | "balance_sheet_eur">): CompanySize | undefined {
  const employees = applicant.employees;
  if (typeof employees !== "number") return undefined;
  // from 250 employees up, turnover and balance sheet decide nothing (every data condition on them needs fewer)
  const needsMoney = employees < SIZE_EDGES["applicant.employees"][1].value;
  const answers: [SizeFact, number | undefined][] = [
    ["applicant.employees", employees],
    ["applicant.turnover_eur", needsMoney ? applicant.turnover_eur : undefined],
    ["applicant.balance_sheet_eur", needsMoney ? applicant.balance_sheet_eur : undefined],
  ];
  if (needsMoney && answers.some(([, value]) => typeof value !== "number")) return undefined;
  const known = answers.filter((entry): entry is [SizeFact, number] => typeof entry[1] === "number");
  const matching = SIZE_BANDS.filter((band) =>
    known.every(([fact, value]) => position(fact, value).join() === position(fact, band.facts[fact]).join()),
  );
  return matching.length === 1 ? matching[0].size : undefined;
}
