import type { Dataset, Scenario } from "../engine/types";
import { countryOf } from "../regions";
import { covered, EP_CODE, epStates, memberStates, normalise, unitaryOffice } from "./choices";
import { withCountry } from "./mapChoice";
import type { RouteMap } from "./mapRoutes";

// World map, regional patents (Lina 2026-12-25): listed in country cards, bars and table; colour a country with no
// national patent priced. Unitary Patent over its participating states; European patent in each other covered EPC
// state alone; Eurasian patent; ARIPO patent kept in all its members; OAPI patent. Each priced as a direct filing for
// the full term, like a national patent.
export interface RegionalRoute {
  key: string; // UP, EA, AP-ALL, OA, EP-<state>: not an area code where it differs from the area's patent (ARIPO area = one country)
  office: string; // office the route is priced at
  name: string; // bars and table heading
  text: string; // card line
  countries: string[]; // ISO alpha-2 it covers
  note?: string; // what the price leaves out, beside the heading
  scenario: Scenario;
}

export function regionalRoutes(map: RouteMap, data: Dataset, base: Scenario): RegionalRoute[] {
  const routes: RegionalRoute[] = [];
  const office = (code: string) => data.offices.find((entry) => entry.code === code);
  const unitary = unitaryOffice(data);
  if (unitary && covered(unitary)) {
    const countries = epStates(data).filter((state) => state.up_participant === true).map((state) => state.code);
    routes.push({
      key: "UP", office: unitary.code, name: "Unitary Patent", countries, scenario: withCountry(base, unitary.code, data),
      text: `Unitary Patent: one European patent with unitary effect in ${countries.length} EU countries, renewed once for all of them.`,
    });
  }
  const european = office(EP_CODE);
  if (european && covered(european)) {
    for (const state of epStates(data).filter((entry) => covered(entry) && entry.up_participant !== true)) {
      const scenario = normalise({ ...withCountry(base, EP_CODE, data), ep_states: [state.code] }, data);
      const name = countryOf(state.code) ?? state.code;
      const place = name.startsWith("United ") ? `the ${name}` : name; // the United Kingdom
      routes.push({
        key: `EP-${state.code}`, office: EP_CODE, name: `European patent in ${place}`, countries: [state.code], scenario,
        text: `European patent: granted by the European Patent Office, taking effect and renewed in ${place} only.`,
      });
    }
  }
  const eurasian = office("EA");
  const eurasianMembers = map.regional?.EA?.members ?? [];
  if (eurasian && covered(eurasian) && eurasianMembers.length) {
    routes.push({
      key: "EA", office: "EA", name: "Eurasian patent", countries: eurasianMembers, scenario: withCountry(base, "EA", data), note: "yearly fees for Russia only",
      text: `Eurasian patent: one patent for ${eurasianMembers.length} countries. ${eurasian.fee_note ?? ""}`.trim(),
    });
  }
  const aripo = office("AP");
  const aripoMembers = memberStates(data, "AP");
  if (aripo && covered(aripo) && aripoMembers.length) {
    const scenario = normalise({ ...withCountry(base, "AP", data), member_states: { AP: aripoMembers } }, data);
    routes.push({
      key: "AP-ALL", office: "AP", name: "ARIPO patent", countries: aripoMembers, scenario,
      text: `ARIPO patent kept in all ${aripoMembers.length} member countries.`,
    });
  }
  const oapi = office("OA");
  const oapiMembers = map.regional?.OA?.members ?? [];
  if (oapi && covered(oapi) && oapiMembers.length) {
    routes.push({
      key: "OA", office: "OA", name: "OAPI patent", countries: oapiMembers, scenario: withCountry(base, "OA", data),
      text: `OAPI patent: one patent for all ${oapiMembers.length} member countries.`,
    });
  }
  return routes;
}
