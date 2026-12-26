import { startPreview } from "./ui/preview";
import { forProtection, standardFees } from "./engine/protection";
import { calculate, type Result } from "./engine/calculate";
import { loadDataset } from "./engine/load";
import type { Dataset, Scenario } from "./engine/types";
import { everyOfficeWithFeesApproved } from "./offices";
import { changedChoices, countryCodes, normalise } from "./ui/choices";
import { type BarActions, removeActive, renderCompare, renderScenarioBar, scenarioName } from "./ui/compare";
import { downloadCsv, exportActions, renderPrintBudget } from "./ui/export";
import { type FormContext, renderForm } from "./ui/form";
import { announce, announced } from "./ui/live";
import { type Changes, changeSummary, diffResults, hasChanges, showChanges } from "./ui/changes";
import { calculationProblem, type OfficeRow, officeRows, renderProblem, renderResults, summaryLine } from "./ui/results";
import {
  COMPARE_PREFIX,
  type Comparison,
  decodeComparison,
  defaultScenario,
  encodeComparison,
  type FactDefinitions,
  HASH_PREFIX,
  RATE_BASE_CURRENCY,
  todayIso,
} from "./ui/state";
import { ADVANCED, effectiveScenario, simpleFees, VERSION_TEXT, versionData } from "./ui/version";

const DATA = "data";
const EXPORTS_UNAVAILABLE = "Exports are available once this scenario can be calculated.";

// Preparation notice is visible in the HTML by default (fail-safe): hidden only once every office with a fee file is
// approved. The disclaimer (index.html) always shows.
async function start(): Promise<void> {
  const notice = document.getElementById("preparation-notice");
  let approved = false;
  try {
    const [offices, index] = await Promise.all([fetch(`${DATA}/offices.json`), fetch(`${DATA}/index.json`)]);
    if (offices.ok && index.ok) approved = everyOfficeWithFeesApproved(await offices.json(), await index.json());
  } catch {
    approved = false;
  }
  if (notice) notice.hidden = approved;
  document.body.dataset.state = "ready";
}

async function loadFacts(): Promise<FactDefinitions> {
  const response = await fetch(`${DATA}/facts.json`);
  if (!response.ok) throw new Error(`could not load ${DATA}/facts.json: status ${response.status}`);
  return (await response.json()) as FactDefinitions;
}

// Form + results + comparison: the scenarios live in the URL hash only; every change recalculates once per animation
// frame, the engine once per scenario. The hash is written only when every scenario calculated; the live summary
// (active scenario) is updated only after a "change" (input settled).
async function startCalculator(): Promise<void> {
  const form = document.getElementById("scenario-form") as HTMLFormElement | null;
  const results = document.getElementById("results");
  const bar = document.getElementById("scenario-bar");
  const compare = document.getElementById("compare");
  const hashNotice = document.getElementById("hash-notice");
  const linkNotice = document.getElementById("link-notice");
  const summary = document.getElementById("results-summary");
  const printBudget = document.getElementById("print-budget");
  if (!form || !results || !bar || !compare) return;
  let context: FormContext;
  let standard: Dataset; // standard fees: the simple version's data (and every version's when applicant_discounts is off)
  try {
    const [data, facts] = await Promise.all([loadDataset(DATA), loadFacts()]);
    // discounts on: simple drops only applicant-dependent reductions; off: every version calculates standard fees
    standard = data.settings.applicant_discounts ? simpleFees(data) : standardFees(data);
    context = { data: data.settings.applicant_discounts ? data : standard, facts, countries: countryCodes(data) };
  } catch {
    const message = document.createElement("p");
    message.textContent = "The fee data could not be loaded. Reload the page to try again.";
    results.replaceChildren(message);
    return;
  }
  const today = todayIso();
  // A link's scenarios made consistent with today's data; whatever that changed is named in the link notice (the URL
  // is then rewritten with the changed scenarios).
  const fromHash = (hash: string): Comparison => {
    const read = decodeComparison(hash, context.facts, context.data.settings);
    if (hashNotice) hashNotice.hidden = read !== "invalid";
    const scenarios = typeof read === "string" ? [] : read.scenarios.map((s) => normalise(s, context.data));
    if (linkNotice) {
      const changes = typeof read === "string" ? [] : read.scenarios.flatMap((before, index) => {
        const list = changedChoices(before, scenarios[index], context.data);
        if (list.length === 0) return [];
        return [read.scenarios.length > 1 ? `${scenarioName(before, index)}: ${list.join("; ")}` : list.join("; ")];
      });
      linkNotice.textContent = changes.length > 0 ? `Changed from the saved link: ${changes.join(". ")}.` : "";
      linkNotice.hidden = changes.length === 0;
    }
    if (typeof read === "string") return { active: 0, scenarios: [defaultScenario(context.data, context.facts, today)] };
    return { active: read.active, scenarios };
  };
  // A fragment link would overwrite the saved scenario in the URL.
  const navigation = document.createElement("nav");
  navigation.className = "calculator-nav";
  navigation.setAttribute("aria-label", "Calculator");
  for (const [label, target] of [["Edit inputs", form], ["View estimate", results]] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => {
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    });
    navigation.append(button);
  }
  form.before(navigation);
  let comparison = fromHash(location.hash);
  let pending = false;
  let readSummary = false;
  // What the next refresh shows: "edit" = a form edit (compare with the calculation before it and mark what changed),
  // "replace" = the scenario was replaced (version, scenario tab, link: nothing marked), "same" = a repeat
  // (a field's "change" after its "input": the last marks stay).
  let mode: "edit" | "replace" | "same" = "replace";
  let earlier: { result: Result; rows: OfficeRow[] } | null = null;
  let lastChanges: Changes | null = null;
  let formSpoke = false; // the edit itself announced something (the form): that stays, the change summary is not announced over it

  // Re-renders, then puts focus back on the element with the same id; gone -> a removed applicant row -> "Add
  // applicant", a removed tab or the Remove button -> the pressed version button.
  const fallback = (id: string): string | null =>
    id.startsWith("applicant-")
      ? "add-applicant"
      : id.startsWith("scenario-tab-") || id === "remove-scenario"
        ? (bar.querySelector<HTMLElement>('.version-choice [aria-pressed="true"]')?.id ?? null)
        : null;
  const keepingFocus = (draw: () => void) => {
    const focused = document.activeElement?.id;
    draw();
    if (!focused) return;
    const other = fallback(focused);
    (document.getElementById(focused) ?? (other ? document.getElementById(other) : null))?.focus();
  };
  const drawBar = () => renderScenarioBar(bar, comparison, actions);

  const refresh = () => {
    const outcomes: (Result | null)[] = [];
    // Date of this calculation: also the date of its CSV and printed fee calculation (a tab left open past midnight moves on).
    const calculatedOn = todayIso();
    // As calculated: a simple scenario with its advanced values at the defaults, on standard fees. The hash keeps the real ones.
    const scenarios = comparison.scenarios.map((s) => effectiveScenario(s, context.data, calculatedOn, context.facts));
    const datasets = comparison.scenarios.map((s) => versionData(s, context.data, standard));
    let line = "";
    let shownResult = null as { result: Result; rows: OfficeRow[] } | null; // set in the loop below
    // Export buttons: every scenario of this refresh; outcomes is complete by the time one is pressed.
    const exportButtons = (disabledReason?: string) =>
      exportActions(
        () => downloadCsv(scenarios, outcomes, datasets, context.facts, calculatedOn),
        () => window.print(),
        disabledReason,
      );
    let pickedCurrency = false; // an automatic display currency changed: the form's menu is redrawn
    scenarios.forEach((first, index) => {
      try {
        let scenario = first;
        let result = calculate(scenario, datasets[index], calculatedOn);
        // Automatic display currency: every fee in one currency -> that currency, no conversion; else the rate base.
        const stored = comparison.scenarios[index];
        const feeCurrencies = Object.keys(result.totals.by_currency);
        const wanted = feeCurrencies.length === 1 ? feeCurrencies[0] : RATE_BASE_CURRENCY;
        if (stored.display_currency_auto && wanted !== scenario.display_currency) {
          stored.display_currency = wanted;
          scenario = scenarios[index] = { ...scenario, display_currency: wanted };
          result = calculate(scenario, datasets[index], calculatedOn);
          pickedCurrency = true;
        }
        outcomes.push(result);
        if (index !== comparison.active) return;
        const shownData = forProtection(scenario, datasets[index]);
        renderResults(result, shownData, scenario, context.facts, exportButtons(), forProtection(scenario, context.data));
        shownResult = { result, rows: officeRows(result, shownData, scenario) };
        line = summaryLine(result);
      } catch (error) {
        outcomes.push(null);
        if (index !== comparison.active) return;
        line = calculationProblem(error);
        renderProblem(line, exportButtons(EXPORTS_UNAVAILABLE));
      }
    });
    if (pickedCurrency) render();
    if (mode === "replace" || !shownResult) lastChanges = null;
    else if (mode === "edit" && earlier) lastChanges = diffResults(earlier.result, shownResult.result, earlier.rows, shownResult.rows);
    if (shownResult && lastChanges) {
      showChanges(results, lastChanges);
      if (mode === "edit" && !formSpoke) announce(hasChanges(lastChanges) ? changeSummary(lastChanges).text : ""); // silence when nothing changed
    }
    earlier = shownResult;
    if (mode === "edit") formSpoke = false;
    mode = "same";
    if (outcomes.every((result) => result !== null)) history.replaceState(null, "", encodeComparison(comparison));
    renderCompare(compare, { ...comparison, scenarios }, outcomes, context.data); // as calculated: notes match the totals
    if (printBudget) renderPrintBudget(printBudget, scenarios, outcomes, datasets, context.facts, calculatedOn, context.data);
    if (bar.contains(document.activeElement)) keepingFocus(drawBar);
    else drawBar();
    if (readSummary && summary) summary.textContent = line;
    readSummary = false;
  };
  const schedule = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      refresh();
    });
  };
  const render = () =>
    keepingFocus(() => {
      renderForm(form, comparison.scenarios[comparison.active], context, update);
      drawBar();
    });
  function update(change: (s: Scenario) => void, rerender: boolean): void {
    const said = announced();
    const before = JSON.stringify(comparison.scenarios[comparison.active]);
    change(comparison.scenarios[comparison.active]);
    // a redraw that changed nothing (a field's "change" after its "input"): the last marks stay
    mode = JSON.stringify(comparison.scenarios[comparison.active]) === before ? "same" : "edit";
    formSpoke = announced() !== said;
    if (linkNotice) linkNotice.hidden = true; // the visitor's edit makes the scenario theirs: the link's changes are past
    if (rerender) {
      comparison.scenarios[comparison.active] = normalise(comparison.scenarios[comparison.active], context.data);
      render();
    }
    schedule();
  }
  // Bar actions re-render the form for the (new) active scenario; the limit message shows until the next action. Each
  // outcome is announced through the page's one live region.
  const act = (change: () => string) => {
    const said = change();
    mode = "replace";
    render();
    schedule();
    announce(said);
  };
  const shown = () => `${scenarioName(comparison.scenarios[comparison.active], comparison.active)} shown.`;
  const actions: BarActions = {
    select: (index) =>
      act(() => {
        comparison.active = index;
        return shown();
      }),
    remove: () =>
      act(() => {
        const removed = scenarioName(comparison.scenarios[comparison.active], comparison.active);
        removeActive(comparison);
        return `${removed} removed. ${shown()}`;
      }),
    version: (version) =>
      act(() => {
        const active = comparison.scenarios[comparison.active];
        if (version === ADVANCED) active.version = ADVANCED;
        else delete active.version;
        // into advanced: drop answers its questions no longer ask (kept unchecked while simple)
        comparison.scenarios[comparison.active] = normalise(active, context.data);
        return `${VERSION_TEXT[version]} version.`;
      }),
  };


  form.addEventListener("submit", (event) => event.preventDefault());
  form.addEventListener("change", () => {
    readSummary = true;
    schedule();
  });
  // Another kind of hash (an in-page anchor) leaves the scenarios as they are.
  // The event's own URL: a recalculation pending from an earlier edit may already have rewritten location.hash.
  window.addEventListener("hashchange", (event) => {
    const hash = new URL(event.newURL).hash;
    if (!hash.startsWith(HASH_PREFIX) && !hash.startsWith(COMPARE_PREFIX)) return;
    comparison = fromHash(hash);
    mode = "replace";
    render();
    refresh();
  });
  render();
  refresh();
  form.dataset.ready = "true";
}

startPreview();
void start();
void startCalculator();
