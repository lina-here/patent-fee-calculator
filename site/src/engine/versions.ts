import { addMonths } from "./calendar";
import type { FeeRecord, Settings, Version } from "./types";

// Versions in force on `due`: valid_from <= due <= valid_to (inclusive), in `currency` when given.
export function inForce(versions: Version[], due: string, currency?: string): Version[] {
  return versions.filter(
    (v) =>
      (currency === undefined || v.currency === currency) &&
      v.valid_from <= due &&
      (v.valid_to === undefined || due <= v.valid_to),
  );
}

// Version in force on `due` (valid_from <= due <= valid_to, inclusive). Several currencies in force and no
// currency given -> null (caller chooses). held_flat: open-ended last version used past today + within window,
// i.e. a projected amount at today's published rate.
export function versionFor(
  r: FeeRecord,
  due: string,
  currency: string | undefined,
  today: string,
  settings: Pick<Settings, "within_bucket_months">,
): { version: Version; held_flat: boolean } | null {
  const versions = inForce(r.versions, due, currency);
  if (versions.length !== 1) return null;
  const version = versions[0];
  const held_flat = version.valid_to === undefined && due > addMonths(today, settings.within_bucket_months);
  return { version, held_flat };
}
