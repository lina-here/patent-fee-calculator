import { countryCode } from "../regions";
import type { Dataset } from "../engine/types";
import { covered } from "./choices";

// Regional routes on the world map: which regional offices reach a country, and which country a shape is.
// Members: EP = its validation and extension states (offices.json), AP = its member_states, plus map.json regional.
export interface RouteMap {
  areas: Record<string, string[]>;
  ids?: Record<string, string>; // country (ISO alpha-2) -> shape id, for countries not drawn as their own office
  regional?: Record<string, { members: string[] }>;
  territories?: Record<string, { office: string; note: string }>; // country drawn in another country's office area
}

export const ROUTE_TEXT: Record<string, string> = {
  EP: "a European patent (European Patent Office)",
  EA: "a Eurasian patent (Eurasian Patent Office)",
  AP: "an ARIPO patent",
  OA: "an OAPI patent",
};
const REGIONAL_AREAS = new Set(Object.keys(ROUTE_TEXT)); // area codes that are offices, not countries

// shape id -> country: own single-shape offices (NAT-DE -> DE) and map.ids.
export function countryOfShape(map: RouteMap): Map<string, string> {
  const shapes = new Map<string, string>();
  for (const [code, ids] of Object.entries(map.areas)) {
    if (ids.length === 1 && !REGIONAL_AREAS.has(code)) shapes.set(ids[0], countryCode(code));
  }
  for (const [country, id] of Object.entries(map.ids ?? {})) shapes.set(id, country);
  return shapes;
}

// country -> regional offices (approved ones only) it can be reached through, in ROUTE_TEXT order.
export function routesOf(map: RouteMap, data: Dataset): Map<string, string[]> {
  const members: Record<string, string[]> = {
    EP: data.offices.filter((office) => office.kind === "validation_state" || office.kind === "extension_state").map((office) => office.code),
    AP: data.offices.find((office) => office.code === "AP")?.member_states ?? [],
  };
  // map.json adds members the offices list lacks (EP: Moldova, a member state without a validation entry yet)
  for (const [code, entry] of Object.entries(map.regional ?? {})) members[code] = [...new Set([...(members[code] ?? []), ...entry.members])];
  const routes = new Map<string, string[]>();
  for (const code of Object.keys(ROUTE_TEXT)) {
    const office = data.offices.find((entry) => entry.code === code);
    if (!office || !covered(office)) continue;
    for (const country of members[code] ?? []) routes.set(country, [...(routes.get(country) ?? []), code]);
  }
  return routes;
}
