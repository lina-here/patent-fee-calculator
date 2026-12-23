import { expect, test } from "@playwright/test";

// Automatic display currency: fees in one currency -> that currency, no conversion; several -> EUR; a visitor's pick stays.
test("one office shows its own currency without conversion; a second currency brings EUR back; a pick stays", async ({ page }) => {
  await page.goto("/");
  const currency = page.locator("#display-currency");
  await page.locator("#route").selectOption("direct");
  await page.locator("#office-filter").fill("Japan");
  await page.locator("#office-JP").check();
  await expect(currency).toHaveValue("JPY");
  await expect(page.locator("#results .estimate")).toContainText("no currency conversion");
  await expect(page.locator("#results .offices-table thead th")).toHaveCount(2); // Office, Total: no estimate column
  await page.locator("#office-filter").fill("Korea");
  await page.locator("#office-KR").check();
  await expect(currency).toHaveValue("EUR");
  await expect(page.locator("#results .estimate")).toContainText("About");
  await currency.selectOption("USD");
  await page.locator("#office-KR").uncheck();
  await expect(currency).toHaveValue("USD");
});
