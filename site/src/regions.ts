// Country names by two-letter code, from the browser. Browsers word some names differently ("China mainland" in some),
// so a name the tool fixes itself comes first.
const FIXED: Record<string, string> = {
  CN: "China",
  // regional offices, whose codes browsers do not know or read as a place (EA = Ceuta & Melilla)
  AP: "ARIPO (African regional office)",
  EA: "Eurasian Patent Office (EAPO)",
  OA: "OAPI (West and Central Africa)",
};
// European country with a national entry (NAT-DE) beside its European-patent entry (DE): two-letter country code of either.
export const countryCode = (code: string): string => code.replace(/^NAT-/, "");

const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });

// undefined: not a known code
export function countryOf(office: string): string | undefined {
  const code = countryCode(office);
  if (Object.hasOwn(FIXED, code)) return FIXED[code];
  try {
    return names.of(code);
  } catch {
    return undefined; // not a well-formed code
  }
}
