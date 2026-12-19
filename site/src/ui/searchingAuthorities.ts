import { calculate, type Line } from "../engine/calculate";
import { convert } from "../engine/currency";
import type { Dataset, Office, Scenario } from "../engine/types";
import { authorityCode, covered, ipeaChoices, isaChoices } from "./choices";
import { formatAmount } from "./results";
import { ADVANCED, effectiveScenario, simpleFees, versionOf } from "./version";

// What each International Searching Authority open to the chosen receiving Office offers: search fee for this scenario,
// languages, refund, limits (data/searching-authorities.json). Drawn by the form under the authority select.

const ROLE_NOTE = / \((receiving Office|International Searching Authority|International Preliminary Examining Authority)\)$/;
export const plainName = (office: Office): string => office.name.replace(ROLE_NOTE, "");
const EVERY_OFFICE = "*";

export interface SearchOffer {
  code: string;
  name: string;
  fee: number | null; // in the display currency; null = no amount or no rate
  examines: boolean; // may also do the international preliminary examination of this filing
}

// Search fee alone: the scenario with this authority and nothing after the international search.
function searchFee(s: Scenario, data: Dataset, code: string, today: string): number | null {
  const only: Scenario = { ...s, isa: code, offices: [], ep_states: [], ext_states: [], up_requested: false, chapter2: false };
  delete only.sis;
  const file = `ISA-${code}`;
  const alone: Dataset = { ...data, files: { [file]: data.files[file] } };
  const priced = versionOf(s) === ADVANCED ? alone : simpleFees(alone);
  let lines: Line[];
  try {
    lines = calculate(effectiveScenario(only, data, today), priced, today).lines.filter((line) => line.office === file);
  } catch {
    return null; // a scenario the engine refuses: the results panel says why
  }
  if (lines.length === 0) return null;
  let total = 0;
  for (const line of lines) {
    const amount = convert(line.amount, line.currency, s.display_currency, data.rates);
    if (amount === null) return null;
    total += amount;
  }
  return total;
}

// Cheapest first; without an amount, last.
export function searchOffers(s: Scenario, data: Dataset, today: string): SearchOffer[] {
  const offers = isaChoices(data, s.ro).filter(covered).map((office) => {
    const code = authorityCode(office);
    const examines = ipeaChoices(data, s.ro, code).some((ipea) => covered(ipea) && authorityCode(ipea) === code);
    return { code, name: plainName(office), fee: searchFee(s, data, code, today), examines };
  });
  return offers.sort((a, b) => (a.fee ?? Infinity) - (b.fee ?? Infinity));
}

export const feeText = (offer: SearchOffer, currency: string): string =>
  offer.fee === null ? "see the Guide" : `about ${formatAmount(Math.round(offer.fee), currency)}`;

// Label and text of each known fact, in reading order.
export function offerFacts(offer: SearchOffer, s: Scenario, data: Dataset): [string, string][] {
  const facts = data.searching_authorities?.[offer.code];
  const limits = [facts?.limits?.[EVERY_OFFICE], s.ro === undefined ? undefined : facts?.limits?.[s.ro]].filter(Boolean).join(" ");
  const rows: [string, string | undefined][] = [
    ["Languages", facts?.languages],
    ["Limits", limits],
    ["Who pays less", facts?.lower_fees],
    ["Earlier search", facts?.earlier_search],
    ["Later saving", facts?.later],
    ["Preliminary examination", offer.examines ? "Also available here." : "Not available here for this filing."],
    ["Also", facts?.other],
  ];
  return rows.filter((row): row is [string, string] => Boolean(row[1]));
}
