import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { encode, FORM_FIXTURE, open, RESULTS_FIXTURE } from "./helpers";

// An edit on the left marks what changed on the right (fixture office XA: a micro company gets reductions on the filing fee, one over 500 employees none).
const LAYERS = [RESULTS_FIXTURE, FORM_FIXTURE];
// Office XA renewal years 2 to 6 (100 USD in years 2 to 4, 150 in years 5 and 6); year N only with at least N years budgeted.
const RENEWAL_LAYERS = [path.resolve("tests/e2e/fixtures/renewal-years-data"), path.resolve("tests/e2e/fixtures/renewal-data"), ...LAYERS];
const TODAY = "2026-12-11";
const EXAMPLES = JSON.parse(readFileSync(path.join(RESULTS_FIXTURE, "examples/XA.json"), "utf-8")) as { scenario: Record<string, unknown> }[];
const { employees: _employees, ...BASE_APPLICANT } = (EXAMPLES[0].scenario.applicants as Record<string, unknown>[])[0];
const BASE = { ...EXAMPLES[0].scenario, applicants: [{ ...BASE_APPLICANT, size: "micro" }] };

async function show(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
  await open(page, encode({ version: "advanced", ...BASE }), LAYERS);
  await expect(page.locator("#results .results-totals")).toBeVisible();
}

const filingRow = (page: Page) => page.locator('#results section[data-office="XA"] tr[data-fee="filing"]');
const officeRow = (page: Page) => page.locator('#results tr.office-row[data-office="XA"]');
const setSize = (page: Page, size: string) => page.locator("#applicant-0-size").selectOption(size);
// An edit that changes no fee: the display currency only picks the estimate's currency.
async function editWithoutFeeChange(page: Page): Promise<void> {
  const select = page.locator("#display-currency");
  const current = await select.inputValue();
  const other = await select.locator("option").evaluateAll((options, now) => (options as HTMLOptionElement[]).map((o) => o.value).find((v) => v !== now), current);
  await select.selectOption(other!);
}

test.describe("what an edit changed", () => {
  test("first load marks nothing", async ({ page }) => {
    await show(page);
    await expect(page.locator("#results .changed")).toHaveCount(0);
    await expect(page.locator(".change-summary")).toHaveCount(0);
    await expect(page.locator("#results .was")).toHaveCount(0);
  });

  test("a marked row has a thin marker and no fill; no yellow summary box", async ({ page }) => {
    await show(page);
    await setSize(page, "large");
    const row = filingRow(page);
    await expect(row).toHaveClass(/changed/);
    await expect(row.locator("th")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(row.locator("td.amount")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(row.locator("th")).not.toHaveCSS("box-shadow", "none"); // the marker
    await expect(row.locator(".was")).toHaveText(/^was /);
    await expect(page.locator("#results tr.office-total > th")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(page.locator(".change-summary")).toHaveCount(0);
  });

  test("an edit that changes a fee marks the fee row, the office row and the total row", async ({ page }) => {
    await show(page);
    const before = Number(await filingRow(page).locator("td.amount").getAttribute("data-amount"));
    const totalBefore = Number(await officeRow(page).locator(".total-part").getAttribute("data-amount"));
    await setSize(page, "large");
    await expect(filingRow(page)).toHaveClass(/changed/);
    const after = Number(await filingRow(page).locator("td.amount").getAttribute("data-amount"));
    expect(after).toBeGreaterThan(before);
    await expect(filingRow(page)).toHaveAttribute("data-changed", "up");
    await expect(filingRow(page).locator(".was")).toHaveText(`was ${before} USD`);
    await expect(officeRow(page)).toHaveAttribute("data-changed", "up");
    await expect(page.locator("#results tr.office-total")).toHaveAttribute("data-changed", "up");
    const gain = Number(await officeRow(page).locator(".total-part").getAttribute("data-amount")) - totalBefore;
    expect(gain).toBeGreaterThan(0);
    await expect(page.locator("#live-status")).toHaveText(`Your change updated: Office A +${gain.toLocaleString("en")} USD`);
    await expect(page.locator('#results section[data-office="XA"]')).toHaveAttribute("id", "fees-XA");
    // a fee that did not change is not marked
    await expect(page.locator('#results section[data-office="XA"] tr[data-fee]:not(.changed)').first()).toBeVisible();
  });

  test("a lower fee is marked down", async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
    await open(page, encode({ version: "advanced", ...BASE, applicants: [{ ...BASE_APPLICANT, size: "large" }] }), LAYERS);
    await expect(page.locator("#results .results-totals")).toBeVisible();
    await setSize(page, "micro");
    await expect(filingRow(page)).toHaveAttribute("data-changed", "down");
    await expect(page.locator("#live-status")).toContainText("-");
  });

  test("an edit that changes nothing says so and marks nothing", async ({ page }) => {
    await show(page);
    await setSize(page, "large");
    await expect(page.locator("#results .changed").first()).toBeVisible();
    await editWithoutFeeChange(page);
    await expect(page.locator("#results .changed")).toHaveCount(0);
    await expect(page.locator("#results .was")).toHaveCount(0);
    await expect(page.locator("#live-status")).toHaveText(""); // announced only when something changed
  });

  test("the next edit clears the earlier marks", async ({ page }) => {
    await show(page);
    await setSize(page, "large");
    await expect(filingRow(page)).toHaveClass(/changed/);
    await editWithoutFeeChange(page);
    await expect(filingRow(page)).not.toHaveClass(/changed/);
    await expect(filingRow(page).locator(".was")).toHaveCount(0);
  });

  test("the same answer again keeps the last marks (nothing new to show)", async ({ page }) => {
    await show(page);
    await setSize(page, "large");
    await expect(filingRow(page)).toHaveClass(/changed/);
    await setSize(page, "large");
    await expect(filingRow(page)).toHaveClass(/changed/);
  });

  test("a version switch marks nothing", async ({ page }) => {
    await show(page);
    await setSize(page, "large");
    await expect(page.locator("#results .changed").first()).toBeVisible();
    await page.locator("#version-simple").click();
    await expect(page.locator("#version-simple")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#results .changed")).toHaveCount(0);
  });

  test("print hides the was text", async ({ page }) => {
    await show(page);
    await setSize(page, "large");
    await expect(filingRow(page).locator(".was")).toBeVisible();
    await page.emulateMedia({ media: "print" });
    await expect(filingRow(page).locator(".was")).toBeHidden();
  });

  test("a new year in a run of years: the run's earlier amount says so, the summary row has the earlier total", async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
    await open(page, encode({ version: "advanced", ...BASE, years_budgeted: 3 }), RENEWAL_LAYERS);
    await expect(page.locator("#results .results-totals")).toBeVisible();
    await page.locator("#years").fill("4");
    const section = page.locator('#results section[data-office="XA"]');
    await section.locator("details.renewal-details > summary").click();
    const run = section.locator("table.renewal-years tbody tr");
    await expect(run).toHaveCount(1);
    await expect(run.locator("th")).toContainText("years 2 to 4");
    await expect(run).toHaveClass(/changed/);
    await expect(run.locator(".was")).toHaveText("was 200 USD, 1 new");
    await expect(section.locator("tr.renewal-summary .was")).toHaveText("was 200 USD");
  });

  test("a renewal year that disappears marks the summary row", async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
    await open(page, encode({ version: "advanced", ...BASE, years_budgeted: 4 }), RENEWAL_LAYERS);
    await expect(page.locator("#results .results-totals")).toBeVisible();
    await page.locator("#years").fill("3");
    const summary = page.locator('#results section[data-office="XA"] tr.renewal-summary');
    await expect(summary).toHaveAttribute("data-changed", "down");
    await expect(summary.locator(".was")).toHaveText("was 300 USD");
  });
});
