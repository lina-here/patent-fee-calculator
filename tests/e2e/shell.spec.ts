import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

import { FORM_FIXTURE, open, useAdvanced, setApplicantDiscounts } from "./helpers";

const NOTICE = "In preparation: offices are checked one at a time. Offices not checked yet are listed as not covered and left out of the totals.";
const DISCLAIMER = "Official fees as published on the dates shown. Not legal advice: confirm with the office before paying.";
const NOT_INCLUDED = ["Attorney and agent fees", "Translation costs", "Late fees", "Office action costs", "Bank and payment charges", "Currency conversion costs"];

test.describe("shell page", () => {
  test("title, language, disclaimer; in-preparation notice exactly while an office with fee data awaits approval", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));

    await page.goto("/");
    // body[data-state] is set by main.js once data/offices.json is read: the notice state below is the script's verdict
    await expect(page.locator("body")).toHaveAttribute("data-state", "ready");

    await expect(page).toHaveTitle("Patent Fee Calculator");
    await expect(page.locator("header #tagline")).toHaveText("Choose where to file and see your estimated official fees.");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    const officeList = JSON.parse(readFileSync(path.resolve("site/data/offices.json"), "utf-8")) as { code: string; gate: { approved_on: string | null } }[];
    const index = JSON.parse(readFileSync(path.resolve("site/data/index.json"), "utf-8")) as string[];
    const hasFees = (code: string) => index.includes(`fees/${code}.json`) || index.includes(`fees/intl/${code}.json`);
    const pending = officeList.some((office) => office.gate.approved_on === null && hasFees(office.code));
    await expect(page.locator("#preparation-notice")).toBeVisible({ visible: pending });
    await expect(page.locator("#preparation-notice")).not.toHaveClass(/notice/);
    await expect(page.locator("#disclaimer")).toHaveText(DISCLAIMER);
    await expect(page.locator("#disclaimer")).toBeVisible();
    // one small muted line, first in the header, above the title: no notice box
    await expect(page.locator("header > :first-child")).toHaveId("disclaimer");
    await expect(page.locator("#disclaimer")).not.toHaveClass(/notice/);
    await expect(page.locator("#disclaimer")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(page.locator("#disclaimer")).toHaveCSS("border-top-width", "0px");
    await expect(page.locator("#disclaimer")).toHaveCSS("font-size", "12.64px");
    await expect(page.locator("#disclaimer")).toHaveCSS("color", "rgb(100, 94, 103)");
    const offices = page.getByRole("group", { name: /^2?\s*Choose offices/ });
    for (const code of ["US", "JP", "KR", "CN", "EP"]) {
      const choice = offices.locator(`#office-${code}`);
      await expect(choice).toBeVisible();
      await expect(choice).toBeEnabled();
    }
    // applicant_discounts is on in the live data: the applicant questions wait in the advanced version
    await expect(page.locator("#applicant-0-kind")).toHaveCount(0);
    await useAdvanced(page);
    await expect(page.locator("#scenario-form > fieldset #applicant-0-kind")).toHaveCount(1);
    // PCT by default: the approved search authority's fees already ask for company size before any office is chosen
    await expect(page.locator("#applicant-0-size")).toHaveCount(1);
    expect(consoleErrors).toEqual([]);
  });

  for (const route of ["direct", "pct"]) {
    test(`approved offices produce fees for ${route}`, async ({ page }) => {
      await setApplicantDiscounts(page, true);
      await page.goto("/");
      await page.locator("#route").selectOption(route);
      for (const code of ["US", "JP", "KR", "CN", "EP"]) {
        await page.locator(`#office-${code}`).check();
        await expect(page.locator(`#results section[data-office="${code}"] tr[data-fee]`).first()).toBeAttached(); // rows wait in the closed Itemized fees panel
      }
      await expect(page.locator("#results tr.office-total .total-part")).toHaveCount(5);
      await useAdvanced(page);
      await page.locator("#toggle-applicants").click();
      await expect(page.locator("#applicant-0-size")).toBeVisible();
      await expect(page.locator("#up-requested")).toHaveCount(1); // Unitary Patent approved: it can be requested
      // PCT: the international authorities are approved, so the international phase has fees and none is missing
      if (route === "pct") {
        await expect(page.locator("#results .offices-table tr.office-row", { hasText: "International phase" })).toHaveCount(1);
        await expect(page.locator("#results .missing-authority")).toHaveCount(0);
      }
    });
  }

  test("every office with a fee file approved: preparation notice hidden, disclaimer and exclusions shown, printed", async ({ page }) => {
    // form fixture: offices not approved (Office C, State F...) have no fee file
    await open(page, "", [FORM_FIXTURE]);
    await expect(page.locator("#preparation-notice")).toBeHidden();
    await expect(page.locator("#disclaimer")).toBeVisible();
    await expect(page.locator("#disclaimer")).toHaveText(DISCLAIMER);
    await expect(page.locator("#results .results-totals .included-costs ul").last().locator("li")).toHaveText(NOT_INCLUDED);
    await page.emulateMedia({ media: "print" });
    const printed = page.locator("#print-budget .print-scenario").first();
    await expect(printed.locator(".print-disclaimer")).toHaveText(DISCLAIMER);
    await expect(printed.locator(".included-costs ul").last().locator("li")).toHaveText(NOT_INCLUDED);
  });

  test("one office with a fee file not approved: preparation notice stays, printed after the disclaimer", async ({ page }) => {
    // no-ISA layer: the ISA fee files of the form fixture belong to offices not approved
    await open(page, "", [path.resolve("tests/e2e/fixtures/no-isa-data"), FORM_FIXTURE]);
    await expect(page.locator("#preparation-notice")).toBeVisible();
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#print-budget .print-disclaimer").first()).toHaveText(`${DISCLAIMER} ${NOTICE}`);
  });

  test("no horizontal scroll at 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.locator("body")).toHaveAttribute("data-state", "ready");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
