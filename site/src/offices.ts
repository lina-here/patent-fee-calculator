// Minimal office shape for the switch-on rule: an office counts only once its gate sheet is approved (gate.approved_on).
export interface OfficeGate {
  approved_on?: string | null;
}

export interface Office {
  gate?: OfficeGate;
}

export function anyOfficeApproved(offices: unknown): boolean {
  if (!Array.isArray(offices)) return false;
  return offices.some((office: Office | null) => Boolean(office?.gate?.approved_on));
}
