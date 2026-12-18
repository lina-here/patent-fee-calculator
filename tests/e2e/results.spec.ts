import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { encode, FORM_FIXTURE, open, RESULTS_FIXTURE } from "./helpers";

// Results fixture (tests/e2e/fixtures/results-data) layered over the form fixture. Office A (USD): reduced filing
// fee, stale search fee with a refused reduction, refund, a renewal held at today's amount, a held record and one with
// no amount in force. Office B charges GBP (no rate in the fixture). Office D is approved but has no fee file.
const LAYERS = [RESULTS_FIXTURE, FORM_FIXTURE];
// Office A with renewal years 2 to 6, all due within the window: 100 USD in years 2 to 4, 150 USD in years 5 and 6.
const RENEWAL_FIXTURE = path.resolve("tests/e2e/fixtures/renewal-data");
const RENEWAL_LAYERS = [RENEWAL_FIXTURE, ...LAYERS];
const TODAY = "2026-12-11";

type Example = {
  today: string;
  scenario: Record<string, unknown>;
  expected: { total_by_currency: Record<string, number> };
};
const EXAMPLES = JSON.parse(readFileSync(path.join(RESULTS_FIXTURE, "examples/XA.json"), "utf-8")) as Example[];
const BASE = EXAMPLES[0].scenario;

// The examples' totals take their applicants and counts: shown in the advanced version.
async function show(page: Page, scenario: Record<string, unknown>, today = TODAY, layers = LAYERS): Promise<void> {
  await page.clock.setFixedTime(new Date(`${today}T12:00:00`));
  await open(page, encode({ version: "advanced", ...scenario }), layers);
  await expect(page.locator("#results .results-totals")).toBeVisible();
}

// Per currency: the Total row of the totals box.
async function totalsBox(page: Page): Promise<Record<string, number>> {
  const cells = page.locator("#results .results-totals tr.office-total .total-part");
  const totals: Record<string, number> = {};
  for (const cell of await cells.all()) totals[(await cell.getAttribute("data-currency"))!] = Number(await cell.getAttribute("data-amount"));
  return totals;
}

const feeRow = (page: Page, office: string, fee: string) =>
  page.locator(`#results section[data-office="${office}"] tr[data-fee="${fee}"]`);

test.describe("results", () => {
  test("not covered office: named, Guide link, never in totals", async ({ page }) => {
    await show(page, { ...BASE, offices: ["XA", "XD"] });
    const notCovered = page.locator("#results .results-not-covered");
    await expect(notCovered.getByRole("heading")).toHaveText("Not covered yet");
    await expect(notCovered).toContainText("These are not in the totals.");
    const link = notCovered.getByRole("link", { name: /Office D/ });
    await expect(link).toHaveAttribute("href", "https://guide.example.org/xd");
    await expect(notCovered).not.toContainText(/\bXD\b/);
    await expect(page.locator('#results section[data-office="XD"]')).toHaveCount(0);
    expect(await totalsBox(page)).toEqual({ USD: 1750 });
  });

  for (const example of EXAMPLES) {
    test(`totals equal fixture example: ${JSON.stringify(example.expected.total_by_currency)}`, async ({ page }) => {
      await show(page, example.scenario, example.today);
      expect(await totalsBox(page)).toEqual(example.expected.total_by_currency);
    });
  }

  test("Fees by office: one row per chosen office, then the Total", async ({ page }) => {
    await show(page, { ...BASE, offices: ["XA", "XB"] });
    const table = page.locator("#results .results-totals table.offices-table");
    await expect(table.locator("caption")).toHaveText("Fees by office");
    await expect(table.locator("thead th")).toHaveText(["Office", "Total", "About EUR"]);
    await expect(table.locator("tbody tr.office-row th")).toHaveText(["Office A", "Office B"]);
    await expect(table.locator("tbody tr").last()).toHaveClass("office-total");
    await expect(table.locator("tr.office-total th")).toHaveText("Total");
    await expect(table.locator("tr.office-total .total-part[data-currency='USD']")).toHaveText("1,750 USD");
  });

  test("one total column per currency; one estimate line with rate date; notes under the totals", async ({ page }) => {
    await show(page, BASE);
    const box = page.locator("#results .results-totals");
    const offices = box.locator("table.offices-table");
    await expect(offices.locator("thead th")).toHaveText(["Office", "Total", "About EUR"]);
    await expect(offices.locator("tr.office-row th")).toHaveText(["Office A"]);
    await expect(offices.locator("tr.office-row td.estimate-cell")).toHaveCount(await offices.locator("tr.office-row").count());
    await expect(offices.locator("tbody tr").last()).toHaveClass("office-total");
    await expect(box.locator("tr.office-total th")).toHaveText("Total");
    await expect(box.locator("tr.office-total .total-part[data-currency='USD']")).toHaveText("1,750 USD");
    await expect(box.locator("tr.office-total th")).toHaveCSS("font-weight", "700");
    await expect(box.locator("tr.office-total .total-part[data-currency='USD']")).toHaveCSS("font-weight", "700");
    await expect(box.locator(".estimate")).toHaveText(/^About [\d,.]+ EUR at ECB rates of 2026-12-01\.$/);
    await expect(box.locator(".partial-note")).toHaveCount(0);
    await expect(box.locator(".included-costs")).toBeVisible();
    await expect(box.locator(".later-years")).toHaveText("Amounts for later years assume today's published fees.");
    await expect(page.locator("#results")).not.toContainText(/within 24 months|projected/i);
  });

  test("totals list fees by office only: no By category table, a note points to the lists and the CSV", async ({ page }) => {
    await show(page, BASE);
    const box = page.locator("#results .results-totals");
    await expect(page.locator("table.totals-table")).toHaveCount(0);
    await expect(box.locator("tr.fee-item")).toHaveCount(0);
    await expect(box.locator("table.offices-table tr.office-total")).toBeVisible();
    await expect(box.locator("p.totals-detail-note")).toHaveText(
      "Every fee, with its official name and source, is listed by office below and in the CSV download, which opens in Excel.",
    );
    await expect(page.locator("#download-csv")).toHaveText("Download CSV (opens in Excel)");
  });

  test("partial note when a rate is missing", async ({ page }) => {
    await show(page, { ...BASE, offices: ["XA", "XB"] });
    const box = page.locator("#results .results-totals");
    await expect(box.locator(".partial-note")).toHaveText(
      "Partial: GBP has no exchange rate and is left out of this estimate.",
    );
    expect(await totalsBox(page)).toEqual({ GBP: 300, USD: 1750 });
    // offices x currencies: a currency without lines for an office is a dash; no rate -> no estimate for GBP-only rows
    const offices = box.locator("table.offices-table");
    await expect(offices.locator("thead th")).toHaveText(["Office", "Total", "About EUR"]);
    const rowAmount = (office: string, currency: string) =>
      offices.locator(`tr.office-row[data-office="${office}"] .total-part[data-currency="${currency}"]`);
    await expect(rowAmount("XA", "USD")).toHaveText("1,750 USD");
    await expect(rowAmount("XB", "GBP")).toHaveText("300 GBP");
    // no filler dashes; Office B has no rate, so its estimate cell is empty
    await expect(offices.locator("td", { hasText: /^-$/ })).toHaveCount(0);
    await expect(offices.locator('tr.office-row[data-office="XB"] td')).toHaveText(["300 GBP", ""]);
  });

  test("no due-date column and no timeline; fee rows sum to the totals", async ({ page }) => {
    await show(page, { ...BASE, offices: ["XA", "XB"] });
    await expect(page.locator("#results .timeline-table")).toHaveCount(0);
    await expect(page.locator("#results")).not.toContainText("Cost by year");
    for (const table of await page.locator("#results table.fee-table").all()) {
      await expect(table.locator(":scope > thead th")).toHaveText(["Fee", "Amount", "Reduction", "Source"]);
    }
    const sums: Record<string, number> = {};
    for (const cell of await page.locator("#results tr[data-fee] td[data-amount]").all()) {
      const currency = (await cell.getAttribute("data-currency"))!;
      sums[currency] = (sums[currency] ?? 0) + Number(await cell.getAttribute("data-amount"));
    }
    expect(sums).toEqual(await totalsBox(page));
  });

  test("lines under stage headings; renewal fees as one summary row with each year behind a disclosure", async ({ page }) => {
    await show(page, BASE);
    const office = page.locator('#results section[data-office="XA"]');
    await expect(office.locator("table.fee-table:not(.renewal-years) > tbody > tr.stage-heading")).toHaveText([
      "Filing",
      "Search",
      "Renewal fees",
    ]);
    const summary = office.locator("tr.renewal-summary");
    await expect(summary.locator("th")).toHaveText("Renewal fees (1 payment)");
    await expect(summary.locator("td.amount")).toHaveText("800 USD");
    await expect(office.locator("tr.stage-heading th").first()).toHaveAttribute("scope", "rowgroup");
    const disclosure = office.locator("details.renewal-details");
    await expect(disclosure.locator("table.renewal-years > caption")).toHaveText("Renewal fees by year, Office A");
    await expect(disclosure).not.toHaveAttribute("open", "");
    await expect(feeRow(page, "XA", "renewal_4")).toBeHidden();
    await disclosure.locator("> summary").click();
    await expect(feeRow(page, "XA", "renewal_4")).toBeVisible();
    await expect(feeRow(page, "XA", "renewal_4")).toContainText("800 USD");
  });

  test("unchecking Include renewal fees removes the renewal lines and lowers the total", async ({ page }) => {
    await show(page, BASE);
    await expect(page.getByLabel("Renewal fees for 7 years", { exact: true })).toHaveValue("7");
    await page.getByLabel("Include renewal fees").uncheck();
    await expect(page.locator("#years")).toHaveCount(0);
    await expect(page.locator('#results section[data-office="XA"] tr.renewal-summary')).toHaveCount(0);
    await expect(feeRow(page, "XA", "renewal_4")).toHaveCount(0);
    await expect.poll(() => totalsBox(page)).toEqual({ USD: 950 });
    // offices table: the office row adds up to the Total
    const rows = await page.locator("#results .results-totals tr.office-row .total-part[data-currency='USD']").evaluateAll((cells) => cells.map((cell) => Number((cell as HTMLElement).dataset.amount)));
    expect(rows.reduce((sum, amount) => sum + amount, 0)).toBe(950);
    await page.getByLabel("Include renewal fees").check();
    await expect(page.locator("#years")).toHaveValue("7");
    await expect.poll(() => totalsBox(page)).toEqual({ USD: 1750 });
  });

  test("office sections in scenario order, lines in stage order with sources", async ({ page }) => {
    await show(page, { ...BASE, offices: ["XB", "XA"] });
    await expect(page.locator("#results section[data-office] > h3")).toHaveText(["Office B", "Office A"]);
    await expect(page.locator('#results section[data-office="XA"] tr[data-fee]')).toHaveCount(4);
    const filing = feeRow(page, "XA", "filing");
    await expect(filing).toContainText("Filing fee (basic)");
    await expect(filing).toContainText("200 USD");
    await expect(filing).toContainText("Half fee for applicants with fewer than 500 employees");
    await expect(filing.locator("td.source > a")).toHaveText("Official source");
    await expect(filing).not.toContainText("2026-12-01");
    await expect(feeRow(page, "XA", "renewal_4")).toContainText("At today's amount");
  });

  test("source cell: one 'Official source' link; citation and other sources behind disclosures", async ({ page }) => {
    await show(page, BASE);
    const source = feeRow(page, "XA", "filing").locator("td.source");
    const link = source.locator("> a");
    await expect(link).toHaveText("Official source");
    await expect(link).toHaveAccessibleName(/^Official source, .+/); // each row's link tells its fee apart
    await expect(link).toHaveAttribute("href", /^https?:/);
    const citation = source.locator("details.source-citation");
    await expect(citation.locator("summary")).toHaveText("Citation");
    await expect(citation).not.toHaveAttribute("open", "");
    await expect(citation).toContainText("Fee schedule, item 1 (filing)");
    const others = source.locator("details.source-others");
    await expect(others.locator("summary")).toHaveText(/^Other sources \(\d+\)$/);
    await others.locator("summary").click();
    await expect(others.locator("li a").first()).toBeVisible();
    await expect(source).not.toContainText("More sources");
  });

  test("credit shown as a deduction", async ({ page }) => {
    await show(page, BASE);
    const refund = feeRow(page, "XA", "search_refund");
    await expect(refund).toContainText("- 250 USD");
    await expect(refund).toContainText("Refund or offset");
  });

  test("refused reduction shows its reason", async ({ page }) => {
    await show(page, BASE);
    await expect(feeRow(page, "XA", "search")).toContainText("Not applied: Lab does not qualify");
  });

  test("stale line says it may be out of date", async ({ page }) => {
    await show(page, BASE);
    await expect(feeRow(page, "XA", "search")).toContainText("May be out of date (checked 2026-09-01)");
    await expect(feeRow(page, "XA", "filing")).not.toContainText("May be out of date");
  });

  test("held and missing amounts noted under the office", async ({ page }) => {
    await show(page, BASE);
    const notes = page.locator('#results section[data-office="XA"] .office-notes');
    await expect(notes.locator("li")).toHaveText([
      "Claims fee: left out of the totals (not confirmed for this scenario).",
      "Publication fee: no published amount, left out of the totals.",
    ]);
  });

  test("assumptions per office: closed by default, the summary opens them", async ({ page }) => {
    await show(page, { ...BASE, offices: ["XA", "XB"] });
    const officeA = page.locator('#results section[data-office="XA"] details.assumptions');
    await expect(officeA).not.toHaveAttribute("open", "");
    await expect(officeA.getByText("Grant is assumed 36 months after filing.")).toBeHidden();
    await expect(officeA.locator("summary")).toHaveText("Information for Office A");
    await officeA.locator("summary").click();
    await expect(officeA).toHaveAttribute("open", "");
    await expect(officeA).toContainText("Grant is assumed 36 months after filing.");
    await expect(officeA).toContainText("Renewals are paid on the due date.");
    await expect(page.locator('#results section[data-office="XB"] details.assumptions summary')).toHaveText(
      "Information for Office B",
    );
  });

  test("390px wide: no horizontal page scroll", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await show(page, { ...BASE, offices: ["XA", "XB", "XD"] });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  for (const width of [320, 390]) {
    test(`${width}px wide: fee rows stacked, nothing in the results wider than the screen or clipped`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await show(page, { ...BASE, offices: ["XA", "XB"] });
      await page.locator('#results section[data-office="XA"] details.renewal-details > summary').click();
      const wide = await page.evaluate(() => {
        const viewport = document.documentElement.clientWidth;
        const boxes = [...document.querySelectorAll<HTMLElement>("#results table, #results .table-scroll, #results tr, #results td, #results th")];
        return boxes
          .filter((box) => box.getClientRects().length > 0)
          .filter((box) => !box.closest(".country-figures")) // folded comparison table: scrolls in its own box
          .filter((box) => (box.closest("thead")?.getBoundingClientRect().width ?? 2) > 1) // column headings: visually hidden on phones
          .filter((box) => box.getBoundingClientRect().right > viewport + 0.5 || box.scrollWidth > box.clientWidth + 1)
          .map((box) => `${box.tagName}.${box.className} ${Math.round(box.getBoundingClientRect().right)}/${box.scrollWidth}`);
      });
      expect(wide).toEqual([]);
      await page.locator(".country-figures > summary").click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const filing = feeRow(page, "XA", "filing");
      const name = filing.locator('th[scope="row"]');
      const amount = filing.locator("td.amount");
      await filing.scrollIntoViewIfNeeded();
      await expect(name).toBeInViewport({ ratio: 1 }); // whole cell on screen: nothing clipped at the right
      await expect(amount).toBeInViewport({ ratio: 1 });
      const [nameBox, amountBox] = [await name.boundingBox(), await amount.boundingBox()];
      expect(Math.abs(nameBox!.y - amountBox!.y)).toBeLessThan(2); // one line: name, then amount on the right
      expect(amountBox!.x).toBeGreaterThan(nameBox!.x);
      await expect(page.locator("#results td.date")).toHaveCount(0);
      await expect(filing.locator("td.source")).toBeVisible();
      await expect(page.locator('#results section[data-office="XA"] tr.stage-heading').first()).toBeVisible();
    });
  }

  test("wide screen: fee tables keep their column layout", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await show(page, BASE);
    const display = await feeRow(page, "XA", "filing").evaluate((row) => getComputedStyle(row).display);
    expect(display).toBe("table-row");
    await expect(feeRow(page, "XA", "filing").locator(":scope > *")).toHaveCount(4);
    await expect(page.locator("#results tr.renewal-summary > *")).toHaveCount(4);
  });

  test("unanswered applicant questions appear under Applicants until answered", async ({ page }) => {
    const unanswered = { ...BASE, applicants: [{ name: "Lab", kind: "company", nationality: "US", residence: "US" }] };
    await show(page, unanswered);
    const note = page.locator("#applicants > legend + .applicant-questions");
    await expect(note).toBeVisible();
    await expect(note).toContainText(
      "Some reductions depend on the applicants. Answer these questions to see whether they apply: company size.",
    );
    await expect(page.locator("#results .applicant-questions")).toHaveCount(0);
    await expect(feeRow(page, "XA", "filing")).not.toContainText("answer");
    for (const cell of await page.locator("#results td.reduction").all()) {
      await expect(cell).not.toContainText(/\b[a-z_]+\.[a-z_]+\b/); // no fact keys
    }
    // print is the audit copy: the per-line applicant answer stays there
    await page.emulateMedia({ media: "print" });
    await expect(page.locator('#print-budget section[data-office="XA"] tr[data-fee="filing"]').first()).toContainText(
      "Not applied: answer",
    );
    await page.emulateMedia({ media: "screen" });

    await page.locator("#applicant-0-size").selectOption({ label: "More than 500 employees" });
    await expect(note).toBeHidden();
    await expect(feeRow(page, "XA", "filing")).toContainText("Lab does not qualify");
  });

  test("competing reductions and fee data problems are explained", async ({ page }) => {
    await show(page, BASE);
    await expect(feeRow(page, "XA", "filing")).toContainText(
      "Not applied: a larger reduction applies (Half fee for applicants with fewer than 500 employees)",
    );
    await expect(feeRow(page, "XA", "filing")).not.toContainText("online");
    await expect(feeRow(page, "XA", "renewal_4")).toContainText("Not applied: a problem in the fee data");
    await expect(feeRow(page, "XA", "renewal_4")).not.toContainText("EUR");
  });

  test("competing reduction quoted by its first sentence", async ({ page }) => {
    await show(page, BASE);
    await expect(feeRow(page, "XA", "filing")).not.toContainText("Only for electronic filings");
  });

  test("tables named by captions; fee name is the row header", async ({ page }) => {
    await show(page, { ...BASE, offices: ["XA", "XB"] });
    await expect(page.locator("#results table.offices-table caption")).toHaveText("Fees by office");
    await expect(page.locator('#results section[data-office="XA"] table.fee-table:not(.renewal-years) > caption')).toHaveText("Fees for Office A");
    await expect(feeRow(page, "XA", "search").locator('th[scope="row"]')).toContainText("Search fee");
    const align = await page
      .locator('#results section[data-office="XA"] table.fee-table:not(.renewal-years) > thead th.amount')
      .evaluate((th) => getComputedStyle(th).textAlign);
    expect(align).toBe("right");
  });

  test("no estimate when no currency has an exchange rate", async ({ page }) => {
    await show(page, { ...BASE, offices: ["XB"] });
    const box = page.locator("#results .results-totals");
    await expect(box.locator("table.offices-table tr.office-row .total-part")).toHaveText(["300 GBP"]);
    await expect(box.locator(".estimate")).toHaveText("No estimate: none of these currencies has an exchange rate.");
    await expect(box.locator(".partial-note")).toHaveCount(0);
    await expect(box).not.toContainText("0 EUR");
  });
});

// Validation fixture layer (tests/e2e/fixtures/validation-data): State D's fee file with a validation fee due at grant
// and renewals after grant; no timing of its own. Direct route, EP filed 2028-01-15 (priority 2027-01-15 + 12 months);
// EP fixture timing: examination request 36 months from priority (2030-01-15), grant 36 months later: 2033-01-15.
const VALIDATION_FIXTURE = path.resolve("tests/e2e/fixtures/validation-data");

test.describe("validation states", () => {
  test("a covered state's lines take EP's grant date, with its translation note; uncovered states not selectable", async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
    await open(page, encode({ ...BASE, offices: ["XA", "EP"], ep_states: ["DE"] }), [VALIDATION_FIXTURE, ...LAYERS]);
    await expect(page.getByLabel("State D", { exact: true })).toBeChecked();
    await expect(page.locator("#ep-state-FR")).toHaveCount(0);
    await expect(page.locator("#ep-state-not-covered").getByRole("link", { name: "State F" })).toBeVisible();

    const state = page.locator('#results section[data-office="DE"]');
    // dates not shown (engine keeps them; unit tests check them): year 6 starts on grant day, before grant -> no line
    await expect(feeRow(page, "DE", "validation")).toContainText("90 EUR");
    await expect(feeRow(page, "DE", "renewal_7")).toHaveCount(1);
    await expect(feeRow(page, "DE", "renewal_6")).toHaveCount(0);
    await expect(state.locator("tr.renewal-summary th")).toHaveText("Renewal fees, year 7");
    await expect(state.locator(".translation-notes li")).toHaveText([
      "Translation: The claims in German.",
      "Translation costs are not included.",
    ]);
  });
});

test.describe("results additions", () => {
  test("Fee reductions: office, reduction and status; applied saving exact; none without a reduction", async ({ page }) => {
    await show(page, BASE);
    const box = page.locator("#results .results-totals .fee-reductions");
    await expect(box.locator("h4")).toHaveText("Fee reductions");
    await expect(box.locator("h5")).toHaveText("Office A");
    // filing fee 400 USD, half fee for 40 employees: 200 USD saved
    const applied = box.locator("li", { hasText: "Half fee for applicants with fewer than 500 employees" });
    await expect(applied).toHaveText("Half fee for applicants with fewer than 500 employees: applied, you save 200 USD");
    await expect(applied).toHaveAttribute("data-amount", "200");
    await expect(applied).toHaveAttribute("data-state", "applied");
    // not eligible: the short reason; a larger reduction on the same fee
    await expect(box.locator("li", { hasText: "Micro reduction" })).toHaveText("Micro reduction: not applied: Lab does not qualify");
    await expect(box.locator("li", { hasText: "Online discount" })).toHaveText("Online discount: not applied: a larger reduction applies");
    // a reduction with no saving to show is left out
    await expect(box.locator("li", { hasText: "Capped renewal fee" })).toHaveCount(0);
    // the fixture has a refund line: one sentence says where it is
    await expect(box.locator("p")).toHaveText("Refunds and offsets are listed as their own fees.");
    await show(page, { ...BASE, offices: ["XB"] });
    await expect(page.locator("#results .results-totals .fee-reductions")).toHaveCount(0);
  });

  test("Fee reductions: a question left unanswered says to answer the applicant questions", async ({ page }) => {
    await show(page, { ...BASE, applicants: [{ name: "Lab", kind: "company", nationality: "US", residence: "US" }] });
    const item = page.locator("#results .results-totals .fee-reductions li", { hasText: "Half fee" });
    await expect(item).toHaveText("Half fee for applicants with fewer than 500 employees: answer the applicant questions to check");
    await expect(item).toHaveAttribute("data-state", "unanswered");
  });

  test("Fee reductions: a reduction's data name wins over its explain text", async ({ page }) => {
    await show(page, { ...BASE, applicants: [{ name: "Lab", kind: "company", nationality: "US", residence: "US", employees: 5 }] });
    // fixture XA reduction micro: name "Micro reduction"; search fee 1000 USD, 80% off
    await expect(page.locator("#results .results-totals .fee-reductions li", { hasText: "Micro reduction" })).toHaveText(
      "Micro reduction: applied, you save 800 USD",
    );
  });

  test("Fee reductions in Basic: applicant reductions are named and left to Advanced; one sentence says so", async ({ page }) => {
    await show(page, { ...BASE, version: undefined });
    const box = page.locator("#results .results-totals .fee-reductions");
    await expect(box.locator("p").first()).toHaveText("Basic shows standard fees. Switch to Advanced to check these reductions.");
    await expect(box.locator("li", { hasText: "Micro reduction" })).toHaveText("Micro reduction: Advanced checks this");
    await expect(box.locator("li", { hasText: "Half fee" })).toHaveAttribute("data-state", "advanced");
    await expect(box.locator("li[data-amount]")).toHaveCount(0); // no saving without the applicants
  });

  test("Fee reductions are in the printed calculation too", async ({ page }) => {
    await show(page, BASE);
    await expect(page.locator("#print-budget .fee-reductions li", { hasText: "Half fee" })).toHaveText(
      "Half fee for applicants with fewer than 500 employees: applied, you save 200 USD",
    );
  });

  test("Included and not included, once; no separate exclusions line", async ({ page }) => {
    await show(page, BASE);
    const box = page.locator("#results .results-totals .included-costs");
    await expect(box.locator("h4")).toHaveText(["Included", "Not included"]);
    await expect(box.locator("ul").first().locator("li")).toHaveText(["Official fees of the offices listed, from their published fee schedules"]);
    await expect(box.locator("ul").last().locator("li")).toHaveText([
      "Attorney and agent fees",
      "Translation costs",
      "Late fees",
      "Office action costs",
      "Bank and payment charges",
      "Currency conversion costs",
    ]);
    await expect(page.locator("#results .results-totals .excluded-costs")).toHaveCount(0);
  });

  test("Fees by office: three columns, one Total cell per office with a line per currency, no filler cells", async ({ page }) => {
    await show(page, { ...BASE, offices: ["XA", "XB"] });
    const table = page.locator("#results .results-totals table.offices-table");
    await expect(table.locator("thead th")).toHaveText(["Office", "Total", "About EUR"]);
    await expect(table.locator("tbody tr").first().locator("td")).toHaveCount(2);
    await expect(table.locator("td", { hasText: /^-$/ })).toHaveCount(0);
    await expect(table.locator('tr.office-row[data-office="XA"] td.total-cell .total-part')).toHaveText(["1,750 USD"]);
    await expect(table.locator('tr.office-row[data-office="XB"] td.total-cell .total-part')).toHaveText(["300 GBP"]);
    // grand total: every currency, one per line
    await expect(table.locator("tr.office-total td.total-cell .total-part")).toHaveText(["300 GBP", "1,750 USD"]);
    await expect(table.locator("tr.office-total td.total-cell .total-part").first()).toHaveAttribute("data-amount", "300");
    expect(await totalsBox(page)).toEqual({ GBP: 300, USD: 1750 });
  });

  test("phone width: the totals table does not scroll the page sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await show(page, { ...BASE, offices: ["XA", "XB"] });
    await expect(page.locator("#results .results-totals table.offices-table")).toBeVisible();
    const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
  });

  test("direct route: no phase entry note", async ({ page }) => {
    await show(page, BASE);
    await expect(page.locator("#results .offices-table .entry-note")).toHaveCount(0);
  });
});

test.describe("renewal years grouped", () => {
  const openYears = async (page: Page) => {
    await show(page, BASE, TODAY, RENEWAL_LAYERS);
    const disclosure = page.locator('#results section[data-office="XA"] details.renewal-details');
    await disclosure.locator("> summary").click();
    return disclosure.locator("table.renewal-years tbody tr");
  };

  test("equal consecutive years share one row: years A to B, each year and the run total", async ({ page }) => {
    const rows = await openYears(page);
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator("th")).toContainText("Renewal fee, years 2 to 4");
    await expect(rows.nth(0).locator("td.amount")).toHaveText(/100 USD each year\s*300 USD for 3 years/);
    await expect(rows.nth(0).locator("td.amount")).toHaveAttribute("data-amount", "300");
    // a year with a different amount starts a new row
    await expect(rows.nth(1).locator("th")).toContainText("Renewal fee, years 5 to 6");
    await expect(rows.nth(1).locator("td.amount")).toHaveText(/150 USD each year\s*300 USD for 2 years/);
    // the run totals still add up to the office's renewal summary and the Total
    await expect(page.locator('#results section[data-office="XA"] tr.renewal-summary td.amount')).toHaveText("600 USD");
    expect((await totalsBox(page)).USD).toBe(1750 - 800 + 600);
  });

  test("a merged row lists each year's citation; identical citations once", async ({ page }) => {
    const rows = await openYears(page);
    const citation = rows.nth(0).locator("details.source-citation");
    await citation.locator("> summary").click();
    await expect(citation.locator("li")).toHaveText(["Schedule, item renewal_2", "Schedule, item renewal_3", "Schedule, item renewal_4"]);
    await expect(rows.nth(1).locator("details.source-citation li")).toHaveCount(2);
  });

  test("years checked on different dates do not merge", async ({ page }) => {
    await show(page, BASE, TODAY, [path.resolve("tests/e2e/fixtures/renewal-checked-data"), ...RENEWAL_LAYERS]);
    await page.locator('#results section[data-office="XA"] details.renewal-details > summary').click();
    const rows = page.locator('#results section[data-office="XA"] table.renewal-years tbody tr');
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0).locator("th")).toContainText("Renewal fee, year 2");
    await expect(rows.nth(1).locator("th")).toContainText("Renewal fee, year 3");
    await expect(rows.nth(2).locator("th")).toContainText("Renewal fee, year 4");
  });

  test("a single year keeps its own row and name", async ({ page }) => {
    await show(page, BASE);
    await page.locator('#results section[data-office="XA"] details.renewal-details > summary').click();
    const rows = page.locator('#results section[data-office="XA"] table.renewal-years tbody tr');
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator("th")).toContainText("Renewal fee, year 4");
    await expect(rows.first().locator("td.amount")).toHaveText("800 USD");
  });
});
