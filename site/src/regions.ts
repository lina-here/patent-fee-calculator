// Country names by two-letter code, from the browser. Browsers word some names differently ("China mainland" in some),
// so a name the tool fixes itself comes first.
const FIXED: Record<string, string> = { CN: "China", OA: "OAPI (West and Central Africa)" }; // OA: a regional office, no country name of its own
const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

// undefined: not a known code
export function countryOf(code: string): string | undefined {
  if (Object.hasOwn(FIXED, code)) return FIXED[code];
  try {
    return names.of(code);
  } catch {
    return undefined; // not a well-formed code
  }
}
