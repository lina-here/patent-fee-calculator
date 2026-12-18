import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page } from "@playwright/test";

// Fixture datasets served in place of site/data. Layers searched in order, first hit wins; facts.json and
// settings.json come from the real site data. Real gates stay untouched.
export const FORM_FIXTURE = path.resolve("tests/e2e/fixtures/form-data");
export const RESULTS_FIXTURE = path.resolve("tests/e2e/fixtures/results-data");
const REAL_DATA = path.resolve("site/data");
const FROM_REAL_DATA = new Set(["facts.json", "settings.json"]);

// discounts: the applicant_discounts switch of settings.json (the live site has it off: standard fees, no applicant questions).
export async function useFixture(page: Page, layers: string[] = [FORM_FIXTURE], discounts = true): Promise<void> {
  await page.route("**/data/**", async (route) => {
    const name = new URL(route.request().url()).pathname.replace(/^.*?\/data\//, "");
    const candidates = FROM_REAL_DATA.has(name) ? [REAL_DATA] : layers;
    const file = candidates.map((dir) => path.join(dir, name)).find((candidate) => existsSync(candidate));
    if (!file) return route.fulfill({ status: 404, body: "" });
    // These historical fixtures explicitly exercise applicant reductions. The real calculator uses standard rates.
    if (name === "settings.json") return route.fulfill({ json: { ...JSON.parse(readFileSync(file, "utf-8")), applicant_discounts: discounts } });
    return route.fulfill({ status: 200, contentType: "application/json", body: readFileSync(file, "utf-8") });
  });
}

export const encode = (scenario: unknown) => `#s=${Buffer.from(JSON.stringify(scenario), "utf-8").toString("base64url")}`;

// Real site data with the applicant_discounts switch set as given (not the fixture layers).
export async function setApplicantDiscounts(page: Page, on: boolean): Promise<void> {
  await page.route("**/data/settings.json", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), applicant_discounts: on } });
  });
}

export async function open(page: Page, hash = "", layers?: string[], discounts = true): Promise<void> {
  await useFixture(page, layers, discounts);
  await page.goto(`/?view=standard${hash}`); // sections open; the default layout: default-layout.spec.ts
  await expect(page.locator("body")).toHaveAttribute("data-state", "ready");
  await expect(page.locator("#scenario-form")).toHaveAttribute("data-ready", "true");
}

// Switches the active scenario to the advanced version (a no-op when already advanced).
export async function useAdvanced(page: Page): Promise<void> {
  const button = page.locator("#version-advanced");
  if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
  await expect(page.locator("#version-advanced")).toHaveAttribute("aria-pressed", "true");
}
