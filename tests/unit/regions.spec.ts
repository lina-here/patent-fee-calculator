import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { countryOf } from "../../site/src/regions";

test("China is called China whatever the browser's own wording; a malformed code has no name", () => {
  expect(countryOf("CN")).toBe("China");
  expect(countryOf("OA")).toBe("OAPI (West and Central Africa)");
  expect(countryOf("AP")).toBe("ARIPO (African regional office)");
  expect(countryOf("EA")).toBe("Eurasian Patent Office (EAPO)"); // browsers: Ceuta & Melilla
  expect(countryOf("FR")).toBe("France");
  expect(countryOf("e")).toBeUndefined();
});

test("no browser country names outside regions.ts", () => {
  for (const file of ["map.ts", "ui/form.ts"]) expect(readFileSync(`site/src/${file}`, "utf-8")).not.toContain('type: "region"');
});
