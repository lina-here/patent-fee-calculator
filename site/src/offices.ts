// Minimal office shape for the switch-on rule: an office counts only once its gate sheet is approved (gate.approved_on).
export interface OfficeGate {
  approved_on?: string | null;
}

export interface Office {
  code?: string;
  gate?: OfficeGate;
}

const FEE_FILE = /^fees\/(?:intl\/)?([^/]+)\.json$/; // index.json path; file name = office code (checks/load.py)

// Preparation notice rule: true only when every office with a fee file in index.json is approved, and there is at
// least one. Anything unreadable -> false (notice stays).
export function everyOfficeWithFeesApproved(offices: unknown, index: unknown): boolean {
  if (!Array.isArray(offices) || !Array.isArray(index)) return false;
  const withFees = new Set(index.flatMap((path) => (typeof path === "string" ? (FEE_FILE.exec(path)?.[1] ?? []) : [])));
  const listed = offices.filter((office: Office | null) => office?.code !== undefined && withFees.has(office.code));
  return listed.length > 0 && listed.every((office: Office) => Boolean(office.gate?.approved_on));
}
