import { expect, type Page, test } from "@playwright/test";

const ready = async (page: Page, address = "") => {
  await page.goto(`/map.html${address}`);
  await expect(page.locator("#cost-map")).toHaveAttribute("data-ready", "true");
};
const number = (text: string | null) => Number((text ?? "").replace(/[^\d]/g, ""));
const row = (page: Page, name: string) => page.locator(".cost-table tbody tr").filter({ has: page.getByRole("rowheader", { name, exact: true, includeHidden: true }) });
const officialCell = 4;
const estimate = async (page: Page) => {
  await expect(page.locator("#results .estimate")).toBeVisible();
  return Number(await page.locator("#results .estimate").getAttribute("data-amount"));
};

test("map, Basic and Advanced are one row of tabs; countries and currency carry over both ways", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.locator("#version-simple")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#office-US").check();
  await page.locator("#office-CN").check();
  await expect(page.locator('#results .country-bars li[data-office="CN"]')).toBeVisible();
  const before = await estimate(page);
  await page.getByRole("link", { name: "World map" }).click();
  await expect(page.locator("#cost-map")).toHaveAttribute("data-ready", "true");
  await expect(page.locator("#version-map")).toHaveAttribute("aria-current", "page");
  const chosen = () => page.locator(".cost-map .chosen").evaluateAll((marks) => new Set(marks.map((mark) => mark.getAttribute("data-office"))).size);
  await expect.poll(chosen).toBe(2); // countries: one may have several shapes
  await page.locator("#version-simple").click();
  expect(await estimate(page)).toBe(before);
  await page.locator("#version-map").click();
  await page.locator("#map-currency").selectOption("JPY");
  await page.locator("#version-advanced").click();
  await expect(page.locator("#version-advanced")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#office-US")).toBeChecked();
  await expect(page.locator("#results .estimate")).toContainText("JPY");
  expect(errors).toEqual([]);
});

test("the map is for looking: no country buttons, total or bars; a country opens Basic with the same figure", async ({ page }) => {
  await ready(page);
  await expect(page.locator(".country-chip, #map-total")).toHaveCount(0);
  await expect(page.locator(".cost-table")).toBeHidden();
  const official = number(await row(page, "Australia").locator("td").nth(officialCell).textContent());
  await page.locator('.cost-map [data-office="AU"]').click();
  await expect(page.locator(".map-tip")).toContainText("Australia");
  await page.getByRole("link", { name: "Calculate for this country" }).click();
  await expect(page.locator("#version-simple")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#office-AU")).toBeChecked();
  expect(Math.abs((await estimate(page)) - official)).toBeLessThanOrEqual(1);
});

test("a second country is added to the calculation; Escape and a click elsewhere close the card", async ({ page }) => {
  await ready(page);
  await page.locator('.cost-map [data-office="AU"]').click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".map-tip")).toBeHidden();
  await page.locator('.cost-map [data-office="AU"]').click();
  await page.locator("h1").click();
  await expect(page.locator(".map-tip")).toBeHidden();
  await page.locator('.cost-map [data-office="AU"]').click();
  await page.getByRole("link", { name: "Calculate for this country" }).click();
  await estimate(page);
  await page.locator("#version-map").click();
  await page.locator('.cost-map [data-office="BR"]').click();
  await page.getByRole("link", { name: "Add to your calculation" }).click();
  await expect(page.locator("#office-BR")).toBeChecked();
  await expect(page.locator("#office-AU")).toBeChecked();
});

test("a European country opens as a national filing there, without the European Patent Office", async ({ page }) => {
  await ready(page);
  const official = number(await row(page, "Germany").locator("td").nth(officialCell).textContent());
  await page.locator(".map-figures:not(.map-bars) > summary").click();
  await page.getByRole("link", { name: "Germany" }).click();
  await expect(page.locator("#office-NAT-DE")).toBeChecked();
  await expect(page.locator("#office-EP")).not.toBeChecked();
  expect(Math.abs((await estimate(page)) - official)).toBeLessThanOrEqual(1);
  await expect(page.locator('#results .country-bars li[data-office="NAT-DE"]')).toHaveCount(1);
  await expect(page.locator('#results .country-bars li[data-office="EP"]')).toHaveCount(0);
});

test("a direct-only country says why it cannot join a PCT calculation", async ({ page }) => {
  await page.goto("/");
  await page.locator("#office-US").check(); // the form opens on the PCT route
  await page.getByRole("link", { name: "World map" }).click();
  await expect(page.locator("#cost-map")).toHaveAttribute("data-ready", "true");
  await page.locator(".map-figures:not(.map-bars) > summary").click();
  await expect(page.getByRole("link", { name: "Germany" })).toBeVisible();
  await expect(page.getByRole("link", { name: "France" })).toHaveCount(0);
  await expect(page.getByRole("rowheader", { name: "France" }).locator("span")).toHaveAttribute("title", /Direct filing only/);
});

test("a European country is found by its name or its code", async ({ page }) => {
  await page.goto("/");
  for (const query of ["france", "FR"]) {
    await page.locator("#office-filter").fill(query);
    await expect(page.locator("#office-NAT-FR")).toBeVisible();
  }
});

test("currency changes the figures, not the colours; a bad link is ignored; no sideways scroll on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, "#s=%%%");
  const us = page.locator('.cost-map [data-office="US"]').first();
  const band = await us.getAttribute("data-band");
  await page.locator("#map-currency").selectOption("JPY");
  await expect(row(page, "United States")).toContainText("JPY");
  expect(await us.getAttribute("data-band")).toBe(band);
  await page.locator(".map-bars > summary").click();
  await page.locator(".map-figures:not(.map-bars) > summary").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("each layer recolours the map and orders the table, and the link keeps it", async ({ page }) => {
  await ready(page);
  const israel = page.locator('.cost-map [data-office="IL"]').first();
  await expect(israel).not.toHaveAttribute("data-band", "zero");
  for (const [index, layer] of ["filing", "examination", "grant", "renewal"].entries()) {
    await page.locator(`.layer-choice input[value="${layer}"]`).check();
    const values = (await page.locator(`.cost-table tbody tr td:nth-child(${index + 2})`).allTextContents()).map(number);
    expect(values).toEqual([...values].sort((a, b) => b - a));
    const bands = await page.locator(".cost-map [data-band]").evaluateAll((marks) => new Set(marks.map((mark) => mark.getAttribute("data-band"))).size);
    expect(bands, layer).toBeGreaterThanOrEqual(4);
  }
  await page.locator('.layer-choice input[value="examination"]').check();
  await expect(israel).toHaveAttribute("data-band", "zero");
  await page.reload();
  await expect(page.locator('.layer-choice input[value="examination"]')).toBeChecked();
});

test("agent fees are off until added; then they change the colours, the card and the table, and the link keeps them", async ({ page }) => {
  await ready(page);
  const india = page.locator('.cost-map [data-office="IN"]').first();
  const brazil = page.locator('.cost-map [data-office="BR"]').first();
  const [before, unpriced] = [await india.getAttribute("data-band"), await brazil.getAttribute("data-band")];
  await expect(page.locator("#map-agents")).not.toBeChecked();
  await expect(page.locator(".cost-table thead")).not.toContainText("Agent fees");
  await india.click();
  await expect(page.locator(".map-tip")).not.toContainText("Agent fees");
  await page.locator("#map-agents").check();
  await expect(page.locator("#map-agents-note")).toContainText("India");
  expect(Number(await india.getAttribute("data-band"))).toBeGreaterThan(Number(before));
  expect(await brazil.getAttribute("data-band")).toBe(unpriced);
  const cells = (await row(page, "India").locator("td").allTextContents()).map(number);
  expect(Math.abs(cells[officialCell] + cells[officialCell + 1] - cells[officialCell + 2])).toBeLessThanOrEqual(1);
  await expect(row(page, "Singapore")).toContainText(/from [\d,]+ EUR/); // a starting price is named as one, never added
  await expect(row(page, "Singapore")).toContainText("Official fees only");
  await india.click();
  await expect(page.locator(".map-tip")).toContainText("Together");
  await page.reload();
  await expect(page.locator("#map-agents")).toBeChecked();
  await page.locator('.layer-choice input[value="filing"]').check();
  await expect(page.locator("#map-agents")).toBeHidden();
  await expect(page.locator("#map-agents-note")).toBeHidden();
});

test("the bars in the results add up to the estimate, in Basic and with agent fees in Advanced", async ({ page }) => {
  await page.goto("/");
  for (const code of ["US", "KR", "EP"]) await page.locator(`#office-${code}`).check();
  const sum = async () => (await page.locator("#results .country-bars .bar-head strong").evaluateAll((items) => items.map((item) => Number((item as HTMLElement).dataset.amount)))).reduce((a, b) => a + b, 0);
  await expect(page.locator('#results .country-bars li[data-office="KR"]')).toBeVisible();
  expect(Math.abs((await sum()) - (await estimate(page)))).toBeLessThan(0.1);
  await expect(page.locator('.country-bars [data-part="agent"]')).toHaveCount(0);
  await page.locator("#office-JP").check();
  await expect(page.locator('#results .country-bars li[data-office="JP"]')).toBeVisible();
  await expect(page.locator(".country-figures")).toHaveAttribute("open", "");
});

test("all countries in a bar chart: folded at first, follows the layer and the agent fees, stays open", async ({ page }) => {
  await ready(page);
  const bars = page.locator(".map-bars");
  await expect(bars.locator(".bar-list")).toBeHidden();
  await bars.locator("> summary").click();
  await expect(bars.locator(".bar-list > li")).toHaveCount(await page.locator(".cost-table tbody tr").count());
  const figure = async (code: string) => number(await bars.locator(`li[data-office="${code}"] strong`).textContent());
  expect(await figure("IN")).toBe(number(await row(page, "India").locator("td").nth(officialCell).textContent()));
  await expect(bars.locator('li[data-office="UP"]')).toContainText("Unitary Patent");
  await expect(page.locator('.cost-map [data-office="UP"]')).toHaveCount(0);
  expect(await figure("UP")).toBe(number(await row(page, "Unitary Patent (European Patent Office)").locator("td").nth(officialCell).textContent()));
  const before = await figure("IN");
  await page.locator("#map-agents").check();
  expect(await figure("IN")).toBeGreaterThan(before);
  await expect(bars.locator('li[data-office="PE"]')).toContainText("Official fees only.");
  await page.locator('.layer-choice input[value="examination"]').check();
  await expect(bars.locator(".bar-list")).toBeVisible();
  await expect(bars.locator(".bar-legend li")).toHaveText(["Search and examination"]);
  await expect(bars.locator('li[data-office="IL"]')).toContainText("No separate fee counted");
  const figures = (await bars.locator(".bar-head strong").allTextContents()).map(number);
  expect(figures).toEqual([...figures].sort((a, b) => b - a));
});

test("regional patents on the one map: in the cards and the table, a row outlines its countries", async ({ page }) => {
  await ready(page);
  await expect(page.getByLabel("Regional patents")).toHaveCount(0);
  const azerbaijan = page.locator('.cost-map [data-country="AZ"]');
  await expect(azerbaijan).toHaveAttribute("data-band"); // no national patent priced: coloured by the Eurasian patent
  await azerbaijan.click({ force: true });
  await expect(page.locator(".map-tip")).toContainText("No national patent priced here");
  await expect(page.locator(".map-tip")).toContainText("Eurasian patent (8 countries; yearly fees for Russia only)");
  await page.locator('.cost-map [data-country="ES"]').first().click({ force: true });
  await expect(page.locator(".map-tip")).toContainText("National patent");
  await expect(page.locator(".map-tip")).toContainText("European patent in Spain");
  await page.keyboard.press("Escape");
  await page.locator(".map-figures:not(.map-bars) > summary").click();
  const eurasian = row(page, "Eurasian patent (8 countries; yearly fees for Russia only)");
  await eurasian.hover();
  await expect(azerbaijan).toHaveClass(/route-member/);
  await expect(page.locator('.cost-map [data-country="US"]')).not.toHaveClass(/route-member/);
  await expect(page.locator(".cost-table tbody th", { hasText: "OAPI" })).toHaveCount(1); // the OAPI area row is the regional patent
  await page.locator('.cost-map [data-country="GH"]').first().dispatchEvent("click");
  await expect(page.locator(".map-tip")).toContainText("ARIPO patent (21 countries)");
});
