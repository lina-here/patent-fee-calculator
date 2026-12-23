import { expect, test } from "@playwright/test";

// Advanced: an answer that makes a reduction apply opens Fee reductions; one that removes it leaves the panel as it is.
test("Fee reductions opens when an answer makes a reduction apply", async ({ page }) => {
  await page.goto("/");
  await page.locator("#route").selectOption("direct");
  await page.locator("#version-advanced").click();
  const show = async (id: string, field: string) => {
    if (!(await page.locator(field).isVisible())) await page.locator(`#toggle-${id}`).click();
  };
  await show("national-fees", "#office-filter");
  await page.locator("#office-filter").fill("Israel");
  await page.locator("#office-IL").check();
  await show("applicants", "#applicant-0-kind");
  await page.locator("#applicant-0-kind").selectOption("natural_person");
  const panel = page.locator('#results details[data-panel="reductions"]');
  const isOpen = () => expect.poll(() => panel.evaluate((details) => (details as HTMLDetailsElement).open));
  await isOpen().toBe(true);
  await panel.locator("summary").click();
  await isOpen().toBe(false);
  await show("application-size", "#count-priority_claims");
  await page.locator("#count-priority_claims").fill("1");
  await page.locator("#count-priority_claims").press("Tab");
  await expect(panel.locator('li[data-state="applied"]')).toHaveCount(0);
  await isOpen().toBe(false);
  await page.locator("#count-priority_claims").fill("0");
  await page.locator("#count-priority_claims").press("Tab");
  await isOpen().toBe(true);
});
