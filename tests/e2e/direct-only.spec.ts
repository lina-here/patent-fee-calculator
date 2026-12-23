import { expect, test } from "@playwright/test";

test("direct-only offices: closed on the PCT route with their reason, open for a direct filing", async ({ page }) => {
  await page.goto("/");
  await page.locator("#office-filter").fill("Argentina");
  await expect(page.locator("#office-AR")).toBeDisabled();
  await expect(page.locator("#office-AR-status")).toHaveText(/^Direct filing only: joining the PCT/);
  await page.locator("#office-filter").fill("Pakistan");
  await expect(page.locator("#office-PK-status")).toHaveText("Direct filing only: not in the PCT");
  await page.locator("#route").selectOption("direct");
  // the route change redraws the form (twice when the currency follows): search again until a redraw no longer resets it
  await expect(async () => {
    await page.locator("#office-filter").fill("Argentina");
    await expect(page.locator("#office-AR")).toBeVisible({ timeout: 1000 });
    await expect(page.locator("#office-AR")).toBeEnabled({ timeout: 1000 });
  }).toPass();
  await page.locator("#office-AR").check();
  await expect(page.locator('#results tr.office-row[data-office="AR"]')).toBeVisible();
});
