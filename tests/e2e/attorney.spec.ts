import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { encode, FORM_FIXTURE, open, RESULTS_FIXTURE, useAdvanced } from "./helpers";

// Office A has published prices (tests/e2e/fixtures/results-data/attorney/XA.json), Office B none.
const BASE = (JSON.parse(readFileSync(path.join(RESULTS_FIXTURE, "examples/XA.json"), "utf-8")) as { scenario: Record<string, unknown> }[])[0].scenario;
const show = async (page: Page, change: Record<string, unknown>) => {
  await page.clock.setFixedTime(new Date("2026-12-11T12:00:00"));
  await open(page, encode({ version: "advanced", ...BASE, route: "direct", ro: "XA", offices: ["XA"], display_currency: "USD", ...change }), [RESULTS_FIXTURE, FORM_FIXTURE]);
};
const box = (page: Page) => page.locator("#results .attorney-fees");

test("off by default; added, the range stands apart and the official total does not move", async ({ page }) => {
  await show(page, { include_renewals: false });
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator("#results .included-costs").last()).toContainText("Attorney and agent fees");
  const official = await page.locator("#results .estimate").getAttribute("data-amount");
  await page.locator("#attorney-on").check();
  await expect(box(page).locator('tr[data-office="XA"] td')).toHaveText("3,500 to 5,800 USD"); // writing, one office action, grant
  const sum = Number(official);
  const text = (n: number) => new Intl.NumberFormat("en").format(Math.round(n));
  await expect(box(page).locator(".attorney-combined td")).toHaveText(`${text(sum + 3500)} to ${text(sum + 5800)} USD`);
  await expect(page.locator("#results .attorney-headline")).toHaveText(`With attorney and agent fees: ${text(sum + 3500)} to ${text(sum + 5800)} USD.`);
  expect(await page.locator("#results .estimate").getAttribute("data-amount")).toBe(official);
  await page.reload();
  await expect(page.locator("#attorney-on")).toBeChecked();
  await page.locator("#version-simple").click();
  await expect(box(page)).toHaveCount(0);
});

test("sources are listed with each price", async ({ page }) => {
  await show(page, { include_renewals: false, attorney: { quotes: {} } });
  await box(page).locator(".attorney-sources summary").click();
  await expect(box(page).locator(".attorney-sources li").first()).toContainText("3,000 USD to 5,000 USD: Example Firm (law firm, published 2025-01-01, checked 2026-12-01)");
});

test("an office with no price says so; a quote fills it and an invalid one is refused", async ({ page }) => {
  await show(page, { offices: ["XA", "XB"], include_renewals: false, attorney: { quotes: {} } });
  const row = box(page).locator('tr[data-office="XB"] td');
  await expect(row).toHaveText("No published price found");
  await expect(page.locator("#results .included-costs")).toContainText("Attorney and agent fees where no price was found");
  await page.locator("#attorney-quote-XB").fill("-5");
  await expect(page.locator("#attorney-quote-XB-error")).toBeVisible();
  await page.locator("#attorney-quote-XB").fill("2000");
  await expect(row).toHaveText("2,000 USD");
  await expect(page.locator("#results .included-costs")).not.toContainText("where no price was found");
  await expect(page.locator("#results .included-costs")).toContainText("Office action costs beyond one reply");
});

test("PCT: writing is counted once an office is named", async ({ page }) => {
  await show(page, { route: "pct", ro: "US", isa: "KR", include_renewals: false, attorney: { quotes: {} } });
  await expect(box(page)).toContainText("Writing the application is not counted");
  await page.locator("#attorney-drafted-in").selectOption("XA");
  await expect(box(page)).not.toContainText("Writing the application is not counted");
  await expect(box(page).locator('tr[data-office="XA"] td')).toHaveText("4,000 to 6,700 USD");
});

test("the CSV keeps the estimate out of the Total rows", async ({ page }) => {
  await show(page, { include_renewals: false, attorney: { quotes: {} } });
  const download = page.waitForEvent("download");
  await page.locator("#download-csv").click();
  const csv = readFileSync(await (await download).path(), "utf-8");
  expect(csv).toContain("Attorney estimate, low: all offices");
  expect(csv).toContain("Official fees, with attorney and agent fees listed apart. Not included: translation costs");
  expect(csv.split("\r\n").filter((line) => /,Total,/.test(line)).join()).not.toContain("3500");
});

test("the section is there in the default layout", async ({ page }) => {
  await page.goto("/");
  await useAdvanced(page);
  await page.locator("#toggle-attorney-and-agent-fees").click();
  await page.locator("#attorney-on").check();
  await expect(box(page)).toContainText("Choose an office");
});

test("a link naming an unknown office or currency loses only those", async ({ page }) => {
  await show(page, { include_renewals: false, attorney: { drafted_in: "ZZ", quotes: { XA: { amount: 5, currency: "XXX" } } } });
  await expect(box(page).locator("tbody tr[data-office]")).toHaveCount(1);
  await expect(box(page).locator('tr[data-office="XA"] td')).toHaveText("3,500 to 5,800 USD");
});
