import sizes from "../../../data/company-size.json" with { type: "json" };
import type { Applicant, Facts } from "./types";

// Company size: five plain choices, no numbers asked (Lina 2026-12-23; small split at 25 employees, Lina 2026-12-28).
// Each band stands for representative values of the numeric facts the data reads; an office threshold inside a band
// is decided by the band's values, and the office's own criteria are shown beside the choice (ui/form.ts).
// tests/unit/size.spec.ts pins each office's outcome.
export type CompanySize = "micro" | "smallUnder25" | "small25" | "medium" | "large";

// gross_income_usd: US micro entity income limit, read from the band, never asked.
export const SIZE_FACTS = ["applicant.employees", "applicant.turnover_eur", "applicant.balance_sheet_eur", "applicant.gross_income_usd"] as const;
export type SizeFact = (typeof SIZE_FACTS)[number];
// Never asked of any applicant (no income or revenue questions): a company's size choice supplies it.
export const NEVER_ASKED: readonly string[] = ["applicant.gross_income_usd"];

export interface Edge {
  op: "lt" | "lte";
  value: number;
}
// Band boundaries per fact: operator and value.
export const SIZE_EDGES = sizes.edges as Record<SizeFact, Edge[]>;
export const SIZE_BANDS = sizes.bands as { size: CompanySize; label: string; facts: Record<SizeFact, number> }[];
export const SIZE_LABELS: Record<SizeAnswer, string> = sizes.labels;
export const SIZE_CHOICES: CompanySize[] = ["micro", "smallUnder25", "small25", "medium", "large"];

// Answers: the five choices, and wider answers saved by older links (each the bands it covered; "small" = both small bands).
export type SizeAnswer = NonNullable<Applicant["size"]>;
export const SIZE_GROUPS: Record<SizeAnswer, CompanySize[]> = {
  micro: ["micro"], smallUnder25: ["smallUnder25"], small25: ["small25"], medium: ["medium"], large: ["large"],
  small: ["smallUnder25", "small25"], sme: ["smallUnder25", "small25", "medium"], mid: ["large"],
  upTo500: ["micro", "smallUnder25", "small25", "medium"], nonMicro: ["smallUnder25", "small25", "medium", "large"],
  nonMicroTo500: ["smallUnder25", "small25", "medium"], nonSme: ["large"], allSme: ["micro", "smallUnder25", "small25", "medium"],
};
export const isCompanySize = (value: unknown): value is SizeAnswer =>
  typeof value === "string" && Object.prototype.hasOwnProperty.call(SIZE_GROUPS, value);

// The one place a band becomes facts: applicant facts of the engine (reductions.ts).
export function sizeFacts(size: CompanySize): Facts {
  return { ...SIZE_BANDS.find((band) => band.size === size)!.facts };
}

const passes = (edge: Edge, value: number): boolean => (edge.op === "lt" ? value < edge.value : value <= edge.value);
const position = (fact: SizeFact, value: number): boolean[] => SIZE_EDGES[fact].map((edge) => passes(edge, value));

// Band of numeric answers saved by older links: the one band on the same side of every boundary; none, several, or
// not enough answers (below large, turnover and balance sheet are needed) -> undefined.
export function sizeOfNumbers(applicant: Pick<Applicant, "employees" | "turnover_eur" | "balance_sheet_eur">): CompanySize | undefined {
  const employees = applicant.employees;
  if (typeof employees !== "number") return undefined;
  const needsMoney = employees <= (sizeFacts("medium")["applicant.employees"] as number);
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
