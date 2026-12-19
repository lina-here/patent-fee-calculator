import type { Dataset, Scenario } from "../engine/types";
import { directOnly, EP_CODE, normalise, unitaryOffice } from "./choices";

// World map <-> calculator: which countries a scenario holds, and the scenario with one more.

// Offices of this scenario, and the Unitary Patent when asked for. A European patent's states are not here: the map shows national patents.
export function chosenCountries(s: Scenario, data: Dataset): Set<string> {
  const patent = unitaryOffice(data)?.code;
  return new Set(patent && s.offices.includes(EP_CODE) && s.up_requested ? [...s.offices, patent] : s.offices);
}

// A country outside the PCT route cannot join a calculation already on it: normalise would drop it without a word.
export const cannotJoin = (s: Scenario, code: string, data: Dataset): boolean =>
  s.route === "pct" && s.offices.length > 0 && directOnly(data, code);

// Nothing chosen yet: direct filing there for the full term, the figure the map shows. Else added to what is chosen,
// the rest untouched. The Unitary Patent: one European patent with unitary effect.
export function withCountry(s: Scenario, code: string, data: Dataset): Scenario {
  const next = structuredClone(s);
  const unitary = code === unitaryOffice(data)?.code;
  const office = unitary ? EP_CODE : code;
  if (next.offices.length === 0) Object.assign(next, { route: "direct", ro: office, years_budgeted: data.settings.patent_term_years });
  if (!next.offices.includes(office)) next.offices.push(office);
  if (unitary) next.up_requested = true;
  return normalise(next, data);
}
