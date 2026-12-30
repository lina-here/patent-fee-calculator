import { test, expect } from "@playwright/test";

test("the default layout keeps estimates, settings and detailed fees across both layouts", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#route")).toBeVisible();
  await page.locator("#office-filter").fill("United States Patent and Trademark Office");
  await page.locator("#office-US").check();
  await page.locator("#office-filter").fill("");
  await page.locator("#office-CN").check();
  await expect(page.locator('#results tr[data-office="CN"]')).toBeVisible();
  await page.locator("#version-advanced").click();
  await page.locator("#toggle-applicants").click();
  await expect(page.locator("#applicant-0-kind")).toBeVisible();
  await page.locator('#results [data-panel="fees"] > summary').click();
  await page.locator("#toggle-calculation").click();
  await page.locator("#display-currency").selectOption("USD");
  const total = page.locator("#results .estimate");
  await expect(total).toContainText("USD");
  await expect(page.locator("#results .office-results").first()).toBeVisible();
  const amount = await total.textContent();
  const hash = new URL(page.url()).hash;
  await page.reload();
  await expect(total).toHaveText(amount!);
  await expect(page.locator("#office-CN")).toBeChecked();
  for (const width of [320, 390, 1024]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.goto("/?view=standard" + hash);
  await expect(total).toHaveText(amount!);
  await expect(page.locator("#route")).toBeVisible();
  await expect(page.locator("#results [data-panel]")).toHaveCount(0);
});

test("Basic and Advanced say what they calculate", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("body")).toHaveClass(/rose/);
  await expect(page.locator("#version-simple .mode-description")).toHaveText(
    "Official fees of the offices listed, from their published fee schedules",
  );
  await expect(page.locator("#version-advanced .mode-description")).toHaveText(
    "Personalize your situation, including eligible reductions and extra fees",
  );
});

test("choosing the EPO requests unitary effect; the visitor can turn it off and it stays off", async ({ page }) => {
  await page.goto("/");
  const unitary = page.locator("#up-requested");
  await page.locator("#office-EP").check();
  await expect(unitary).toBeChecked();
  await unitary.uncheck();
  await page.locator("#office-US").check();
  await expect(unitary).not.toBeChecked();
  await page.reload();
  await expect(page.locator("#office-EP")).toBeChecked();
  await expect(unitary).not.toBeChecked();
  await page.locator("#office-EP").uncheck();
  await page.locator("#office-EP").check();
  await expect(unitary).toBeChecked();
});

test("with several offices filed directly, a note says when the others file", async ({ page }) => {
  await page.goto("/");
  await page.locator("#office-US").check();
  await page.locator("#route").selectOption("direct");
  await expect(page.locator("#first-office")).toBeVisible();
  await expect(page.locator("#first-office-hint")).toHaveCount(0);
  await page.locator("#office-CN").check();
  await expect(page.locator("#first-office-hint")).toContainText("last day of the 12-month priority period");
  await expect(page.locator("#first-office")).toHaveAttribute("aria-describedby", "first-office-hint");
});

test("only the five largest offices are listed; the others come by search and stay once chosen", async ({ page }) => {
  await page.goto("/");
  const listed = () => page.locator(".office-choice:visible input").evaluateAll((inputs) => inputs.map((input) => input.id.slice("office-".length)).sort());
  const five = ["CN", "EP", "JP", "KR", "US"];
  for (const version of ["simple", "advanced"]) {
    await page.locator(`#version-${version}`).click();
    expect(await listed()).toEqual(five);
    await expect(page.locator("#more-offices")).toContainText("more offices: search by country name or code");
  }
  await page.locator("#office-filter").fill("austral");
  expect(await listed()).toEqual(["AU"]);
  await expect(page.locator("#more-offices")).toBeHidden();
  await page.locator("#office-AU").check();
  await page.locator("#office-filter").fill("");
  expect(await listed()).toEqual(["AU", ...five]);
  await page.reload();
  await expect(page.locator("#office-AU")).toBeChecked();
  expect(await listed()).toEqual(["AU", ...five]);
});

test("fee reductions and the costs left out are in Advanced only; no included/excluded panel in either", async ({ page }) => {
  await page.goto("/");
  await page.locator("#office-US").check();
  await expect(page.locator('#results [data-panel="fees"]')).toHaveCount(1);
  await expect(page.locator('#results [data-panel="reductions"], #results [data-panel="coverage"], #results .fee-reductions, #results .included-costs')).toHaveCount(0);
  await expect(page.locator("#results .scenario-details .later-years")).toBeVisible();
  await expect(page.locator("#results .left-out")).toHaveCount(0);
  await page.locator("#version-advanced").click();
  await expect(page.locator('#results [data-panel="reductions"]')).toHaveCount(1);
  await expect(page.locator('#results [data-panel="coverage"], #results .included-costs')).toHaveCount(0);
  const note = page.locator('#results [data-panel="fees"] + .left-out');
  await expect(note).toBeVisible();
  await expect(note).toHaveText(
    "Attorney and agent fees are not in this total. You can add them on the left, but the estimate is incomplete: not every office has published prices. " +
      "Not considered in the calculation: translation costs, late fees, office action costs, bank and payment charges, and currency conversion costs.",
  );
  await page.locator("#toggle-attorney-and-agent-fees").click();
  await page.locator("#attorney-on").check();
  const leftOut = "Not considered in the calculation: translation costs, late fees, office action costs beyond one reply, bank and payment charges, and currency conversion costs.";
  // the United States has a published price for every step; Peru for none
  await expect(note).toHaveText(`Attorney and agent fees are an estimate, shown apart from the official fees. ${leftOut}`);
  await page.locator("#office-filter").fill("Peru");
  await page.locator("#office-PE").check();
  await expect(note).toHaveText(`Attorney and agent fees are incomplete: some work has no published price. ${leftOut}`);
});

test("Basic opens every section, Advanced only the offices; a section folded by hand stays folded", async ({ page }) => {
  await page.goto("/");
  const open = () => page.locator(".section-toggle[aria-expanded=true]").count();
  await expect(page.locator("#display-currency")).toBeVisible(); // form drawn, the last section open
  const all = await page.locator(".section-toggle").count();
  expect(await open()).toBe(all);
  await page.locator("#toggle-route").click();
  await page.locator("#office-US").check();
  await expect(page.locator("#route")).toBeHidden();
  await page.locator("#version-advanced").click();
  expect(await open()).toBe(1);
  await page.locator("#version-simple").click();
  expect(await open()).toBe(all);
});

test("Basic opens the groups in the results, Advanced keeps them folded; one closed by hand stays closed", async ({ page }) => {
  await page.goto("/");
  await page.locator("#office-US").check();
  const details = page.locator("#results .scenario-details");
  const figures = page.locator("#results .country-figures");
  const fees = page.locator('#results [data-panel="fees"]');
  for (const group of [details, figures, fees]) await expect(group).toHaveAttribute("open", "");
  expect(await figures.locator(".table-scroll").evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(1); // no column cut off
  await figures.locator("> summary").click();
  await page.locator("#office-CN").check();
  await expect(page.locator('#results .country-bars li[data-office="CN"]')).toBeVisible();
  await expect(figures).not.toHaveAttribute("open", "");
  await expect(fees).toHaveAttribute("open", "");
  await page.locator("#version-advanced").click();
  for (const group of [details, figures, fees]) await expect(group).not.toHaveAttribute("open", "");
  await page.locator("#version-simple").click();
  for (const group of [details, figures, fees]) await expect(group).toHaveAttribute("open", "");
});

test("Advanced asks in order: route with filing details, offices, applicants, size, renewals, agent fees", async ({ page }) => {
  await page.goto("/");
  await page.locator("#office-US").check();
  await page.locator("#version-advanced").click();
  await expect(page.locator("#toggle-applicants")).toBeVisible();
  const ids = await page.locator(".section-toggle").evaluateAll((buttons) => buttons.map((button) => button.id.slice("toggle-".length)));
  const asked = ["route", "national-fees", "applicants", "application-size", "calculation", "attorney-and-agent-fees"];
  expect(ids.filter((id) => asked.includes(id))).toEqual(asked);
  await expect(page.locator("#toggle-national-fees")).toContainText("1 selected");
  await expect(page.locator("#toggle-national-fees")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#toggle-route")).toContainText("Filing route");
  await page.locator("#toggle-route").click();
  const details = page.locator('.option-fold[data-fold="filing-details"]');
  await expect(details).not.toHaveAttribute("open", "");
  await details.locator("> summary").click();
  await expect(page.locator("#priority-date")).toBeVisible();
});

test("who pays less: shown at once for one office, one line per office for several", async ({ page }) => {
  await page.goto("/");
  await page.locator("#version-advanced").click();
  await page.locator("#office-US").check();
  const fold = (code: string) => page.locator(`.option-fold[data-fold="reduction-${code}"]`);
  await expect(fold("US")).toContainText("Small entity:");
  await expect(fold("US")).toHaveAttribute("open", "");
  await expect(fold("US").locator("> summary")).toContainText("up to 80% off");
  await page.locator("#office-JP").check();
  await expect(fold("US")).toHaveAttribute("open", "");
  await expect(fold("JP")).not.toHaveAttribute("open", "");
  await page.locator("#reduction-answer").click();
  await expect(page.locator("#toggle-applicants")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#applicant-0-kind")).toBeFocused();
});

test("size at one office: each office folds on its own, stays as left, and says when it was changed", async ({ page }) => {
  await page.goto("/");
  await page.locator("#office-US").check();
  await page.locator("#office-CN").check();
  await page.locator("#version-advanced").click();
  await page.locator("#toggle-application-size").click();
  await page.locator('.option-fold[data-fold="size-by-office"] > summary').click();
  const fold = (code: string) => page.locator(`.office-fold[data-office="${code}"]`);
  await expect(page.locator(".office-fold")).toHaveCount(2);
  await expect(page.locator(".office-fold[open]")).toHaveCount(0);
  await fold("CN").locator("> summary").click();
  await page.locator("#override-CN-grant_after_months").fill("20");
  await expect(fold("CN").locator("> summary")).toContainText("Changed");
  await page.locator("#override-CN-counts-claims_total").fill("12");
  await page.locator("#override-CN-counts-claims_total").press("Tab"); // redraws the form
  await expect(fold("CN")).toHaveAttribute("open", "");
  await expect(fold("US")).not.toHaveAttribute("open", "");
  await expect(fold("US").locator("> summary")).not.toContainText("Changed");
  await page.reload();
  await expect(fold("CN").locator("> summary")).toContainText("Changed");
});
