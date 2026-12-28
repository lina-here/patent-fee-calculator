import { expect, type Page, test } from "@playwright/test";
import path from "node:path";
import { encode, FORM_FIXTURE, open, useAdvanced, setApplicantDiscounts } from "./helpers";

// Fixture dataset (tests/e2e/fixtures/form-data, helpers.ts) with approved offices.
const NOTICE_BAD_HASH = "The saved scenario could not be read; defaults are shown.";
// Layer over the form fixture: US national office (fee file with a US-residence reduction), ISA-US, IPEA-US
const US_LAYERS = [path.resolve("tests/e2e/fixtures/us-data"), FORM_FIXTURE];
const US_FAVOURABLE =
  "The USPTO's international preliminary report, or its written opinion as search authority, finds every claim new, inventive and industrially applicable";

async function scenarioOf(page: Page): Promise<Record<string, unknown>> {
  const hash = await page.evaluate(() => location.hash);
  expect(hash.startsWith("#s=")).toBe(true);
  return JSON.parse(Buffer.from(hash.slice("#s=".length), "base64url").toString("utf-8"));
}

const FULL_SCENARIO = {
  version: "advanced",
  id: "trip",
  label: "Round trip",
  route: "pct",
  ro: "KR",
  isa: "KR",
  ipea: "KR",
  sis: "EP",
  chapter2: true,
  filing_format: "pdf",
  language: "ko",
  priority_date: "2026-03-02",
  intl_filing_date: "2027-03-01",
  applicants: [
    { name: "Lab", kind: "university", nationality: "KR", residence: "KR", employees: 40, licensed_to_large: false },
    { kind: "natural_person", nationality: "US", residence: "KR", is_student: true },
  ],
  counts: {
    claims_total: 25,
    claims_independent: 3,
    claims_multiple_dependent: 1,
    pages_total: 40,
    pages_description: 30,
    sheets: 45,
    drawings_sheets: 6,
    priority_claims: 2,
  },
  offices: ["XA", "EP", "XB"],
  ep_states: ["DE"],
  ext_states: [],
  up_requested: true,
  entry_extended: { XA: true },
  years_budgeted: 7,
  display_currency: "USD",
  overrides: {
    XA: { counts: { claims_total: 20 }, grant_counts: { claims_total: 18 }, grant_after_months: 30, examination_request_months: 36 },
  },
};

test.describe("scenario form", () => {
  test("fieldsets in order, results section present", async ({ page }) => {
    await open(page);
    await expect(page.locator("#scenario-form > fieldset > legend")).toHaveText([
      "Route",
      "National fees",
      "Calculation",
    ]);
    await expect(page.locator("section#results")).toBeVisible();
  });

  test("no scenario name field, in Basic or Advanced", async ({ page }) => {
    await open(page);
    await expect(page.locator("#scenario-label")).toHaveCount(0);
    await useAdvanced(page);
    await expect(page.locator("#scenario-label")).toHaveCount(0);
  });

  test("simple by default: no advanced section; Advanced adds them as top-level fieldsets and the hash keeps the version", async ({ page }) => {
    await open(page);
    await expect(page.locator("#version-simple")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Version" }).locator("#version-advanced")).toHaveCount(1);
    await expect(page.locator("#version-hint")).toHaveText("Standard official fees for the offices you choose, the same for every applicant.");
    for (const id of ["#applicant-0-kind", "#count-claims_total", "#advanced-settings", "#sis"]) await expect(page.locator(id)).toHaveCount(0);
    await page.locator("#office-XA").check();
    await useAdvanced(page);
    await expect(page.locator("#version-hint")).toHaveText("Tailored to your situation, including fee reductions and extra fees.");
    await expect(page.locator("#scenario-form > fieldset > legend")).toHaveText([
      "Route",
      "National fees",
      "Applicants",
      "Application size",
      "Calculation",
      "Attorney and agent fees",
    ]);
    const top = (legend: string) => page.locator("#scenario-form > fieldset", { has: page.locator("> legend", { hasText: legend }) });
    await expect(top("Applicants").locator("#applicant-0-kind")).toBeVisible();
    await expect(top("Application size").locator("#count-claims_total")).toBeVisible();
    await expect(top("Route").locator("#chapter2")).toBeVisible();
    await expect(top("Route").locator("#priority-date")).toBeVisible();
    await expect(top("Application size").locator(".office-assumptions")).toHaveCount(1);
    await expect(page.locator("#advanced-settings")).toHaveCount(0);
    await expect.poll(async () => (await scenarioOf(page)).version).toBe("advanced");
  });

  test("claims change a fee in Advanced; Basic calculates the defaults and the scenario keeps the claims", async ({ page }) => {
    await open(page);
    await page.locator("#office-XA").check();
    // Office A's total: its fixture charges per claim over one
    const claimsFee = page.locator('#results .offices-table tr.office-row[data-office="XA"] .total-part[data-currency="USD"]');
    await expect(claimsFee).toBeVisible();
    const before = await claimsFee.getAttribute("data-amount");
    await useAdvanced(page);
    await page.locator("#count-claims_total").fill("5");
    await page.locator("#count-claims_total").press("Tab");
    await expect(claimsFee).not.toHaveAttribute("data-amount", before ?? "");
    await page.locator("#version-simple").click();
    await expect(page.locator("#version-simple")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#count-claims_total")).toHaveCount(0);
    await expect(claimsFee).toHaveAttribute("data-amount", before ?? "");
    const saved = await scenarioOf(page);
    expect(saved.version).toBeUndefined();
    expect((saved.counts as Record<string, number>).claims_total).toBe(5);
  });

  test("PCT with national offices: Fees by office lists the international phase first, then the national offices, then the Total", async ({ page }) => {
    await open(page, encode(FULL_SCENARIO));
    const table = page.locator("#results .results-totals table.offices-table tbody");
    const order = await table.locator("tr").evaluateAll((rows) => rows.map((row) => [row.className, (row as HTMLElement).dataset.office ?? "", row.querySelector("th")?.textContent ?? ""]));
    expect(order[0]).toEqual(["office-row", "", "International phase"]);
    expect(order.length).toBeGreaterThan(2);
    expect(order.slice(1, -1).every(([className, office]) => className === "office-row" && office !== "")).toBe(true);
    expect(order[order.length - 1][0]).toBe("office-total");
    await expect(page.locator("#results .results-totals table.totals-table")).toHaveCount(0);
  });

  test("protection type sits in National fees in Advanced only, patent by default", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("group", { name: "Protection type" })).toHaveCount(0); // Basic: patents only
    await useAdvanced(page);
    await expect(page.getByRole("group", { name: "Protection type" })).toBeVisible();
    const national = page.locator("#scenario-form > fieldset", { has: page.locator("> legend", { hasText: "National fees" }) });
    await expect(national.locator(".protection-choice")).toHaveCount(1);
    await expect(page.locator("#protection-patent")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#protection-utility_model")).toHaveAttribute("aria-pressed", "false");
    await page.locator("#protection-utility_model").click();
    await expect(page.locator("#applicant-0-kind")).toHaveCount(0);
    await page.locator("#protection-patent").click();
    await expect(page.locator("#applicant-0-kind")).toHaveCount(1);
  });

  test("grant timing settings show only while renewal fees are included", async ({ page }) => {
    await open(page, encode(FULL_SCENARIO));
    await expect(page.locator("#override-EP-grant_after_months")).toHaveCount(1);
    await page.locator("#include-renewals").uncheck();
    await expect(page.locator("[id$='-grant_after_months']")).toHaveCount(0);
    await expect(page.locator("[id$='-examination_request_months']")).toHaveCount(0);
  });

  test("unticking renewal fees clears every office's timing overrides in the same update; counts stay", async ({ page }) => {
    await open(page, encode(FULL_SCENARIO));
    await page.locator("#include-renewals").uncheck();
    await expect.poll(async () => (await scenarioOf(page)).include_renewals).toBe(false);
    const overrides = (await scenarioOf(page)).overrides as Record<string, Record<string, unknown>>;
    expect(overrides.XA.grant_after_months).toBeUndefined();
    expect(overrides.XA.examination_request_months).toBeUndefined();
    expect(overrides.XA.counts).toEqual({ claims_total: 20 });
    await page.locator("#include-renewals").check();
    await expect(page.locator("#override-XA-grant_after_months")).toHaveValue("");
  });

  test("a saved lower-case applicant country is the upper-case option", async ({ page }) => {
    const applicants = [{ kind: "natural_person", nationality: "us", residence: "kr" }];
    await open(page, encode({ ...FULL_SCENARIO, applicants }));
    const scenario = await scenarioOf(page);
    expect((scenario.applicants as { nationality: string }[])[0].nationality).toBe("US");
  });

  test("results start with a short summary of the scenario", async ({ page }) => {
    await open(page);
    await expect(page.locator("#results .scenario-summary")).toContainText("Fees shown: official fees for filing, search, examination and grant");
  });

  test("applicant questions stay hidden while applicant_discounts is off", async ({ page }) => {
    await open(page, "", undefined, false);
    await expect(page.locator("#scenario-form > fieldset > legend")).toHaveText(["Route", "National fees", "Calculation"]);
    await useAdvanced(page);
    await expect(page.locator("#scenario-form > fieldset > legend")).toHaveText(["Route", "National fees", "Application size", "Calculation", "Attorney and agent fees"]);
    await expect(page.locator("#applicant-0-kind")).toHaveCount(0);
    await expect(page.locator("#applicant-0-size")).toHaveCount(0);
  });

  test("saved company figures that fit no band: choosing the shown state keeps them, Not answered drops them", async ({ page }) => {
    const legacy = { kind: "company", nationality: "CH", residence: "CH", employees: 5, turnover_eur: 1000000, balance_sheet_eur: 100000000 };
    await open(page, encode({ ...FULL_SCENARIO, offices: ["XA"], ep_states: [], ext_states: [], up_requested: false, applicants: [legacy] }));
    await useAdvanced(page);
    const size = page.locator("#applicant-0-size");
    await expect(size).toHaveValue("saved");
    await size.selectOption("saved"); // fires a change event for the state already shown
    await expect.poll(async () => ((await scenarioOf(page)).applicants as Record<string, unknown>[])[0].employees).toBe(5);
    await size.selectOption("");
    await expect.poll(async () => ((await scenarioOf(page)).applicants as Record<string, unknown>[])[0].employees).toBeUndefined();
  });

  test("an old link's plain small answer stays selected with its criteria until another size is picked", async ({ page }) => {
    const old = { kind: "company", nationality: "CH", residence: "CH", size: "small" };
    await open(page, encode({ ...FULL_SCENARIO, offices: ["XA"], ep_states: [], ext_states: [], up_requested: false, applicants: [old] }));
    await useAdvanced(page);
    const size = page.locator("#applicant-0-size");
    await expect(size).toHaveValue("small");
    await expect(size.locator("option:checked")).toHaveText("Small");
    await expect(page.locator("#applicant-0-size-hint")).toContainText("Small: check the offices' own rules.");
    await size.selectOption("small25");
    await expect.poll(async () => ((await scenarioOf(page)).applicants as Record<string, unknown>[])[0].size).toBe("small25");
    await expect(size.locator('option[value="small"]')).toHaveCount(0);
  });

  test("nationality and residence are selects with country names; stored values stay codes", async ({ page }) => {
    const person = { kind: "company", nationality: "CH", residence: "US" };
    await open(page, encode({ ...FULL_SCENARIO, offices: ["XA"], ep_states: [], ext_states: [], up_requested: false, applicants: [person] }));
    await useAdvanced(page);
    const nationality = page.locator("select#applicant-0-nationality");
    await expect(nationality).toHaveValue("CH");
    await expect(nationality.locator("option:checked")).toHaveText("Switzerland");
    await expect(nationality.locator("option").first()).toHaveText("Not answered");
    await expect(page.locator("select#applicant-0-residence option:checked")).toHaveText("United States");
    await expect(page.locator("datalist")).toHaveCount(0);
    await nationality.selectOption("");
    await expect.poll(async () => ((await scenarioOf(page)).applicants as Record<string, unknown>[])[0].nationality).toBe("");
  });

  test("facts asked change with offices chosen", async ({ page }) => {
    await open(page);
    await useAdvanced(page);
    const size = page.getByLabel("Company size");
    await expect(page.locator("#count-claims_total")).toHaveCount(0);
    await expect(page.locator("#count-pages_total")).toHaveCount(0);
    const student = page.getByLabel("Is a student");
    await expect(page.getByLabel("Nationality")).toBeVisible();
    await expect(page.getByLabel("Country of residence")).toBeVisible();
    await expect(size).toHaveCount(0);
    await expect(student).toHaveCount(0);

    await page.getByLabel("Office A", { exact: true }).check();
    await expect(page.locator("#count-claims_total")).toBeVisible();
    await expect(page.locator("#override-XA-grant_counts-claims_total")).toHaveCount(0);
    await expect(size.locator("option")).toHaveText(["Not answered", "Micro", "Small, fewer than 25 employees", "Small, 25 to 49 employees", "Medium", "Large"]);
    await size.selectOption("medium");
    await expect(page.locator("#results tr.office-total .total-part[data-currency=USD]")).toHaveAttribute("data-amount", "200");
    await page.locator("#applicant-0-kind").selectOption("university");
    await expect(size).toHaveCount(0);
    await page.locator("#applicant-0-kind").selectOption("company");
    await expect(size).toHaveValue("");
    await expect(student).toHaveCount(0);

    await page.getByLabel("Office A", { exact: true }).uncheck();
    await page.getByLabel("Office B", { exact: true }).check();
    await expect(size).toHaveCount(0);
    await expect(student).toBeVisible();

    await page.getByRole("button", { name: "Add applicant" }).click();
    await expect(student).toHaveCount(2);
  });

  test("extension states: listed and selectable when EP is chosen, covered through EP's approval", async ({ page }) => {
    await open(page, encode({ ...FULL_SCENARIO, offices: ["XA"], ext_states: ["BA"] }));
    await expect(page.locator("#ext-state-BA")).toHaveCount(0);
    expect((await scenarioOf(page)).ext_states).toEqual([]);
    await page.getByLabel("European Office", { exact: true }).check();
    const state = page.getByLabel("Bosnia and Herzegovina", { exact: true });
    await expect(state).toBeEnabled();
    await expect(page.locator("#ext-state-not-covered")).toHaveCount(0);
    await state.check();
    await expect.poll(async () => (await scenarioOf(page)).ext_states).toEqual(["BA"]);
  });

  test("unitary effect: participating states named as covered by the Unitary Patent, not offered, and cleared", async ({ page }) => {
    // State I takes part in the Unitary Patent; State D does not
    await open(page, encode({ ...FULL_SCENARIO, ep_states: ["DE", "IT"], up_requested: true }));
    expect((await scenarioOf(page)).ep_states).toEqual(["DE"]);
    const italy = page.locator("#ep-state-IT");
    await expect(italy).toHaveCount(0);
    await expect(page.locator("#ep-state-unitary")).toHaveText("Covered by the Unitary Patent: Italy.");
    await expect(page.locator("#ep-state-DE")).toBeEnabled();

    await page.locator("#up-requested").uncheck();
    await expect(italy).toBeEnabled();
    await expect(page.getByLabel("State I", { exact: true })).toBeVisible();
    await italy.check();
    await expect.poll(async () => (await scenarioOf(page)).ep_states).toEqual(["DE", "IT"]);

    await page.locator("#up-requested").check();
    await expect.poll(async () => (await scenarioOf(page)).ep_states).toEqual(["DE"]);
    await expect(italy).toHaveCount(0);
    await expect(page.locator("#live-status")).toHaveText(
      "State I is covered by the Unitary Patent and was removed from the states to validate in.",
    );
  });

  test("Advanced: who pays less at the chosen offices, in plain words; not in Basic", async ({ page }) => {
    await open(page);
    await page.locator("#office-XA").check();
    await expect(page.locator(".reduction-guide")).toHaveCount(0);
    await useAdvanced(page);
    const box = page.locator(".reduction-guide");
    await expect(box.locator("li")).toHaveText([/^30% offAn individual\.$/, /^Half offStart-ups\.Not calculated here: the full fee is shown\. Official source$/]);
    await page.locator("#office-XB").check();
    await expect(box).toContainText("No reductions based on the applicant: Pseudo-Bidi.");
    await box.getByRole("button", { name: "Answer the applicant questions" }).click();
    await expect(page.locator("#applicant-0-kind")).toBeFocused();
    await page.locator("#office-XA").uncheck();
    await page.locator("#office-XB").uncheck();
    await expect(box).toHaveCount(0);
  });

  test("not covered offices are listed with a Guide link, never selectable", async ({ page }) => {
    await open(page);
    const offices = page.getByRole("group", { name: "National fees", exact: true });
    await expect(offices.getByRole("link", { name: "Guide for Office C" })).toHaveAttribute("href", "https://guide.example.org/xc");
    await expect(offices.locator("#office-XC")).toBeDisabled();
    await expect(offices.locator("#office-XA")).toBeEnabled();
    await expect(offices.locator("#office-EP")).toBeEnabled();
  });

  test("hash round-trips a full Scenario", async ({ page }) => {
    await open(page, encode(FULL_SCENARIO));
    await expect(page.getByText(NOTICE_BAD_HASH)).toBeHidden();
    await expect(page.locator("#applicant-1-nationality")).toHaveValue("US");
    await expect(page.locator("#override-XA-counts-claims_total")).toHaveValue("20");
    await expect(page.locator("#ep-state-DE")).toBeChecked();
    await expect(page.locator("#up-requested")).toBeChecked();
    await expect.poll(() => scenarioOf(page)).toEqual(FULL_SCENARIO);

    // a change is written back and survives a reload
    await page.locator("#years").fill("9");
    await expect.poll(async () => (await scenarioOf(page)).years_budgeted).toBe(9);
    await page.reload();
    await expect(page.locator("#scenario-form")).toHaveAttribute("data-ready", "true");
    await expect(page.locator("#years")).toHaveValue("9");
    await expect.poll(() => scenarioOf(page)).toEqual({ ...FULL_SCENARIO, years_budgeted: 9 });
  });

  test("grant override label names the base the office counts grant from", async ({ page }) => {
    await open(page, encode(FULL_SCENARIO));
    const label = (code: string) => page.locator(`label[for="override-${code}-grant_after_months"]`);
    await expect(label("XA")).toHaveText("Months from entry to grant (blank = office's usual)");
    await expect(label("EP")).toHaveText("Months from the request for examination to grant (blank = office's usual)");
  });

  test("invalid hash shows defaults and a notice", async ({ page }) => {
    await open(page, "#s=not-a-scenario");
    await expect(page.getByText(NOTICE_BAD_HASH)).toBeVisible();
    const scenario = await scenarioOf(page);
    expect(scenario.route).toBe("pct");
    expect(scenario.ro).toBe("KR");
    expect(scenario.applicants).toEqual([{ kind: "company", nationality: "", residence: "" }]);
  });

  test("old hash (missing fields) shows defaults and a notice", async ({ page }) => {
    const { counts: _counts, ...old } = FULL_SCENARIO;
    await open(page, encode(old));
    await expect(page.getByText(NOTICE_BAD_HASH)).toBeVisible();
  });

  test("priority claims: labelled count, default 0 (no priority claim assumed)", async ({ page }) => {
    await open(page);
    await useAdvanced(page);
    await expect(page.getByLabel("Priority claims", { exact: true })).toHaveValue("0");
    expect(((await scenarioOf(page)).counts as Record<string, number>).priority_claims).toBe(0);
  });

  test("priority claims: a hash saved before the count existed is read as 0 and stays editable", async ({ page }) => {
    const { priority_claims: _claims, ...olderCounts } = FULL_SCENARIO.counts;
    await open(page, encode({ ...FULL_SCENARIO, counts: olderCounts }));
    await useAdvanced(page);
    await expect(page.getByText(NOTICE_BAD_HASH)).toBeHidden();
    const count = page.locator("#count-priority_claims");
    await expect(count).toHaveValue("0");
    await count.fill("3");
    await expect.poll(async () => ((await scenarioOf(page)).counts as Record<string, number>).priority_claims).toBe(3);
  });

  test("competence filter: RO/KR offers ISA KR and JP, not EP", async ({ page }) => {
    await open(page);
    await useAdvanced(page);
    await page.locator("#ro").selectOption("KR");
    const isaValues = await page.locator("#isa option").evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value),
    );
    expect(isaValues.sort()).toEqual(["JP", "KR"]);
    await expect(page.locator("#isa option[value=JP]")).toContainText("not covered yet");
    await expect(page.locator("#isa option[value=JP]")).toBeDisabled();
    await expect(page.getByText("Language, quota and nationality limits are not checked: see the Guide.")).toBeVisible();

    await page.locator("#ro").selectOption("US");
    const usValues = await page.locator("#isa option").evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value),
    );
    expect(usValues.sort()).toEqual(["EP", "KR"]);
    // SISA-EP is excluded when ISA/EP searched
    await page.locator("#isa").selectOption("EP");
    await expect(page.locator("#sis option[value=EP]")).toHaveCount(0);
  });

  test("direct route sets ro to the first office", async ({ page }) => {
    await open(page);
    await page.locator("#route").selectOption("direct");
    await page.getByLabel("Office A", { exact: true }).check();
    await page.getByLabel("Office B", { exact: true }).check();
    await expect.poll(async () => (await scenarioOf(page)).ro).toBe("XA");
    await page.locator("#first-office").selectOption("XB");
    await expect.poll(async () => (await scenarioOf(page)).ro).toBe("XB");
    const scenario = await scenarioOf(page);
    expect(scenario.isa).toBeUndefined();
    expect(scenario.sis).toBeUndefined();
    expect(scenario.ipea).toBeUndefined();
    // the first office unchecked -> the next chosen office files first
    await page.getByLabel("Office B", { exact: true }).uncheck();
    await expect.poll(async () => (await scenarioOf(page)).ro).toBe("XA");
  });

  test("keyboard-only completion", async ({ page }) => {
    await open(page);
    expect(await page.locator("[tabindex]:not([tabindex='0']):not([tabindex='-1'])").count()).toBe(0);

    const tabTo = async (id: string) => {
      for (let step = 0; step < 200; step++) {
        if ((await page.evaluate(() => document.activeElement?.id)) === id) return;
        await page.keyboard.press("Tab");
      }
      throw new Error(`Tab never reached #${id}`);
    };
    // the version switch sits in the scenario bar, before the form: Tab to Advanced, Enter
    await tabTo("version-advanced");
    await page.keyboard.press("Enter");
    await expect(page.locator("#version-advanced")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#version-advanced")).toBeFocused();
    await tabTo("office-XA");
    await page.keyboard.press("Space");
    // focus kept across the re-render the change causes
    await expect(page.locator("#office-XA")).toBeFocused();
    await tabTo("years");
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("3");
    await tabTo("applicant-0-nationality");
    await page.locator("#applicant-0-nationality").selectOption("KR");
    await page.locator("#applicant-0-residence").selectOption("KR");

    await expect.poll(async () => {
      const scenario = await scenarioOf(page);
      return [scenario.offices, (scenario.applicants as { nationality: string }[])[0].nationality, scenario.years_budgeted];
    }).toEqual([["XA"], "KR", 3]);
    await expect(page.locator("#results")).toContainText("USD");
  });

  test("390px: no horizontal scroll with a full scenario", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, encode(FULL_SCENARIO));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

const CALC_ERROR = "This scenario could not be calculated";
const errorsOf = (page: Page): string[] => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
};
// Totals table only: the fee lines and the fee reductions list also say why a reduction was not applied, which differs between unanswered and Yes.
const resultsText = async (page: Page) => (await page.locator("#results .results-totals .offices-table").textContent()) ?? "";

test.describe("scenario form: answers, errors, accessibility", () => {
  test("a boolean applicant fact can be answered No, which reaches the reduction", async ({ page }) => {
    await open(page);
    await useAdvanced(page);
    await page.getByLabel("Office B", { exact: true }).check();
    const licensed = page.locator("#applicant-0-licensed_to_large");
    await expect(licensed.locator("option")).toHaveText(["Not answered", "Yes", "No"]);
    await expect(page.locator("#results")).toContainText("USD");
    const unanswered = await resultsText(page);

    await licensed.selectOption({ label: "No" });
    await expect.poll(async () => (await scenarioOf(page)).applicants).toEqual([
      { kind: "company", nationality: "", residence: "", licensed_to_large: false },
    ]);
    await expect.poll(() => resultsText(page)).not.toBe(unanswered);

    await page.locator("#applicant-0-licensed_to_large").selectOption({ label: "Yes" });
    await expect.poll(async () => ((await scenarioOf(page)).applicants as Record<string, unknown>[])[0].licensed_to_large).toBe(true);
    await expect.poll(() => resultsText(page)).toBe(unanswered);
    await page.locator("#applicant-0-licensed_to_large").selectOption({ label: "Not answered" });
    await expect.poll(async () => ((await scenarioOf(page)).applicants as Record<string, unknown>[])[0]).toEqual({
      kind: "company",
      nationality: "",
      residence: "",
    });
  });

  test("Basic: preliminary examination is an optional choice on the PCT route, part of the calculation; gone on the direct route", async ({ page }) => {
    await open(page);
    const route = page.locator("#scenario-form > fieldset", { has: page.locator("> legend", { hasText: "Route" }) });
    await expect(route.locator("#chapter2")).not.toBeChecked();
    await expect(page.locator("#ipea")).toHaveCount(0);
    const summary = page.locator("#results").getByText("preliminary examination by");
    await expect(summary).toHaveCount(0);
    await route.locator("#chapter2").check();
    await expect(route.locator("#ipea")).toBeVisible();
    await expect(summary).toHaveCount(1); // the calculated scenario has it (the fixture's authority has no fee)
    await expect.poll(async () => (await scenarioOf(page)).chapter2).toBe(true);
    await route.locator("#chapter2").uncheck();
    await expect(summary).toHaveCount(0);
    await page.locator("#route").selectOption("direct");
    await expect(page.locator("#chapter2")).toHaveCount(0);
  });

  test("US favourable report: not asked without the US, even with Chapter II", async ({ page }) => {
    await open(page);
    await useAdvanced(page);
    await page.getByLabel("Add international preliminary examination (optional, PCT Chapter II)").check();
    await expect(page.locator("#chapter2")).toBeChecked();
    await expect(page.getByLabel(US_FAVOURABLE)).toHaveCount(0);
    await expect(page.locator("#iper-favourable")).toHaveCount(0);
  });

  test("US favourable report: asked with the US and the USPTO as search authority, without Chapter II; kept in the hash", async ({ page }) => {
    await open(page, encode({ ...FULL_SCENARIO, ro: "US", isa: "US", chapter2: false, sis: undefined, offices: ["US"], ep_states: [], up_requested: false, entry_extended: {}, overrides: {} }), US_LAYERS);
    await useAdvanced(page);
    const answer = page.getByLabel(US_FAVOURABLE);
    await expect(answer.locator("option")).toHaveText(["Not answered", "Yes", "No"]);
    await answer.selectOption({ label: "Yes" });
    await expect.poll(async () => (await scenarioOf(page)).iper_favourable).toBe(true);
    // another Authority's search: the question goes, and its answer with it
    await page.locator("#isa").selectOption("KR");
    await expect(answer).toHaveCount(0);
    await expect.poll(async () => (await scenarioOf(page)).iper_favourable).toBeUndefined();
  });

  test("blank nationality and residence: the applicant note asks for the answer, never 'does not qualify'", async ({ page }) => {
    await open(page, "", US_LAYERS);
    await useAdvanced(page);
    await page.locator("#office-US").check();
    const filing = page.locator('#results section[data-office="US"] tr[data-fee="filing"]');
    await expect(filing).not.toContainText("does not qualify");
    // the questions gathered in one note under Applicants, not repeated per line
    const note = page.locator("#applicants > legend + .applicant-questions");
    await expect(note).toHaveCount(1);
    await expect(note).toContainText("Answer these questions to see whether they apply: ");
    for (const cell of await page.locator("#results td.reduction").all()) await expect(cell).not.toContainText("answer");
  });

  test("shared link changed by today's data: a notice names what changed", async ({ page }) => {
    // Office C is not covered: dropped from the scenario
    await open(page, encode({ ...FULL_SCENARIO, offices: ["XA", "EP", "XB", "XC"] }));
    await expect(page.locator("#link-notice")).toBeVisible();
    await expect(page.locator("#link-notice")).toHaveText("Changed from the saved link: Office C not covered.");
    expect((await scenarioOf(page)).offices).toEqual(["XA", "EP", "XB"]);
    // the visitor's first edit makes the scenario theirs: the notice goes
    await page.locator("#office-XB").uncheck();
    await expect(page.locator("#link-notice")).toBeHidden();
  });

  test("shared link unchanged: no link notice", async ({ page }) => {
    await open(page, encode(FULL_SCENARIO));
    await expect(page.locator("#link-notice")).toBeHidden();
  });

  test("international filing date before the priority date: message at the field, scenario kept; such a hash refused", async ({ page }) => {
    await open(page, encode(FULL_SCENARIO));
    await useAdvanced(page);
    const field = page.locator("#intl-filing-date");
    await field.fill("2026-03-01");
    await expect(page.locator("#intl-filing-date-error")).toHaveText("Must be on or after the priority date.");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    expect((await scenarioOf(page)).intl_filing_date).toBe("2027-03-01");
    await open(page, encode({ ...FULL_SCENARIO, intl_filing_date: "2026-03-01" }));
    await expect(page.locator("#hash-notice")).toBeVisible();
  });

  test("a link opened while a recalculation rewrites the address is still read: its hash, not the rewritten one", async ({ page }) => {
    await open(page, encode(FULL_SCENARIO));
    const refused = encode({ ...FULL_SCENARIO, intl_filing_date: "2026-03-01" });
    // the pending recalculation's replaceState lands before the hashchange event is handled
    await page.evaluate((hash) => {
      const current = location.hash;
      location.hash = hash;
      history.replaceState(null, "", current);
    }, refused);
    await expect(page.locator("#hash-notice")).toBeVisible();
  });

  test("applicant numbers keep fractions; a negative number is marked invalid and left unanswered", async ({ page }) => {
    await open(page, encode({ ...FULL_SCENARIO, offices: ["XA"], ep_states: [], up_requested: false }));
    await useAdvanced(page);
    const employees = page.locator("#applicant-0-employees");
    await employees.fill("499.5");
    await expect.poll(async () => ((await scenarioOf(page)).applicants as Record<string, unknown>[])[0].employees).toBe(499.5);
    await employees.fill("-3");
    await expect(page.locator("#applicant-0-employees-error")).toHaveText("Enter 0 or more.");
    await expect(employees).toHaveAttribute("aria-invalid", "true");
    await expect.poll(async () => ((await scenarioOf(page)).applicants as Record<string, unknown>[])[0].employees).toBeUndefined();
  });

  test("a scenario the engine cannot calculate shows a message and the page stays usable", async ({ page }) => {
    const errors = errorsOf(page);
    const { intl_filing_date: _date, ...rest } = FULL_SCENARIO;
    const far = { ...rest, priority_date: "9999-12-31" };
    await open(page, encode(far));
    await expect(page.locator("#results")).toContainText(CALC_ERROR);
    await useAdvanced(page);
    await page.locator("#priority-date").fill("2026-03-02");
    await expect(page.locator("#results")).not.toContainText(CALC_ERROR);
    await expect(page.locator("#results")).toContainText("USD");
    await expect.poll(async () => (await scenarioOf(page)).priority_date).toBe("2026-03-02");
    expect(errors).toEqual([]);
  });

  test("renewal checkbox and years field sit in a group named Renewal fees; years field reads Renewal fees for N years", async ({ page }) => {
    await open(page, encode(FULL_SCENARIO));
    const group = page.getByRole("group", { name: "Renewal fees" });
    await expect(group.getByRole("checkbox", { name: "Include renewal fees" })).toBeChecked();
    await expect(group.getByRole("spinbutton", { name: "Renewal fees for 7 years" })).toHaveValue("7");
    await page.locator("#years").fill("9");
    await expect(group.getByRole("spinbutton", { name: "Renewal fees for 9 years" })).toHaveValue("9");
    await group.getByRole("checkbox", { name: "Include renewal fees" }).uncheck();
    await expect(page.getByRole("group", { name: "Renewal fees" }).getByRole("checkbox")).not.toBeChecked();
    await expect(page.getByRole("spinbutton", { name: /Renewal fees for/ })).toHaveCount(0);
  });

  test("hostile hash (date 9999-12-31, a million years) is rejected and the page stays usable", async ({ page }) => {
    const errors = errorsOf(page);
    await open(page, encode({ ...FULL_SCENARIO, priority_date: "9999-12-31", years_budgeted: 1_000_000 }));
    await expect(page.getByText(NOTICE_BAD_HASH)).toBeVisible();
    await expect(page.locator("#results")).not.toContainText(CALC_ERROR);
    const scenario = await scenarioOf(page);
    expect(scenario.years_budgeted).not.toBe(1_000_000);
    await page.getByLabel("Office A", { exact: true }).check();
    await expect(page.locator("#results")).toContainText("USD");
    expect(errors).toEqual([]);
  });

  test("invalid date or years: field marked invalid, scenario kept, field restored on blur", async ({ page }) => {
    await open(page);
    const before = await scenarioOf(page);
    await useAdvanced(page);
    const date = page.locator("#priority-date");
    await date.evaluate((input: HTMLInputElement) => {
      input.focus();
      input.value = "20266-03-02";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(date).toHaveAttribute("aria-invalid", "true");
    expect(await date.evaluate((input: HTMLInputElement) => input.validationMessage)).not.toBe("");
    await page.locator("#years").focus();
    await expect(date).toHaveValue(String(before.priority_date));
    await expect(date).not.toHaveAttribute("aria-invalid", "true");

    const years = page.locator("#years");
    await years.fill("0");
    await expect(years).toHaveAttribute("aria-invalid", "true");
    await years.fill("500");
    await expect(years).toHaveAttribute("aria-invalid", "true");
    expect(await years.evaluate((input: HTMLInputElement) => input.validationMessage)).toContain("1");
    await page.locator("#display-currency").focus();
    await expect(years).toHaveValue(String(before.years_budgeted));
    await expect(years).not.toHaveAttribute("aria-invalid", "true");
    expect((await scenarioOf(page)).years_budgeted).toBe(before.years_budgeted);
    expect((await scenarioOf(page)).priority_date).toBe(before.priority_date);
  });

  test("authorities without an approved file are shown disabled, never selectable", async ({ page }) => {
    await open(page);
    await expect(page.locator("#ro option[value=JP]")).toHaveText("Japan: Japan Office (not covered yet)");
    await expect(page.locator("#ro option[value=JP]")).toBeDisabled();
    // RO/XB: the only competent ISA (JP) is not covered -> one disabled placeholder and a Guide hint
    await page.locator("#ro").selectOption("XB");
    await expect(page.locator("#isa option")).toHaveCount(1);
    await expect(page.locator("#isa option")).toBeDisabled();
    await expect(page.locator("#isa-none")).toContainText("No covered authority yet: see the Guide");
    await expect(page.locator("#isa-none a")).toHaveAttribute("href", /guide\.example\.org/);
    await expect.poll(async () => (await scenarioOf(page)).isa).toBeUndefined();
  });

  test("searching authorities are compared under their select, and the choice is marked", async ({ page }) => {
    await open(page);
    await expect(page.locator("#isa-about")).toContainText("Search fee:");
    const chosen = await page.locator("#isa option:checked").innerText();
    const fold = page.locator(".isa-compare");
    if (!(await fold.evaluate((node: HTMLDetailsElement) => node.open))) await fold.locator("> summary").click();
    await expect(fold.locator(".isa-card")).toHaveCount(await page.locator("#isa option:not([disabled])").count());
    await expect(fold.locator(".isa-card", { hasText: "(chosen)" })).toContainText(chosen);
  });

  test("hints are tied to their controls", async ({ page }) => {
    await open(page);
    await useAdvanced(page);
    await page.getByLabel("Add international preliminary examination (optional, PCT Chapter II)").check();
    for (const id of ["applicant-0-nationality", "applicant-0-residence"]) {
      const hint = await page.locator(`#${id}`).getAttribute("aria-describedby");
      await expect(page.locator(`#${hint}`)).toContainText("Questions appear as the chosen offices need them.")
      await expect(page.locator(`#${hint}`)).not.toContainText("two-letter");
    }
    for (const id of ["isa", "ipea", "sis"]) {
      await expect(page.locator(`#${id}`)).toHaveAttribute("aria-describedby", "authority-note");
    }
  });

  test("results announce a short summary after input settles", async ({ page }) => {
    await open(page);
    await expect(page.locator("#results")).not.toHaveAttribute("aria-live", /.*/);
    const summary = page.locator("#results-summary");
    await expect(summary).toHaveAttribute("aria-live", "polite");
    await expect(summary).toHaveText("");
    await page.locator("#years").focus();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.type("5");
    await expect.poll(async () => (await scenarioOf(page)).years_budgeted).toBe(5);
    await expect(summary).toHaveText("");
    await page.keyboard.press("Tab");
    await expect(summary).not.toHaveText("");
  });

  test("switching PCT to direct sets the first filing office from the offices chosen", async ({ page }) => {
    const { ipea: _i, sis: _s, isa: _a, ...rest } = FULL_SCENARIO;
    await open(page, encode({ ...rest, ro: "XB", chapter2: false, iper_favourable: undefined, offices: ["XA", "XB"], ep_states: [], up_requested: false }));
    expect((await scenarioOf(page)).ro).toBe("XB");
    await page.locator("#route").selectOption("direct");
    await expect.poll(async () => (await scenarioOf(page)).ro).toBe("XA");
  });

  test("a hash that is not a scenario is ignored", async ({ page }) => {
    await open(page, "#results");
    await expect(page.getByText(NOTICE_BAD_HASH)).toBeHidden();
    await page.locator("#years").fill("4");
    await expect.poll(async () => (await scenarioOf(page)).years_budgeted).toBe(4);
    await page.evaluate(() => {
      location.hash = "#results";
    });
    await expect(page.getByText(NOTICE_BAD_HASH)).toBeHidden();
    await expect(page.locator("#years")).toHaveValue("4");
  });
});

test("office thresholds, applicant kind and filing language narrow company questions", async ({ page }) => {
  // Mock approvals in this browser only. The served dataset stays gated.
  await page.route("**/data/offices.json", async (route) => {
    const response = await route.fetch();
    const offices = await response.json();
    for (const office of offices) office.gate.approved_on = "2026-12-01";
    await route.fulfill({ response, json: offices });
  });
  await setApplicantDiscounts(page, true);
  await page.goto("/?view=standard");
  await page.locator("#route").selectOption("direct");
  const size = page.locator("#applicant-0-size");
  await useAdvanced(page);
  const values = () => size.locator("option:enabled").evaluateAll((items) => items.map((item) => (item as HTMLOptionElement).value));
  await expect(page.locator("#applicant-0-nationality")).toHaveCount(0);
  await expect(page.locator("#count-claims_total")).toHaveCount(0);
  await page.locator("#office-US").check();
  expect(await values()).toEqual(["", "micro", "smallUnder25", "small25", "medium", "large"]);
  const criteria = page.locator("#applicants .size-criteria li");
  await size.selectOption("large");
  await expect(criteria).toHaveCount(0);
  await size.selectOption("medium");
  await expect(criteria).toHaveText(["United States Patent and Trademark Office: 60% off most fees. Small entity: an individual, a non-profit, a university, or a company with up to 500 employees. The invention must not be licensed to a larger company."]);
  await expect(page.locator("#applicant-0-gross_income_usd")).toHaveCount(0); // never asked: the size choice decides
  await expect(size.locator('option[value="small25"]')).toHaveAttribute("title", /United States Patent and Trademark Office: 60% off most fees/);
  await page.locator("#office-EP").check();
  expect(await values()).toEqual(["", "micro", "smallUnder25", "small25", "medium", "large"]);
  await expect(size).toHaveValue("medium");
  await page.locator("#up-requested").check();
  await page.locator("#language").selectOption("es");
  await size.selectOption("micro");
  await expect(criteria.filter({ hasText: "European Patent Office: 30% off most fees" })).toHaveCount(1);
  await expect(criteria.filter({ hasText: "80% off most fees" })).toHaveCount(1);
  await expect(page.locator("#applicant-0-residence")).toBeVisible();
  await page.locator("#applicant-0-kind").selectOption("university");
  await expect(size).toHaveCount(0);
  await expect(page.locator("#applicant-0-employees")).toHaveCount(0);
  await expect(page.locator("#results tr.office-row").first()).toBeVisible();
});

// Real data with every office approved in this browser only (the served dataset stays gated): the European patent's
// fee conditions name languages, so the filing language is asked.
for (const language of ["e", "en_US", ""]) {
  test(`a saved filing language of "${language}" renders the form and the link keeps it`, async ({ page }) => {
    await page.route("**/data/offices.json", async (route) => {
      const response = await route.fetch();
      const offices = await response.json();
      for (const office of offices) office.gate.approved_on = "2026-12-01";
      await route.fulfill({ response, json: offices });
    });
    await setApplicantDiscounts(page, true);
    await page.goto("/?view=standard");
    await page.locator("#route").selectOption("direct");
    await page.locator("#office-EP").check();
    await page.locator("#up-requested").check();
    const saved = { ...(await scenarioOf(page)), language };
    await page.evaluate((hash) => (location.hash = hash), encode(saved));
    await page.reload();
    await expect(page.locator("#scenario-form")).toHaveAttribute("data-ready", "true");
    await useAdvanced(page);
    await expect(page.locator("#language")).toBeVisible();
    await expect(page.locator("#language")).toHaveValue(language);
    await expect(page.locator("#language option:checked")).toHaveText(language === "" ? "Not answered" : language);
    expect((await scenarioOf(page)).language).toBe(language);
  });
}

// Real data with every office approved in this browser only: what-to-count hints appear while the field has focus.
test("what-to-count hints show only while the field has focus; priority claims start at 0", async ({ page }) => {
  await page.route("**/data/offices.json", async (route) => {
    const response = await route.fetch();
    const offices = await response.json();
    for (const office of offices) office.gate.approved_on = "2026-12-01";
    await route.fulfill({ response, json: offices });
  });
  await setApplicantDiscounts(page, true);
  await page.goto("/?view=standard");
  await page.locator("#route").selectOption("direct");
  await useAdvanced(page);
  await page.locator("#office-CN").check();
  const priority = page.locator("#count-priority_claims");
  await expect(priority).toHaveValue("0");
  const drawings = page.locator("#count-drawings_sheets");
  const drawingsHint = page.locator("#count-drawings_sheets-focus-hint");
  await expect(drawingsHint).toBeHidden();
  await drawings.focus();
  await expect(drawingsHint).toBeVisible();
  await expect(drawingsHint).toHaveText("Pages that hold drawings, each counted as one page. Fees: China: for each one after the 30th, counted together with the pages of description.");
  await priority.focus();
  await expect(page.locator("#count-priority_claims-focus-hint")).toContainText("Enter 0 if none.");
  await drawings.focus();
  await expect(drawings).toHaveAttribute("aria-describedby", /count-drawings_sheets-focus-hint/);
  await priority.focus();
  await page.mouse.move(0, 0);
  await expect(drawingsHint).toBeHidden();
  await page.locator("#office-CN").uncheck();
  await page.locator("#office-US").check();
  await page.locator("#applicant-0-kind").selectOption("natural_person");
  const prior = page.locator("#applicant-0-prior_us_applications");
  const priorHint = page.locator("#applicant-0-prior_us_applications-focus-hint");
  await expect(priorHint).toBeHidden();
  await prior.focus();
  await expect(priorHint).toContainText("Not counted: provisional applications");
  await expect(priorHint).toContainText("More than 4 counted: no micro entity reduction.");
  await expect(prior).toHaveAttribute("aria-describedby", /applicant-0-prior_us_applications-error .*focus-hint/);
});

// Real data with every office approved in this browser only: per-office counts show the inherited number.
test("per-office claims show the general number until changed; clearing goes back to it", async ({ page }) => {
  await page.route("**/data/offices.json", async (route) => {
    const response = await route.fetch();
    const offices = await response.json();
    for (const office of offices) office.gate.approved_on = "2026-12-01";
    await route.fulfill({ response, json: offices });
  });
  await page.goto("/?view=standard");
  await page.locator("#route").selectOption("direct");
  await useAdvanced(page);
  await page.locator("#office-EP").check();
  await page.locator("#office-CN").check();
  const general = page.locator("#count-claims_total");
  await general.fill("25");
  await general.press("Tab");
  // leaving the field redraws the form: the edit's announcement stays
  await expect(page.locator("#live-status")).toContainText("Your change updated");
  const ep = page.locator("#override-EP-counts-claims_total");
  const cn = page.locator("#override-CN-counts-claims_total");
  await expect(ep).toHaveValue("25");
  await expect(cn).toHaveValue("25");
  await expect(ep).toHaveClass(/inherited/);
  await ep.fill("30");
  await ep.press("Tab");
  await expect(ep).toHaveValue("30");
  await expect(ep).not.toHaveClass(/inherited/);
  await expect(cn).toHaveValue("25");
  await general.fill("12");
  await general.press("Tab");
  await expect(cn).toHaveValue("12");
  await expect(ep).toHaveValue("30");
  await ep.fill("");
  await ep.press("Tab");
  await expect(ep).toHaveValue("12");
  await expect(ep).toHaveClass(/inherited/);
});

test("folding and filtering keep advanced selections and the estimate intact", async ({ page }) => {
  await open(page);
  await useAdvanced(page);
  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(page.locator("#route")).toBeHidden();
  await page.locator("#toggle-national-fees").click();
  const search = page.locator("#office-filter");
  await search.fill("xa");
  await expect(page.locator("#office-XB")).toBeHidden();
  await page.locator("#office-XA").check();
  await expect(search).toHaveValue("xa");
  await expect(page.locator("#toggle-route")).toHaveAttribute("aria-expanded", "false");
  await search.fill("Office B");
  await expect(page.locator("#office-XB")).toBeVisible();
  await expect(page.locator("#results tr.office-row[data-office=XA]")).toBeVisible();
  await search.fill("");
  await expect(page.locator("#office-XA")).toBeChecked();
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(page.locator("#route")).toBeVisible();
  await expect(page.locator("#count-claims_total")).toBeVisible();
});

test("mobile navigation preserves the scenario and the totals caption fits one line", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, encode(FULL_SCENARIO));
  const before = page.url();
  await page.getByRole("button", { name: "View estimate" }).click();
  await expect(page.locator("#results h2")).toBeInViewport();
  const caption = page.locator("#results .totals-caption");
  expect(await caption.evaluate(el => {
    const text = document.createRange();
    text.selectNodeContents(el);
    return text.getClientRects().length;
  })).toBe(1);
  await page.getByRole("button", { name: "Edit inputs" }).click();
  await expect(page.locator("#scenario-form > fieldset").first()).toBeInViewport();
  expect(page.url()).toBe(before);
});
