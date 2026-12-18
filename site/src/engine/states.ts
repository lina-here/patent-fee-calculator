import { addDays } from "./calendar";
import type { Dataset, FeeRecord, Office, Settings } from "./types";

export const EUROPEAN_PATENT_OFFICE = "EP"; // grants the European patent that validation, unitary and extension states take on
export const EXTENSION_GATE_OFFICE = EUROPEAN_PATENT_OFFICE; // extension states are covered through EP's file and gate

// European patent covered: EP approved and its fee file loaded. Lines of an office taking EP's dates need it.
export function europeanPatentCovered(data: Pick<Dataset, "offices" | "files">): boolean {
  const office = data.offices.find((entry) => entry.code === EUROPEAN_PATENT_OFFICE);
  return Boolean(office?.gate.approved_on) && EUROPEAN_PATENT_OFFICE in data.files;
}

// Validation state (validates the granted European patent) or the Unitary Patent (that patent with unitary effect,
// renewals paid to the EPO after grant): no timing of its own, EP's dates, lines only while EP is covered.
export function takesEuropeanDates(office: Pick<Office, "kind">): boolean {
  return office.kind === "validation_state" || office.kind === "unitary";
}

// Office whose gate decides coverage: an extension state's is EP's (its fees are EP-file records, it has no gate of
// its own); any other office's is its own. undefined = gate office missing from the data.
export function gateOffice(office: Office, offices: Office[]): Office | undefined {
  return office.kind === "extension_state" ? offices.find((entry) => entry.code === EXTENSION_GATE_OFFICE) : office;
}

export type RecordFlag = "stale" | "held" | "not_covered";

// Unapproved office -> not_covered (nothing from it used); held -> not used; checked_on more than stale_days
// before today -> used, flagged stale.
export function usable(
  r: FeeRecord,
  office: Office,
  today: string,
  settings: Pick<Settings, "stale_days">,
): { use: boolean; flag?: RecordFlag } {
  if (!office.gate.approved_on) return { use: false, flag: "not_covered" };
  if (r.held) return { use: false, flag: "held" };
  if (r.checked_on < addDays(today, -settings.stale_days)) return { use: true, flag: "stale" };
  return { use: true };
}
