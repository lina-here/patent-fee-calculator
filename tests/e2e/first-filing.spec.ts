import { expect, test } from "@playwright/test";

// Israel: 40% off the filing fee for a direct first filing (no priority claimed) by individuals; the priority count is asked for it.
test("Israel first filing by an individual: reduced filing fee until a priority is claimed", async ({ page }) => {
  await page.goto("/?view=standard");
  await page.locator("#version-advanced").click();
  await page.locator("#route").selectOption("direct");
  await page.locator("#office-filter").fill("Israel");
  await page.locator("#office-IL").check();
  await page.getByLabel("Kind of applicant").first().selectOption("natural_person");
  const office = page.locator('[data-office="IL"]').last();
  await expect(office).toContainText(/1\D?441\.20 ILS/);
  await expect(page.getByLabel("Priority claims")).toHaveCount(1);
  await page.locator("#count-priority_claims").fill("1");
  await page.locator("#count-priority_claims").press("Tab");
  await expect(office).not.toContainText(/1\D?441\.20 ILS was/);
});
