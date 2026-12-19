import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { encode, FORM_FIXTURE, open, RESULTS_FIXTURE } from "./helpers";

// Compare scenarios on the results fixture (tests/e2e/fixtures/results-data, results.spec.ts): Office A alone totals
// 1,750 USD (950 before renewals, 800 renewal); adding Office B adds 300 GBP.
const LAYERS = [RESULTS_FIXTURE, FORM_FIXTURE];
const TODAY = "2026-12-11";
const WARNING = "Translation costs, the main cost of validation, are not included.";
const MAX = (JSON.parse(readFileSync(path.resolve("site/data/settings.json"), "utf-8")) as { compare_max: number }).compare_max;
const EXAMPLE = (
  JSON.parse(readFileSync(path.join(RESULTS_FIXTURE, "examples/XA.json"), "utf-8")) as { scenario: Record<string, unknown> }[]
)[0].scenario;
// The fixture example's totals take its applicant and counts: the advanced version.
const BASE = { ...EXAMPLE, version: "advanced" };
const FIRST = { ...BASE, label: "Office A" };
const WITH_B = { ...BASE, id: "with-b", label: "Offices A and B", offices: ["XA", "XB"] };
const SHORT = { ...BASE, id: "short", label: "Two years", years_budgeted: 2 };

const encodeComparison = (active: number, scenarios: unknown[]) =>
  `#c=${Buffer.from(JSON.stringify({ active, scenarios }), "utf-8").toString("base64url")}`;

async function show(page: Page, hash: string, totals = true): Promise<void> {
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
  await open(page, hash, LAYERS);
  if (totals) await expect(page.locator("#results .results-totals")).toBeVisible();
}

const tabs = (page: Page) => page.locator("#scenario-bar .scenario-tab");
const compareCell = (page: Page, row: string, currency: string, column: number) =>
  page.locator(`#compare tr[data-row="${row}"][data-currency="${currency}"] td[data-scenario="${column}"]`);

async function hashState(page: Page): Promise<{ active: number; scenarios: Record<string, unknown>[] }> {
  const hash = await page.evaluate(() => location.hash);
  expect(hash.startsWith("#c=")).toBe(true);
  return JSON.parse(Buffer.from(hash.slice("#c=".length), "base64url").toString("utf-8"));
}

test.describe("compare scenarios", () => {
  test("two scenarios: totals per column and differences against the first", async ({ page }) => {
    await show(page, encodeComparison(0, [FIRST, WITH_B]));
    const compare = page.locator("section#compare");
    await expect(compare).toBeVisible();
    await expect(compare.locator("thead th[data-scenario]")).toHaveText(["Office A", "Offices A and B"]);
    const usd = compareCell(page, "total", "USD", 0);
    await expect(usd).toHaveAttribute("data-amount", "1750");
    await expect(usd.locator(".compare-value")).toHaveText("1,750 USD");
    await expect(compareCell(page, "total", "USD", 1).locator(".compare-difference")).toHaveText("same");
    await expect(compareCell(page, "total", "GBP", 0)).toHaveAttribute("data-amount", "0");
    const gbp = compareCell(page, "total", "GBP", 1);
    await expect(gbp).toHaveAttribute("data-amount", "300");
    await expect(gbp.locator(".compare-difference")).toHaveText("+300 GBP");
    await expect(compare.locator('tr[data-row="total"][data-currency="USD"] th')).toHaveText("Total");
    await expect(compare.locator('tr[data-row="within"], tr[data-row="projected"]')).toHaveCount(0);
    await expect(compare).not.toContainText(/within 24 months|projected/i);
    await expect(compareCell(page, "stage:renewal", "USD", 0)).toHaveAttribute("data-amount", "800");
    await expect(compareCell(page, "stage:filing", "GBP", 1)).toHaveAttribute("data-amount", "300");
    await expect(compare.locator('tr[data-row="estimate"] th')).toContainText("Estimate in EUR at ECB rates of 2026-12-01");
    // Results show the active scenario only.
    await expect(page.locator('#results section[data-office="XB"]')).toHaveCount(0);
  });

  test("difference signs: plus, minus, same", async ({ page }) => {
    await show(page, encodeComparison(0, [FIRST, WITH_B, SHORT]));
    await expect(compareCell(page, "total", "GBP", 1).locator(".compare-difference")).toHaveText("+300 GBP");
    await expect(compareCell(page, "total", "USD", 2)).toHaveAttribute("data-amount", "950");
    await expect(compareCell(page, "total", "USD", 2).locator(".compare-difference")).toHaveText("-800 USD");
    await expect(compareCell(page, "total", "USD", 0).locator(".compare-difference")).toHaveCount(0);
  });

  test("one scenario: no tabs, no duplicate button; the version switch alone", async ({ page }) => {
    await show(page, encode(FIRST));
    await expect(tabs(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Duplicate/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove this scenario" })).toHaveCount(0);
    await expect(page.locator("#scenario-bar")).not.toContainText("Version");
    await expect(page.getByRole("group", { name: "Version" }).getByRole("button")).toHaveText(["Basic", "Advanced"]);
    await expect(page.locator("#version-hint")).toHaveText("Tailored to your situation, including fee reductions and extra fees.");
    await page.locator("#version-simple").click();
    await expect(page.locator("#version-hint")).toHaveText("Standard official fees for the offices you choose, the same for every applicant.");
    await expect(page.locator("section#compare")).toBeHidden();
  });

  test("a link with several scenarios: select and remove announced in the one live region", async ({ page }) => {
    await show(page, encodeComparison(1, [FIRST, WITH_B]));
    const live = await page.locator("#live-status").elementHandle();
    await tabs(page).first().click();
    await expect(page.locator("#live-status")).toHaveText("Office A shown.");
    await expect(page.locator("#scenario-bar [role=status]")).toHaveCount(0);
    await page.getByRole("button", { name: "Remove this scenario" }).click();
    await expect(page.locator("#live-status")).toHaveText(/^Office A removed\. .+ shown\.$/);
    expect(await live!.evaluate((node) => node.isConnected)).toBe(true);
  });

  test("Unitary Patent in one scenario, validations in another: translation warning", async ({ page }) => {
    const european = { ...BASE, offices: ["XA", "EP"], ep_states: [], up_requested: true, label: "Unitary" };
    const validations = { ...european, label: "Validations", up_requested: false, ep_states: ["DE"] };
    await show(page, encodeComparison(0, [european, validations]));
    await expect(page.locator("#compare .compare-warning")).toHaveText(WARNING);
    await page.getByRole("button", { name: "Validations" }).click();
    await page.getByLabel("State D", { exact: true }).uncheck();
    await expect(page.locator("#compare .compare-warning")).toHaveCount(0);
  });

  test("edit changes only the active column", async ({ page }) => {
    await show(page, encodeComparison(1, [FIRST, { ...FIRST, id: "copy", label: "Office A (copy)" }]));
    await expect(tabs(page)).toHaveText(["Office A", "Office A (copy)"]);
    await expect(tabs(page).nth(1)).toHaveAttribute("aria-pressed", "true");
    const years = page.getByLabel(/^Renewal fees for \d+ years$/);
    await years.fill("2");
    await years.press("Tab");
    await expect(compareCell(page, "total", "USD", 1)).toHaveAttribute("data-amount", "950");
    await expect(compareCell(page, "total", "USD", 0)).toHaveAttribute("data-amount", "1750");
    await expect(page.locator("#compare tr.compare-group th").first()).toHaveAttribute("scope", "rowgroup");
    await expect(page.locator("#compare thead th[data-scenario]")).toHaveText(["Office A", "Office A (copy)"]); // a link's labels still name the columns
    await tabs(page).nth(0).click();
    await expect(years).toHaveValue("7");
  });

  test("each scenario's version in the compare table; the switch sets the active one only", async ({ page }) => {
    await show(page, encodeComparison(1, [FIRST, { ...FIRST, id: "copy", label: "Office A (copy)" }]));
    await expect(page.locator("#version-advanced")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('#compare tr[data-row="version"] td')).toHaveText(["Advanced", "Advanced"]);
    expect((await hashState(page)).scenarios.map((s) => s.version)).toEqual(["advanced", "advanced"]);
    await page.locator("#version-simple").click();
    await expect(page.locator('#compare tr[data-row="version"] td')).toHaveText(["Advanced", "Basic"]);
    expect((await hashState(page)).scenarios.map((s) => s.version)).toEqual(["advanced", undefined]);
    await tabs(page).nth(0).click();
    await expect(page.locator("#version-advanced")).toHaveAttribute("aria-pressed", "true");
  });

  // Advanced fields at the defaults, so only the applicant differs between the two versions.
  const DEFAULTS = {
    counts: { claims_total: 1, claims_independent: 1, claims_multiple_dependent: 0, pages_total: 0, pages_description: 0, sheets: 0, drawings_sheets: 0, priority_claims: 1 },
    filing_format: "xml", language: "en", priority_date: TODAY, chapter2: false, overrides: {}, entry_extended: {},
  };

  test("an applicant reduction lowers the Advanced total only; no applicant answer: both totals equal", async ({ page }) => {
    const total = (column: number) => compareCell(page, "total", "USD", column);
    const answered = { ...BASE, ...DEFAULTS, label: "Answered" };
    await show(page, encodeComparison(0, [answered, { ...answered, label: "Simple", version: undefined }]));
    await expect(total(1)).toHaveAttribute("data-amount", /\d/);
    const advanced = Number(await total(0).getAttribute("data-amount"));
    const simple = Number(await total(1).getAttribute("data-amount"));
    expect(simple).toBeGreaterThan(advanced);
    // print: simple lists the office defaults, not the stored counts
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#print-budget .print-scenario").nth(1)).toContainText("Office defaults");
    await page.emulateMedia({ media: "screen" });

    const unanswered = { ...answered, label: "Unanswered", applicants: [{ kind: "company", nationality: "", residence: "" }] };
    await show(page, encodeComparison(0, [unanswered, { ...unanswered, label: "Simple", version: undefined }]));
    await expect(total(1)).toHaveAttribute("data-amount", String(simple));
    await expect(total(0)).toHaveAttribute("data-amount", String(simple));
  });

  test("not-in-the-totals notes: Chapter II without a covered IPEA is listed in Advanced and Basic", async ({ page }) => {
    const chapter2 = { ...BASE, label: "Chapter II", route: "pct", ro: "US", isa: "EP", chapter2: true, offices: ["XA"] };
    delete (chapter2 as Record<string, unknown>).ipea;
    await show(page, encodeComparison(0, [chapter2, { ...chapter2, label: "Simple", version: undefined }]));
    await expect(page.locator("#compare .compare-missing")).toHaveText([
      "Chapter II, not in the totals: International preliminary examination: no covered authority for this choice.",
      "Simple, not in the totals: International preliminary examination: no covered authority for this choice.",
    ]);
  });

  test("no fees yet: the compare table still shows each scenario's version", async ({ page }) => {
    const none = { ...BASE, route: "direct", offices: [], ro: undefined };
    await show(page, encodeComparison(0, [none, { ...none, version: undefined }]), false);
    await expect(page.locator("#compare")).toContainText("No fees to compare yet.");
    await expect(page.locator('#compare tr[data-row="version"] td')).toHaveText(["Advanced", "Basic"]);
  });

  test("remove goes back to one scenario and a #s= hash", async ({ page }) => {
    await show(page, encodeComparison(1, [FIRST, WITH_B]));
    await page.getByRole("button", { name: "Remove this scenario" }).click();
    await expect(tabs(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove this scenario" })).toHaveCount(0);
    await expect(page.locator("#version-advanced")).toBeFocused();
    await expect(page.locator("section#compare")).toBeHidden();
    await expect.poll(() => page.evaluate(() => location.hash.slice(0, "#s=".length))).toBe("#s=");
  });

  test("#c= hash round-trips: active scenario and every column", async ({ page }) => {
    await show(page, encodeComparison(1, [FIRST, SHORT]));
    await expect(page.getByLabel(/^Renewal fees for \d+ years$/)).toHaveValue("2");
    await expect(tabs(page).nth(1)).toHaveAttribute("aria-pressed", "true");
    expect(await hashState(page)).toEqual({ active: 1, scenarios: [FIRST, SHORT] });
  });

  test("old #s= hash opens as one scenario", async ({ page }) => {
    await show(page, encode(FIRST));
    await expect(tabs(page)).toHaveCount(0);
    await expect(page.getByLabel("Scenario name")).toHaveCount(0);
    await expect(page.locator("section#compare")).toBeHidden();
    await expect(page.locator("#hash-notice")).toBeHidden();
    expect(await page.evaluate(() => location.hash.slice(0, "#s=".length))).toBe("#s=");
  });

  const BAD_HASHES: [string, string][] = [
    [`more than ${MAX} scenarios`, encodeComparison(0, Array.from({ length: MAX + 1 }, () => FIRST))],
    ["a scenario out of range", encodeComparison(0, [FIRST, { ...SHORT, years_budgeted: 0 }])],
    ["active past the last scenario", encodeComparison(2, [FIRST, SHORT])],
  ];
  for (const [name, hash] of BAD_HASHES) {
    test(`comparison hash with ${name}: notice and defaults`, async ({ page }) => {
      await show(page, hash);
      await expect(page.locator("#hash-notice")).toBeVisible();
      await expect(tabs(page)).toHaveCount(0);
      await expect(page.locator("section#compare")).toBeHidden();
    });
  }

  test("390px wide: the comparison scrolls in its own box, never the page", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const long = (label: string) => ({ ...WITH_B, label });
    await show(page, encodeComparison(0, [FIRST, long("A much longer scenario name"), long("Third"), long("Fourth")]));
    await expect(page.locator("#compare .table-scroll table")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
