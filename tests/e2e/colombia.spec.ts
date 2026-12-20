import { expect, test } from "@playwright/test";

test("Colombia is selectable for PCT entry and direct patent filing", async ({ page }) => {
  await page.goto("/");
  for (const route of ["pct", "direct"]) {
    await page.locator("#route").selectOption(route);
    await page.locator("#office-filter").fill("Colombia");
    await page.locator("#office-CO").check();
    await expect(page.locator('#results tr.office-row[data-office="CO"]')).toBeVisible();
  }
});

test("Advanced shows Colombia's utility model rates on both routes", async ({ page }) => {
  await page.goto("/?view=standard");
  await page.locator("#version-advanced").click();
  await page.locator("#route").selectOption("direct");
  await page.locator("#protection-utility_model").click();
  await page.locator("#office-filter").fill("Colombia");
  await page.locator("#office-CO").check();
  await page.locator("#priority-date").fill("2026-12-20");
  await page.locator("#priority-date").press("Tab");
  const exam = page.locator('[data-office="CO"] [data-fees^="model_exam"]');
  await expect(exam).toContainText(/1\D?034\D?000/);
  await page.locator("#route").selectOption("pct");
  await expect(exam).toContainText(/901\D?000/);
  await page.locator("#protection-patent").click();
  await expect(exam).toHaveCount(0);
  await expect(page.locator('[data-office="CO"] [data-fees="exam_fee"]')).toContainText(/1\D?710\D?500/);
});
