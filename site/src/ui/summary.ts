// Short plain-language summary of the scenario, shown above the totals: says what was chosen, so the reader sees why
// these fees appear. Built from the scenario only: no amounts, no dates.
import { countryOf } from "../regions";
import { SIZE_LABELS } from "../engine/size";
import type { Dataset, Scenario } from "../engine/types";
import { ADVANCED, versionOf } from "./version";

export const CALCULATION_DETAILS = "Calculation details"; // heading on screen, Stage cell in the CSV

export const KIND_TEXT: Record<string, string> = {
  natural_person: "Natural person",
  company: "Company",
  university: "University",
  public_research: "Public research body",
  nonprofit: "Non-profit organisation",
};

const nameOf = (data: Pick<Dataset, "offices">, code: string): string => data.offices.find((o) => o.code === code)?.name ?? code;

// "A", "A and B", "A, B and C"
export function listText(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

// One entry per sentence: the CSV gives each its own row.
export function summarySentences(s: Scenario, data: Pick<Dataset, "offices" | "settings">): string[] {
  const name = (code: string) => nameOf(data, code);
  const kind = s.protection === "utility_model" ? "A utility model" : "A patent";
  const advanced = versionOf(s) === ADVANCED;
  // simple: standard fees, so no applicant or application-size sentence (the calculation ignores both)
  const sentences: string[] = [advanced ? "Advanced version: tailored to your situation, including fee reductions and extra fees." : "Basic version: standard official fees."];
  const offices = s.offices.map(name);
  if (s.route === "pct") {
    const authorities = [
      s.ro ? `receiving office ${name(s.ro)}` : "",
      s.isa ? `search by ${name(s.isa)}` : "",
      s.chapter2 && s.ipea ? `preliminary examination by ${name(s.ipea)}` : "",
    ].filter(Boolean);
    const intl = authorities.length ? ` (${authorities.join(", ")})` : "";
    const entry = offices.length ? `, then national phase in ${listText(offices)}` : "";
    sentences.push(`${kind} filed as an international (PCT) application${intl}${entry}.`);
  } else {
    sentences.push(offices.length ? `${kind} filed directly in ${listText(offices)}.` : `${kind}, no office chosen yet.`);
  }
  if (s.offices.includes("EP")) {
    const european: string[] = [];
    if (s.up_requested) european.push("unitary effect requested");
    if (s.ep_states.length) european.push(`validated in ${listText(s.ep_states.map(name))}`);
    if (s.ext_states.length) european.push(`extended to ${listText(s.ext_states.map(name))}`);
    if (european.length) sentences.push(`European patent: ${european.join("; ")}.`);
  }
  for (const [code, states] of Object.entries(s.member_states ?? {})) {
    if (s.offices.includes(code) && states.length) sentences.push(`${name(code)}: ${listText(states.map((state) => countryOf(state) ?? state))}.`);
  }
  if (advanced && data.settings.applicant_discounts && s.protection !== "utility_model" && s.applicants.length) {
    const applicants = s.applicants.map((a) => {
      const label = KIND_TEXT[a.kind] ?? a.kind;
      return a.kind === "company" && a.size ? `${label} (${SIZE_LABELS[a.size].toLowerCase()})` : label;
    });
    // reductions apply only to what the applicant answered: kind alone decides none
    const answered = s.applicants.some((a) => Object.entries(a).some(([key, value]) => key !== "kind" && key !== "name" && value !== undefined && value !== ""));
    const reductions = answered ? "reductions apply where these qualify" : "reductions are not applied until the applicant questions are answered";
    sentences.push(`Applicant${applicants.length === 1 ? "" : "s"}: ${listText(applicants)}; ${reductions}.`);
  }
  const size = `${plural(s.counts.claims_total, "claim")}, ${plural(s.counts.pages_total, "page")}`;
  const renewals = s.include_renewals === false ? "renewal fees not included" : `renewal fees for ${plural(s.years_budgeted, "year")}`;
  const fees = offices.length > 0 || s.route === "pct"
    ? `Fees shown: official fees for filing, search, examination and grant, ${renewals}.`
    : "No fees shown until an office is chosen.";
  sentences.push(`Application size: ${advanced ? `${size}.` : "the office defaults."}`, fees);
  return sentences;
}

export const scenarioSummary = (s: Scenario, data: Pick<Dataset, "offices" | "settings">): string => summarySentences(s, data).join(" ");
