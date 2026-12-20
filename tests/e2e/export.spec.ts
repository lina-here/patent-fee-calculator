import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { encode, FORM_FIXTURE, open, RESULTS_FIXTURE } from "./helpers";

// Exports on the results fixture (tests/e2e/fixtures/results-data): Office A alone = USD lines (a refund among them,
// "Renewal fee, year 4" has a comma); Office B adds GBP; Office D has no fee file (not covered).
const LAYERS = [RESULTS_FIXTURE, FORM_FIXTURE];
const TODAY = "2026-12-11";
const EXAMPLE = (
  JSON.parse(readFileSync(path.join(RESULTS_FIXTURE, "examples/XA.json"), "utf-8")) as { scenario: Record<string, unknown> }[]
)[0].scenario;
// The fixture example's totals take its applicant and counts: the advanced version.
const BASE = { ...EXAMPLE, version: "advanced" };
const FIRST = { ...BASE, label: "Office A, base" };
const WITH_B = { ...BASE, id: "with-b", label: "Offices A and B", offices: ["XA", "XB"] };
const HEADER = [
  "Scenario",
  "Office",
  "Stage",
  "Fee",
  "Amount",
  "Currency",
  "Reduction applied",
  "Source",
  "Checked on",
  "Notes",
];
// PCT: the international filing date (priority + 12 months) falls past the calendar, so the engine throws.
const FAR = { ...BASE, id: "far", label: "Far", route: "pct", ro: "US", priority_date: "9999-12-31" };
const NO_ESTIMATE = "No estimate: none of these currencies has an exchange rate.";
const LATER_YEARS = "Amounts for later years assume today's published fees.";

const encodeComparison = (active: number, scenarios: unknown[]) =>
  `#c=${Buffer.from(JSON.stringify({ active, scenarios }), "utf-8").toString("base64url")}`;

async function show(page: Page, hash: string): Promise<void> {
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
  await open(page, hash, LAYERS);
  await expect(page.locator("#results .results-totals")).toBeVisible();
}

// RFC 4180 reader: quoted fields may hold commas, doubled quotes and line breaks; records end with CRLF.
function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\r" && text[index + 1] === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
      index++;
    } else field += char;
  }
  if (field !== "" || record.length > 0) records.push([...record, field]);
  return records;
}

async function downloadCsv(page: Page, trigger: () => Promise<void>): Promise<{ name: string; bytes: Buffer }> {
  const [download] = await Promise.all([page.waitForEvent("download"), trigger()]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

// Notes under each fee name on the results page (active scenario), "; "-joined, in page order.
async function pageLineNotes(page: Page): Promise<string[]> {
  return page.locator("#results section[data-office] tr[data-fee] th").evaluateAll((cells) =>
    cells.map((cell) => [...cell.querySelectorAll(".line-note")].map((note) => note.textContent).join("; ")),
  );
}

// Amounts the results page shows for the active scenario, in page order.
async function pageLineAmounts(page: Page): Promise<string[]> {
  return page.locator("#results section[data-office] tr[data-fee] td.amount").evaluateAll((cells) =>
    cells.map((cell) => (cell as HTMLElement).dataset.amount ?? ""),
  );
}

const column = (name: string) => HEADER.indexOf(name);

test.describe("exports", () => {
  test("CSV: every line, one total per currency and the estimate per scenario, amounts as shown, BOM, CRLF, quoting", async ({ page }) => {
    await show(page, encodeComparison(0, [FIRST, WITH_B]));
    const firstAmounts = await pageLineAmounts(page);
    const firstNotes = await pageLineNotes(page);
    const firstHeld = await page.locator("#results .office-notes li").count();
    await page.locator("#scenario-tab-1").click();
    await expect(page.locator('#results section[data-office="XB"]')).toBeVisible();
    const secondAmounts = await pageLineAmounts(page);

    const { name, bytes } = await downloadCsv(page, () => page.getByRole("button", { name: "Download CSV" }).click());
    expect(name).toBe(`patent-fees-${TODAY}.csv`);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = bytes.subarray(3).toString("utf-8");
    expect(text).toContain("\r\n");
    expect(text.replace(/\r\n/g, "")).not.toMatch(/\n/);
    expect(text).toContain('"Office A, base",');
    expect(text).toContain('"Renewal fee, year 4"');

    const [header, ...rows] = parseCsv(text);
    expect(header).toEqual(HEADER);
    for (const row of rows) expect(row).toHaveLength(HEADER.length);
    const of = (label: string) => rows.filter((row) => row[column("Scenario")] === label);
    const isDetail = (row: string[]) => row[column("Stage")] === "Calculation details";
    const isNote = (row: string[]) => row[column("Office")] === "" && row[column("Fee")] === ""; // scenario notes
    const isTotal = (row: string[]) => row[column("Office")] === "" && !isNote(row);
    const isLine = (row: string[]) => !isTotal(row) && row[column("Amount")] !== "";
    const isLeftOut = (row: string[]) => !isTotal(row) && !isLine(row) && !isNote(row);
    const first = of("Office A, base");
    const second = of("Offices A and B");
    expect(first.length + second.length).toBe(rows.length);
    // Line rows: same amounts, same order as the results page.
    expect(first.filter(isLine).map((row) => row[column("Amount")])).toEqual(firstAmounts);
    // Notes: the page's line notes, then the reductions refused (the page shows those beside the reductions)
    const csvNotes = first.filter(isLine).map((row) => row[column("Notes")]);
    expect(csvNotes.map((note, index) => note.startsWith(firstNotes[index]))).toEqual(firstNotes.map(() => true));
    expect(csvNotes).toContain("May be out of date (checked 2026-09-01); Not applied: Lab does not qualify");
    expect(firstNotes.some((note) => note.startsWith("May be out of date"))).toBe(true);
    expect(second.filter(isLine).map((row) => row[column("Amount")])).toEqual(secondAmounts);
    // Held and no-amount fees: one row each, no amount, the page's note.
    expect(firstHeld).toBeGreaterThan(0);
    const leftOut = first.filter(isLeftOut);
    expect(leftOut).toHaveLength(firstHeld);
    for (const row of leftOut) expect(row[column("Notes")]).toMatch(/left out of the totals/i);
    expect(first.some((row) => Number(row[column("Amount")]) < 0)).toBe(true);

    // Each fee once: no By category and no Office rows, so the fee rows of a currency add up to its total.
    for (const row of [...first, ...second]) expect(row[column("Fee")]).not.toMatch(/^Office: /);
    expect(first.find(isLine)).toBeDefined();
    expect(first.indexOf(first.find(isLine)!)).toBeLessThan(first.indexOf(first.find(isTotal)!));
    const sumPerCurrency = (rowsOfScenario: string[][], currency: string) =>
      rowsOfScenario.filter((row) => isLine(row) && row[column("Currency")] === currency).reduce((sum, row) => sum + Number(row[column("Amount")]), 0);
    expect(sumPerCurrency(second, "USD")).toBe(1750);
    expect(sumPerCurrency(second, "GBP")).toBe(300);

    // Totals: one per currency, then the display-currency estimate.
    const totals = (rowsOfScenario: string[][]) =>
      rowsOfScenario.filter(isTotal).map((row) => [row[column("Fee")], row[column("Amount")], row[column("Currency")]]);
    const estimate = (index: number) =>
      page.locator(`#compare tr[data-row="estimate"] td[data-scenario="${index}"]`).getAttribute("data-amount");
    const rateText = "Estimate in EUR at ECB rates of 2026-12-01";
    expect(totals(first)).toEqual([
      ["Total", "1750", "USD"],
      [rateText, await estimate(0), "EUR"],
    ]);
    expect(first.at(-3)![column("Checked on")]).toBe("2026-12-01");
    expect(first.filter((row) => isNote(row) && !isDetail(row)).map((row) => row[column("Notes")])).toEqual([
      "Version: Advanced",
      "Official fees only. Not included: attorney and agent fees, translation costs, late fees, office action costs, bank and payment charges, currency conversion costs.",
      LATER_YEARS,
    ]);
    expect(first.filter(isDetail).length).toBeGreaterThan(1);
    expect(first.length).toBe(firstAmounts.length + firstHeld + first.filter(isDetail).length + 5);
    expect(totals(second)).toEqual([
      ["Total", "300", "GBP"],
      ["Total", "1750", "USD"],
      [`${rateText} (partial: leaves out GBP)`, await estimate(1), "EUR"],
    ]);
    expect(second.length).toBe(secondAmounts.length + second.filter(isLeftOut).length + second.filter(isDetail).length + 6);
  });

  test("CSV: an office not covered gets one row without an amount", async ({ page }) => {
    await show(page, encode({ ...BASE, offices: ["XA", "XD"] }));
    const { bytes } = await downloadCsv(page, () => page.getByRole("button", { name: "Download CSV" }).click());
    const rows = parseCsv(bytes.subarray(3).toString("utf-8")).slice(1);
    const notCovered = rows.filter((row) => row[column("Fee")] === "Not covered yet");
    expect(notCovered).toHaveLength(1);
    expect(notCovered[0][column("Office")]).not.toBe("");
    expect(notCovered[0][column("Amount")]).toBe("");
  });

  test("print: fee calculation with totals and disclaimer, form controls hidden", async ({ page }) => {
    await show(page, encodeComparison(0, [FIRST, WITH_B]));
    const budget = page.locator("#print-budget");
    await expect(budget).toBeHidden();
    await page.emulateMedia({ media: "print" });
    await expect(budget).toBeVisible();
    const scenarios = budget.locator(".print-scenario");
    await expect(scenarios).toHaveCount(2);
    await expect(scenarios.first().locator("h2")).toHaveText("Fee calculation: Office A, base");
    const totalsTable = scenarios.first().locator(".results-totals table.offices-table");
    await expect(totalsTable.locator("thead th")).toHaveText(["Office", "Total", "About EUR"]);
    await expect(totalsTable.locator("tr.office-row th")).toHaveText(["Office A"]);
    const usd = totalsTable.locator('tr.office-total .total-part[data-currency="USD"]');
    await expect(usd).toBeVisible();
    await expect(usd).toHaveAttribute("data-amount", "1750");
    await expect(scenarios.first().locator(".later-years")).toHaveText(LATER_YEARS);
    await expect(budget.locator(".timeline-table")).toHaveCount(0);
    await expect(budget).not.toContainText(/within 24 months|projected|Due/);
    // stage headings as on screen; renewal summary row, then each year's row shown
    const officeA = scenarios.first().locator('section[data-office="XA"]');
    await expect(officeA.locator("thead th")).toHaveText(["Fee", "Amount", "Reduction"]);
    await expect(officeA.locator("tr.stage-heading")).toHaveText(["Filing", "Search", "Renewal fees"]);
    await expect(officeA.locator("tr.stage-heading th").first()).toHaveAttribute("scope", "rowgroup");
    await expect(officeA.locator("tr.renewal-summary th")).toHaveText("Renewal fees (1 payment) (total 800 USD)");
    await expect(officeA.locator("tr.renewal-summary td.amount")).toHaveCount(0); // amounts only on the year rows: no double count
    await expect(officeA.locator("tr.renewal-summary td").first()).toHaveText("");
    await expect(officeA.locator('tr.renewal-year[data-fee="renewal_4"]')).toBeVisible();
    await expect(scenarios.first().locator(".print-inputs")).toContainText("Included, for 7 years");
    // every office with a fee file approved in the fixture: the disclaimer alone
    const disclaimer = (await page.locator("#disclaimer").textContent())!.replace(/\s+/g, " ").trim();
    await expect(scenarios.first().locator(".print-disclaimer")).toHaveText(disclaimer);
    await expect(scenarios.first().locator(".print-disclaimer")).toBeVisible();
    await expect(scenarios.first()).toContainText(`Generated on ${TODAY}`);
    // inputs every due date hangs on
    const inputs = scenarios.first().locator(".print-inputs dt");
    for (const term of ["Priority date", "Applicants", "Display currency"]) await expect(inputs.filter({ hasText: term })).toHaveCount(1);
    await expect(scenarios.first().locator(".print-inputs")).toContainText("nationality");
    await expect(scenarios.nth(1).locator('section[data-office="XB"]')).toBeVisible();
    await expect(scenarios.nth(1).locator(".partial-note")).toHaveText(
      "Partial: GBP has no exchange rate and is left out of this estimate.",
    );
    for (const hidden of ["#scenario-form", "#scenario-bar", "#download-csv", "#print-button", "#results", "#compare"]) {
      await expect(page.locator(hidden)).toBeHidden();
    }
  });

  test("CSV: text cells that a spreadsheet would run as a formula start with an apostrophe; amounts untouched", async ({ page }) => {
    const label = '=HYPERLINK("http://evil.example/x","Open file")';
    await show(page, encode({ ...FIRST, label }));
    const { bytes } = await downloadCsv(page, () => page.getByRole("button", { name: "Download CSV" }).click());
    const rows = parseCsv(bytes.subarray(3).toString("utf-8")).slice(1);
    for (const row of rows) expect(row[column("Scenario")]).toBe(`'${label}`);
    expect(rows.map((row) => row[column("Amount")])).toContain("-250");
  });

  test("CSV: no estimate when no currency has a rate", async ({ page }) => {
    await show(page, encode({ ...BASE, offices: ["XB"] }));
    const { bytes } = await downloadCsv(page, () => page.getByRole("button", { name: "Download CSV" }).click());
    const rows = parseCsv(bytes.subarray(3).toString("utf-8"));
    const estimate = rows.at(-3)!; // then the notes rows: what the totals leave out, later years
    expect([estimate[column("Fee")], estimate[column("Amount")], estimate[column("Currency")]]).toEqual([NO_ESTIMATE, "", ""]);
    expect(rows.at(-2)![column("Notes")]).toMatch(/^Official fees only\. Not included:/);
    expect(rows.at(-1)![column("Notes")]).toBe(LATER_YEARS);
  });

  test("active scenario not calculated: exports disabled with the reason; another scenario exports it as not calculated", async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
    await open(page, encodeComparison(1, [FIRST, FAR]), LAYERS);
    await expect(page.locator("#results")).toContainText("This scenario could not be calculated");
    await expect(page.locator("#download-csv")).toBeDisabled();
    await expect(page.locator("#print-button")).toBeDisabled();
    await expect(page.locator("#results .export-note")).toHaveText("Exports are available once this scenario can be calculated.");
    await page.locator("#scenario-tab-0").click();
    await expect(page.locator("#download-csv")).toBeEnabled();
    const { bytes } = await downloadCsv(page, () => page.getByRole("button", { name: "Download CSV" }).click());
    const far = parseCsv(bytes.subarray(3).toString("utf-8")).filter((row) => row[column("Scenario")] === "Far");
    expect(far.map((row) => [row[column("Fee")], row[column("Notes")]])).toEqual([["", "Version: Advanced"], ["Not calculated", ""]]);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#print-budget .print-scenario").nth(1)).toContainText("This scenario could not be calculated.");
  });

  test("print: line notes and held fees as on the results page", async ({ page }) => {
    await show(page, encode(FIRST));
    const screenNotes = await pageLineNotes(page);
    const screenHeld = await page.locator('#results section[data-office="XA"] .office-notes li').allTextContents();
    expect(screenHeld.length).toBeGreaterThan(0);
    await page.emulateMedia({ media: "print" });
    const office = page.locator('#print-budget section[data-office="XA"]');
    const printNotes = await office.locator("tr[data-fee] th").evaluateAll((cells) =>
      cells.map((cell) => [...cell.querySelectorAll(".line-note")].map((note) => note.textContent).join("; ")),
    );
    expect(printNotes).toEqual(screenNotes);
    await expect(office.locator(".office-notes li")).toHaveText(screenHeld);
    await expect(office.locator(".office-notes")).toBeVisible();
  });

  test("print: every source with its full citation, also when sources share an address", async ({ page }) => {
    await show(page, encode(FIRST));
    await page.emulateMedia({ media: "print" });
    const sources = page.locator("#print-budget .print-sources").first();
    for (const part of ["Fee schedule, item 1 (filing)", "Official notice 2026/3", "Schedule, item search", "Schedule, item renewal_4"]) {
      await expect(sources).toContainText(part);
    }
    await expect(sources).toContainText("https://fees.example.org/xa");
  });

  test("print: fits the A4 printable width, rows never split", async ({ page }) => {
    await show(page, encodeComparison(0, [FIRST, WITH_B]));
    await page.emulateMedia({ media: "print" });
    // A4 210mm less two 15mm margins = 180mm = 680px at 96 px per inch.
    await page.setViewportSize({ width: 680, height: 1000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const rows = page.locator("#print-budget tr");
    expect(await rows.count()).toBeGreaterThan(0);
    const breaks = await rows.evaluateAll((all) => [...new Set(all.map((row) => getComputedStyle(row).breakInside))]);
    expect(breaks).toEqual(["avoid"]);
  });

  test("date of a download and a print: the day of the latest calculation", async ({ page }) => {
    await show(page, encode(FIRST));
    const NEXT = "2026-12-12";
    await page.clock.setFixedTime(new Date(`${NEXT}T00:30:00`));
    await page.locator("#version-simple").click();
    await expect(page.locator("#version-simple")).toHaveAttribute("aria-pressed", "true");
    const { name } = await downloadCsv(page, () => page.getByRole("button", { name: "Download CSV" }).click());
    expect(name).toBe(`patent-fees-${NEXT}.csv`);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#print-budget .print-generated").first()).toHaveText(`Generated on ${NEXT}`);
  });

  test("buttons: reachable after the totals and usable by keyboard", async ({ page }) => {
    await show(page, encode(FIRST));
    await page.evaluate(() => {
      (window as unknown as { printed: boolean }).printed = false;
      window.print = () => {
        (window as unknown as { printed: boolean }).printed = true;
      };
    });
    await page.locator("#results .results-totals .table-scroll").last().focus();
    await page.keyboard.press("Tab");
    await expect(page.locator("#download-csv")).toBeFocused();
    const { name } = await downloadCsv(page, () => page.keyboard.press("Enter"));
    expect(name).toBe(`patent-fees-${TODAY}.csv`);
    await page.keyboard.press("Tab");
    await expect(page.locator("#print-button")).toBeFocused();
    await expect(page.locator("#print-button")).toHaveText("Print");
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => (window as unknown as { printed: boolean }).printed)).toBe(true);
  });

  test("PCT role with no covered authority: listed out of the totals on screen, in compare, print and CSV", async ({ page }) => {
    const missing = "International search: no covered authority for this choice";
    // no-ISA layer: receiving Office covered, every search authority not approved
    await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
    await open(page, "", [path.resolve("tests/e2e/fixtures/no-isa-data"), FORM_FIXTURE]);
    const box = page.locator("#results .results-not-covered");
    await expect(box.locator("li.missing-authority")).toHaveText([missing]);
    await expect(box).toContainText("These are not in the totals.");
    // a second scenario, same answers: through a #c= link (no duplicate button)
    await expect.poll(() => page.evaluate(() => location.hash.slice(0, "#s=".length))).toBe("#s=");
    const single = await page.evaluate(() => location.hash);
    const scenario = JSON.parse(Buffer.from(single.slice("#s=".length), "base64url").toString("utf-8")) as { id: string };
    const copy = { ...scenario, id: `${scenario.id}-copy`, label: "Scenario 1 (copy)" };
    await open(page, encodeComparison(0, [scenario, copy]), [path.resolve("tests/e2e/fixtures/no-isa-data"), FORM_FIXTURE]);
    await expect(page.locator("#compare .compare-missing")).toHaveText([
      `Scenario 1, not in the totals: ${missing}.`,
      `Scenario 1 (copy), not in the totals: ${missing}.`,
    ]);
    const { bytes } = await downloadCsv(page, () => page.getByRole("button", { name: "Download CSV" }).click());
    const rows = parseCsv(bytes.subarray(3).toString("utf-8")).slice(1);
    const notCovered = rows.filter((row) => row[column("Office")] === missing);
    expect(notCovered.map((row) => row[column("Fee")])).toEqual(["Not covered yet", "Not covered yet"]);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#print-budget .print-not-covered").first()).toHaveText(`Not covered yet, not in the totals: ${missing}.`);
  });

  test("CSV: notes rows for what the totals leave out, one per scenario", async ({ page }) => {
    await show(page, encodeComparison(0, [FIRST, WITH_B]));
    const { bytes } = await downloadCsv(page, () => page.getByRole("button", { name: "Download CSV" }).click());
    const rows = parseCsv(bytes.subarray(3).toString("utf-8")).slice(1);
    const excluded = rows.filter((row) => row[column("Notes")].startsWith("Official fees only. Not included:"));
    expect(excluded.map((row) => row[column("Scenario")])).toEqual(["Office A, base", "Offices A and B"]);
  });
});

test.describe("equal renewal years stay one row per fee outside the screen table", () => {
  const RENEWAL_LAYERS = [path.resolve("tests/e2e/fixtures/renewal-data"), ...LAYERS];

  test("CSV: one row per renewal year", async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
    await open(page, encode(BASE), RENEWAL_LAYERS);
    await expect(page.locator("#results .results-totals")).toBeVisible();
    const { bytes } = await downloadCsv(page, () => page.getByRole("button", { name: "Download CSV" }).click());
    const rows = parseCsv(bytes.subarray(3).toString("utf-8")).slice(1);
    const names = rows.map((row) => row[column("Fee")]).filter((name) => name.startsWith("Renewal fee, year"));
    expect(names).toEqual([2, 3, 4, 5, 6].map((year) => `Renewal fee, year ${year}`));
  });

  test("print: every renewal year has its own row", async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`));
    await open(page, encode(BASE), RENEWAL_LAYERS);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator('#print-budget tr.renewal-year')).toHaveCount(5);
  });
});
