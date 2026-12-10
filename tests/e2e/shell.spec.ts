import { expect, test } from "@playwright/test";

const NOTICE = "In preparation: no office is covered yet. Do not use for budgeting.";

test.describe("shell page", () => {
  test("title, language and in-preparation notice while no office is approved", async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));

    await page.goto("/");
    // body[data-state] is set by main.js once data/offices.json is read: the notice state below is the script's verdict
    await expect(page.locator("body")).toHaveAttribute("data-state", "ready");

    await expect(page).toHaveTitle("Patent Fee Calculator");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByText(NOTICE)).toBeVisible();
    expect(consoleErrors).toEqual([]);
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
