import type { Dataset, Scenario } from "../engine/types";
import { coveredByUnitaryPatent, EP_CODE, normalise, unitaryOffice } from "./choices";

// World map <-> calculator: which countries a scenario holds, and the scenario with one more.

const viaEpo = (data: Dataset, code: string): boolean => data.offices.find((office) => office.code === code)?.kind === "validation_state";

// Reached in this scenario: its offices, its European states, the states its Unitary Patent covers.
export function chosenCountries(s: Scenario, data: Dataset): Set<string> {
  const unitary = s.offices.includes(EP_CODE) ? data.offices.filter((office) => coveredByUnitaryPatent(s, office)).map((office) => office.code) : [];
  const reached = new Set([...s.offices, ...s.ep_states, ...unitary]);
  const patent = unitaryOffice(data)?.code;
  return patent && s.offices.includes(EP_CODE) && s.up_requested ? reached.add(patent) : reached;
}

// Nothing chosen yet: direct filing there for the full term, the figure the map shows. Else added to what is chosen,
// the rest untouched. The Unitary Patent: one European patent with unitary effect. A European state: one European patent validated there (no unitary effect unless already asked).
export function withCountry(s: Scenario, code: string, data: Dataset): Scenario {
  const next = structuredClone(s);
  const unitary = code === unitaryOffice(data)?.code;
  const office = unitary || viaEpo(data, code) ? EP_CODE : code;
  if (next.offices.length === 0) Object.assign(next, { route: "direct", ro: office, years_budgeted: data.settings.patent_term_years });
  if (!next.offices.includes(office)) {
    next.offices.push(office);
    if (office === EP_CODE) next.up_requested = false;
  }
  if (unitary) next.up_requested = true;
  else if (office !== code) next.ep_states.push(code); // normalise drops a repeat and a state the Unitary Patent covers
  return normalise(next, data);
}
