import { countryCode, countryOf } from "../regions";
import { isRose } from "./preview";
import { KIND_TEXT } from "./summary";
export { KIND_TEXT };
import { codesFor } from "../engine/calculate";
import { forProtection, supportsModel, utilityTerm } from "../engine/protection";
import type { Applicant, Counts, Dataset, Office, Scenario } from "../engine/types";
import {
  applicantFieldsAsked,
  sizeAsked,
  measuresAsked,
  routeFieldsAsked,
  sizeChoices,
  sizeCriteria,
  type SizeCriterion,
  selectedSize,
  authorities,
  authorityCode,
  covered,
  coveredByUnitaryPatent,
  coveredIn,
  directOnly,
  EP_CODE,
  epStates,
  extensionStates,
  ipeaChoices,
  memberStates,
  isaChoices,
  sisChoices,
  officesOfKind,
  unitaryOffice,
  usFavourableAsked,
} from "./choices";
import { feeText, offerFacts, plainName, searchOffers } from "./searchingAuthorities";
import { type CompanySize, isCompanySize, NEVER_ASKED, SIZE_CHOICES, SIZE_GROUPS, SIZE_LABELS, SIZE_FACTS, type SizeAnswer } from "../engine/size";
import { announce } from "./live";
import { ADVANCED, versionOf } from "./version";
import { COUNT_FIELDS, DEFAULT_LANGUAGE, type FactDefinitions, isRealDate, isYearsInRange, RATE_BASE_CURRENCY, todayIso } from "./state";

// Scenario form: fieldsets Route, National fees, Calculation; advanced version adds Applicants, Application size, Filing
// details, Application size by office (renderForm). Native controls, a label on each, DOM order = visual order. Text and number fields change the scenario in place;
// selects and checkboxes ask for a re-render (choices depend on them).

export interface FormContext {
  data: Dataset;
  facts: FactDefinitions;
  countries: string[];
}
// change: edits the scenario; rerender: true when other controls depend on the edited value.
export type Update = (change: (s: Scenario) => void, rerender: boolean) => void;

export const COUNT_LABELS: Record<keyof Counts, string> = {
  claims_total: "Claims in total",
  claims_independent: "Independent claims",
  claims_multiple_dependent: "Multiple dependent claims",
  pages_total: "Pages in total",
  pages_description: "Pages of description",
  sheets: "Sheets of the international application",
  drawings_sheets: "Pages of drawings",
  priority_claims: "Priority claims",
};
// What to count, shown while the field has focus; thresholds come from the fees that read the count.
const ordinal = (n: number) => `${n}${["th", "st", "nd", "rd"][n % 100 >= 11 && n % 100 <= 13 ? 0 : Math.min(n % 10, 4) % 4] ?? "th"}`; // format
// What each count means (Lina 2026-12-16: "add some explanation when people try to fill them").
const COUNT_MEANING: Record<keyof Counts, string> = {
  claims_total: "All claims, independent and dependent, as filed.",
  claims_independent: "Claims that stand alone and do not refer to another claim.",
  claims_multiple_dependent: "Claims that refer to more than one other claim, for example \"as in claim 1 or 2\".", // format
  pages_total: "Every page of the application: description, claims, abstract and drawings.",
  pages_description: "Pages of the description only, without claims, abstract or drawings.",
  drawings_sheets: "Pages that hold drawings, each counted as one page.",
  sheets: "Every sheet of the international application as filed: request, description, claims, abstract and drawings.",
  priority_claims: "Earlier applications whose filing date you claim (priority), usually filed up to a year before. Enter 0 if none.",
};

// Office's short name in a hint: the country (CN -> China), else the office's own name (EP, IB, RO-xx).
function hintOfficeName(code: string, data: Pick<Dataset, "offices">): string {
  if (/^[A-Z][A-Z]$/.test(countryCode(code)) && code !== "EP" && code !== "UP") return regionName(code); // format
  return data.offices.find((office) => office.code === code)?.name ?? code;
}

const UNIT_OF: Record<keyof Counts, string> = {
  claims_total: "claims", claims_independent: "claims", claims_multiple_dependent: "claims", pages_total: "pages",
  pages_description: "pages", drawings_sheets: "pages", sheets: "sheets", priority_claims: "claims",
};

// Which chosen offices charge by this count, from the fee data: "China: for each one after the 10th".
function chargedBy(key: keyof Counts, s: Scenario, data: Dataset): string[] {
  const parts: string[] = [];
  for (const code of codesFor(s, data)) {
    const fees = data.files[code]?.fees.filter((fee) => fee.quantity && [fee.quantity.measure].flat().includes(key)) ?? [];
    if (fees.length === 0) continue;
    const quantity = fees.reduce((lowest, fee) => (fee.quantity!.over < lowest.over ? fee.quantity! : lowest), fees[0].quantity!);
    const others = [quantity.measure].flat().filter((measure) => measure !== key);
    const together = others.length ? `, counted together with the ${others.map((measure) => (COUNT_LABELS[measure as keyof Counts] ?? measure).toLowerCase()).join(" and ")}` : "";
    const rule = quantity.upto === 1 && quantity.over === 0
      ? "one fee if there is any"
      : quantity.block
        ? `for each ${quantity.block} ${UNIT_OF[key]} after the ${ordinal(quantity.over)}`
        : quantity.over === 0 ? "for each one" : `for each one after the ${ordinal(quantity.over)}`;
    parts.push(`${hintOfficeName(code, data)}: ${rule}${together}`);
  }
  return parts;
}

function countHint(key: keyof Counts, s: Scenario, data: Dataset): string {
  const charged = chargedBy(key, s, data);
  return charged.length ? `${COUNT_MEANING[key]} Fees: ${charged.join("; ")}.` : COUNT_MEANING[key];
}

// The limit a condition sets on a count fact ("lte N" in a reduction), so the hint never copies it from the data.
function limitText(fact: string, data: Dataset): string {
  let limit: number | undefined;
  const visit = (c: unknown): void => {
    if (!c || typeof c !== "object") return;
    const record = c as Record<string, unknown>;
    if (record.fact === fact && typeof record.lte === "number") limit = record.lte;
    for (const value of Object.values(record)) (Array.isArray(value) ? value : [value]).forEach(visit);
  };
  for (const file of Object.values(data.files)) for (const reduction of file.reductions) visit(reduction.eligibility);
  return limit === undefined ? "" : ` More than ${limit} counted: no micro entity reduction.`;
}

// Hint shown only while the field (or the hint) is in focus or under the pointer; always the input's description.
function focusHint(wrapper: HTMLElement, id: string, text: string): HTMLElement {
  const hint = element("p", { className: "hint focus-hint", id: `${id}-focus-hint`, textContent: text });
  wrapper.append(hint);
  const input = wrapper.querySelector("input, select");
  const ids = [input?.getAttribute("aria-describedby"), hint.id].filter(Boolean).join(" ");
  input?.setAttribute("aria-describedby", ids);
  return wrapper;
}

export const ROUTE_TEXT: Record<string, string> = {
  pct: "PCT international application",
  direct: "Direct filing at each office",
};
const FORMAT_TEXT: Record<string, string> = { xml: "Electronic (XML)", pdf: "Electronic (PDF)", paper: "Paper" };
const AUTHORITY_NOTE = "Language, quota and nationality limits are not checked: see the Guide.";
const RECEIVING_HINT = "File where an applicant is a national or resident, or with the International Bureau of WIPO, open to applicants of every PCT country.";
const SEARCH_HINT = "Those your receiving Office accepts, lowest search fee first. Open one for languages, refunds and limits.";
const IB_SEARCH_HINT = "With the International Bureau, you can use only the authorities that the Office of your own country accepts. Lowest search fee first.";
const NOT_COVERED = " (not covered yet)";
const NO_COVERED_AUTHORITY = "No covered authority yet";
const ATTORNEY_SECTION = "Attorney and agent fees";
const COUNTRY_HINT_ID = "country-hint";
const AUTHORITY_NOTE_ID = "authority-note";
const NOTHING = "";
const ANSWER_TEXT = { unanswered: "Not answered", yes: "Yes", no: "No" };
const ANSWER_YES = "yes";
const ANSWER_NO = "no";

type Child = Node | string;
type Tag = keyof HTMLElementTagNameMap;

function element<K extends Tag>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: Child[] = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function fieldset(legend: string, children: Child[], className = ""): HTMLFieldSetElement {
  return element("fieldset", { className }, [element("legend", { textContent: legend }), ...children]);
}

function field(id: string, label: string, control: HTMLElement, className = "field"): HTMLDivElement {
  control.id = id;
  return element("div", { className }, [element("label", { htmlFor: id, textContent: label }), control]);
}

function checkbox(id: string, label: string, checked: boolean, update: Update, set: (s: Scenario, on: boolean) => void, disabled = false) {
  const input = element("input", { type: "checkbox", checked, disabled });
  input.addEventListener("change", () => update((s) => set(s, input.checked), true));
  input.id = id;
  return element("div", { className: "field field-check" }, [input, element("label", { htmlFor: id, textContent: label })]);
}

interface Option {
  value: string;
  text: string;
  disabled?: boolean; // shown, never selectable (authority not covered yet)
  group?: string; // options of one group follow each other; drawn under its heading
}

function select(id: string, label: string, options: Option[], value: string, update: Update, set: (s: Scenario, v: string) => void) {
  const choice = (option: Option) =>
    element("option", { value: option.value, textContent: option.text, disabled: option.disabled ?? false, selected: option.value === value });
  const control = element("select", {}, options.filter((option) => option.group === undefined).map(choice));
  for (const group of new Set(options.map((option) => option.group))) {
    if (group !== undefined) control.append(element("optgroup", { label: group }, options.filter((option) => option.group === group).map(choice)));
  }
  control.addEventListener("change", () => update((s) => set(s, control.value), true));
  return field(id, label, control);
}

// Yes/no question that may stay unanswered: "Not answered" -> undefined (unknown to the engine), Yes -> true, No -> false.
function answerSelect(id: string, label: string, value: unknown, update: Update, set: (s: Scenario, v: boolean | undefined) => void) {
  const options = [
    { value: NOTHING, text: ANSWER_TEXT.unanswered },
    { value: ANSWER_YES, text: ANSWER_TEXT.yes },
    { value: ANSWER_NO, text: ANSWER_TEXT.no },
  ];
  const current = value === true ? ANSWER_YES : value === false ? ANSWER_NO : NOTHING;
  return select(id, label, options, current, update, (s, v) => set(s, v === ANSWER_YES ? true : v === ANSWER_NO ? false : undefined));
}

const describedBy = (wrapper: HTMLElement, ids: string): HTMLElement => {
  wrapper.querySelector("input, select")?.setAttribute("aria-describedby", ids);
  return wrapper;
};

// Typed value checked on input: valid -> stored and sent; invalid -> field marked invalid with a plain message, the
// scenario keeps its value; on leaving the field an invalid entry is replaced by the stored value.
function guard(wrapper: HTMLDivElement, stored: string, problem: (raw: string) => string | null, commit: (raw: string) => void): HTMLDivElement {
  const input = wrapper.querySelector("input")!;
  const error = element("p", { className: "field-error", id: `${input.id}-error`, hidden: true });
  input.setAttribute("aria-describedby", error.id);
  let last = stored;
  const mark = (message: string) => {
    input.setCustomValidity(message);
    error.textContent = message;
    error.hidden = message === NOTHING;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  };
  input.addEventListener("input", () => {
    const message = problem(input.value);
    mark(message ?? NOTHING);
    if (message !== null) return;
    last = input.value;
    commit(input.value);
  });
  input.addEventListener("blur", () => {
    if (input.validity.customError) {
      input.value = last;
      mark(NOTHING);
    }
  });
  wrapper.append(error);
  return wrapper;
}

// Number field; blank -> undefined. Counts (whole) are cut to whole numbers, never below 0.
function numberField(
  id: string,
  label: string,
  value: number | undefined,
  update: Update,
  set: (s: Scenario, n: number | undefined) => void,
  placeholder = NOTHING,
) {
  const input = element("input", {
    type: "number",
    min: "0",
    step: "1",
    inputMode: "numeric",
    value: value === undefined ? NOTHING : String(value),
    placeholder,
  });
  input.addEventListener("input", () => {
    const n = input.value === NOTHING || Number.isNaN(input.valueAsNumber) ? undefined : Math.max(0, Math.trunc(input.valueAsNumber));
    update((s) => set(s, n), false);
  });
  return field(id, label, input);
}

const NEGATIVE_PROBLEM = "Enter 0 or more.";
const NUMBER_PROBLEM = "Enter a number.";

// Applicant fact (income, turnover, employees): the exact value typed, fractions kept, so a threshold test is never
// passed by rounding; negative or unreadable -> field invalid, the fact left unanswered.
function factNumberField(id: string, label: string, value: number | undefined, update: Update, set: (s: Scenario, n: number | undefined) => void) {
  const input = element("input", { type: "number", min: "0", step: "any", inputMode: "decimal", value: value === undefined ? NOTHING : String(value) });
  const error = element("p", { className: "field-error", id: `${id}-error`, hidden: true });
  input.setAttribute("aria-describedby", error.id);
  input.addEventListener("input", () => {
    const blank = input.value === NOTHING && !input.validity.badInput;
    const n = blank || Number.isNaN(input.valueAsNumber) ? undefined : input.valueAsNumber;
    const message = blank ? NOTHING : n === undefined ? NUMBER_PROBLEM : n < 0 ? NEGATIVE_PROBLEM : NOTHING;
    error.textContent = message;
    error.hidden = message === NOTHING;
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
    update((s) => set(s, message ? undefined : n), false);
  });
  const wrapper = field(id, label, input);
  wrapper.append(error);
  return wrapper;
}

function textField(id: string, label: string, value: string, update: Update, set: (s: Scenario, v: string) => void, props: Partial<HTMLInputElement> = {}) {
  const input = element("input", { type: "text", value, ...props });
  input.addEventListener("input", () => update((s) => set(s, input.value), false));
  return field(id, label, input);
}

const regionName = (code: string): string => countryOf(code) ?? code; // not a known code: shown as typed

// "Not answered", then countries by name; stored values stay two-letter codes. The current value is always listed.
export function countryOptions(codes: string[], current: string): Option[] {
  const all = new Set(codes);
  if (current) all.add(current);
  const named = [...all].map((code) => ({ value: code, text: regionName(code) }));
  named.sort((a, b) => a.text.localeCompare(b.text));
  return [{ value: NOTHING, text: ANSWER_TEXT.unanswered }, ...named];
}

function countryField(id: string, label: string, value: string, codes: string[], update: Update, set: (s: Scenario, v: string) => void) {
  return select(id, label, countryOptions(codes, value), value, update, set);
}

const DATE_PROBLEM = "Enter a real date, with a four-digit year.";
const DATE_MISSING = "Enter a date.";

// Date field; required -> blank is invalid, else blank clears the value (set receives ""). after: a further check of
// a real date (message or null).
function dateField(
  id: string,
  label: string,
  value: string,
  required: boolean,
  update: Update,
  set: (s: Scenario, v: string) => void,
  after: (raw: string) => string | null = () => null,
) {
  const input = element("input", { type: "date", value, required });
  const problem = (raw: string): string | null => {
    if (raw === NOTHING) return required ? DATE_MISSING : null;
    return isRealDate(raw) ? after(raw) : DATE_PROBLEM;
  };
  return guard(field(id, label, input), value, problem, (raw) => update((s) => set(s, raw), false));
}

const guideLink = (office: Office, text = office.name) => element("a", { href: office.guide_url, textContent: text });

function notCoveredList(id: string, offices: Office[]): HTMLElement[] {
  if (offices.length === 0) return [];
  const list = element("ul", {}, offices.map((office) => element("li", {}, [guideLink(office), " (see its Guide entry)"])));
  const long = offices.length > LISTED_FIRST.size; // a long list starts folded
  return [
    element("div", { id, className: "not-covered" }, long
      ? [element("details", {}, [element("summary", { textContent: `Not covered yet (${offices.length})` }), list])]
      : [element("h3", { textContent: "Not covered yet" }), list]),
  ];
}

// Covered authorities selectable; the others listed disabled as "(not covered yet)".
const authorityOptions = (offices: Office[]): Option[] =>
  offices.map((office) =>
    covered(office)
      ? { value: authorityCode(office), text: plainName(office) }
      : { value: authorityCode(office), text: plainName(office) + NOT_COVERED, disabled: true },
  );

// Receiving Offices: the busiest first, then every one by country.
const BUSIEST_RECEIVING = ["US", "CN", "JP", "KR", EP_CODE, "IB"];
export function receivingOptions(offices: Office[]): Option[] {
  const label = (office: Office): string => {
    const country = countryOf(authorityCode(office));
    const name = plainName(office);
    return country === undefined || country === name ? name : `${country}: ${name.replace(` (${country})`, "")}`;
  };
  const options = authorityOptions(offices).map((option, i) => ({ ...option, text: label(offices[i]) + (option.disabled ? NOT_COVERED : "") }));
  const busiest = BUSIEST_RECEIVING.flatMap((code) => options.filter((option) => option.value === code));
  const others = options.filter((option) => !busiest.includes(option)).sort((a, b) => a.text.localeCompare(b.text));
  return [...busiest.map((option) => ({ ...option, group: "Most used" })), ...others.map((option) => ({ ...option, group: "All others, A to Z" }))];
}

// The chosen searching authority in one line, and the ones this receiving Office accepts side by side (folded).
function searchingInfo(s: Scenario, data: Dataset): HTMLElement[] {
  if (s.isa === undefined) return [];
  const offers = searchOffers(s, data, todayIso());
  const chosen = offers.find((offer) => offer.code === s.isa);
  if (!chosen) return [];
  const languages = data.searching_authorities?.[chosen.code]?.languages;
  const about = [`Search fee: ${feeText(chosen, s.display_currency)}.`, languages ? `Searches in ${languages}.` : ""].filter(Boolean).join(" ");
  const line = element("p", { className: "hint", id: "isa-about", textContent: about });
  const cards = offers.map((offer) => {
    const office = data.offices.find((o) => o.code === `ISA-${offer.code}`);
    const facts = element("dl", {}, offerFacts(offer, s, data).flatMap(([term, text]) => [element("dt", { textContent: term }), element("dd", { textContent: text })]));
    const name = element("span", { textContent: offer.code === s.isa ? `${offer.name} (chosen)` : offer.name });
    const card = element("details", { className: "isa-card", open: offers.length === 1 }, [
      element("summary", {}, [name, element("span", { className: "isa-fee", textContent: feeText(offer, s.display_currency) })]),
      facts,
    ]);
    if (office) card.append(element("p", { className: "hint" }, [guideLink(office, `Guide: ${offer.name}`)]));
    card.dataset.isa = offer.code;
    return card;
  });
  const fold = element("details", { className: "option-fold isa-compare" }, [
    element("summary", { textContent: offers.length === 1 ? "About this searching authority" : `Compare the searching authorities (${offers.length})` }),
    element("p", { className: "hint", textContent: offers.length === 1 ? "The only one your receiving Office accepts." : s.ro === "IB" ? IB_SEARCH_HINT : SEARCH_HINT }),
    ...cards,
  ]);
  fold.dataset.fold = "isa-compare";
  return [line, fold];
}

// Authority select (RO, ISA, IPEA). No covered choice -> one disabled placeholder and a hint with a Guide link.
function authoritySelect(
  id: string,
  label: string,
  offices: Office[],
  value: string | undefined,
  guide: Office | undefined,
  describe: string,
  update: Update,
  set: (s: Scenario, v: string) => void,
  options: Option[] = authorityOptions(offices),
): HTMLElement[] {
  if (offices.some(covered)) {
    return [describedBy(select(id, label, options, value ?? NOTHING, update, set), describe)];
  }
  const placeholder: Option = { value: NOTHING, text: NO_COVERED_AUTHORITY, disabled: true };
  const hintId = `${id}-none`;
  const hint = element("p", { className: "hint", id: hintId }, [`${NO_COVERED_AUTHORITY}: see the Guide.`]);
  if (guide) hint.append(" ", guideLink(guide, `Guide: ${guide.name}`));
  return [describedBy(select(id, label, [placeholder], NOTHING, update, set), hintId), hint];
}

// --- Applicants

function applicantField(s: Scenario, index: number, fact: string, context: FormContext, update: Update): HTMLElement {
  const definition = context.facts[`applicant.${fact}`];
  const id = `applicant-${index}-${fact}`;
  const label = capitalise(definition?.label ?? fact);
  const record = s.applicants[index] as unknown as Record<string, unknown>;
  const write = (target: Scenario, value: unknown) => {
    const applicant = target.applicants[index] as unknown as Record<string, unknown>;
    if (value === undefined) delete applicant[fact];
    else applicant[fact] = value;
  };
  if (definition?.type === "number") {
    const wrapper = factNumberField(id, label, record[fact] as number | undefined, update, write);
    return definition.hint ? focusHint(wrapper, id, definition.hint + limitText(`applicant.${fact}`, context.data)) : wrapper;
  }
  if (definition?.type === "boolean") {
    return answerSelect(id, label, record[fact], update, write);
  }
  if (definition?.type === "enum") {
    const options = [{ value: NOTHING, text: "Not answered" }, ...(definition.values ?? []).map((v) => ({ value: v, text: v }))];
    return select(id, label, options, String(record[fact] ?? NOTHING), update, (target, v) => write(target, v || undefined));
  }
  return textField(id, label, String(record[fact] ?? NOTHING), update, (target, v) => write(target, v || undefined));
}

// Company size: five plain choices, no numbers (engine/size.ts). Under it, and over each choice, the chosen
// offices' own criteria for that size: the visitor checks whether they qualify.
const criteriaText = (criteria: SizeCriterion[]): string =>
  criteria.map((item) => `${item.office}: ${item.saving}. ${item.who}`).join("\n");
const NO_SIZE_REDUCTION = "None of the chosen offices has a reduction for this size.";
// Old links' plain "small" (both small bands, before the split at 25 employees): its own option, kept until the
// visitor picks another; its criteria are those of both small bands.
const OLD_SMALL: SizeAnswer = "small";
const shownCriteria = (s: Scenario, data: Dataset, shown: SizeAnswer): SizeCriterion[] => {
  const seen = new Set<string>();
  return SIZE_GROUPS[shown].flatMap((band) => sizeCriteria(s, data, band)).filter((item) => {
    const key = criteriaText([item]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

function sizeField(index: number, applicant: Applicant, s: Scenario, data: Dataset, update: Update): HTMLElement {
  const choices = sizeChoices();
  const options: Option[] = [{ value: NOTHING, text: ANSWER_TEXT.unanswered }, ...choices.map((value) => ({ value, text: SIZE_LABELS[value] }))];
  const chosen = applicant.size && selectedSize(applicant.size, choices);
  const saved: SizeAnswer | undefined = chosen ?? (applicant.size === OLD_SMALL ? OLD_SMALL : undefined);
  if (saved === OLD_SMALL) options.splice(options.findIndex((option) => option.value === SIZE_GROUPS[OLD_SMALL][0]), 0, { value: OLD_SMALL, text: SIZE_LABELS[OLD_SMALL] }); // before the small bands
  const legacy = applicant.employees !== undefined || applicant.turnover_eur !== undefined || applicant.balance_sheet_eur !== undefined;
  if (legacy) options.push({ value: "saved", text: "Using saved company figures" });
  if (applicant.size && !saved) options.push({ value: "refine", text: "Choose a more specific size", disabled: true });
  const id = `applicant-${index}-size`;
  const wrapper = select(id, "Company size", options, saved ?? (legacy ? "saved" : applicant.size ? "refine" : NOTHING), update, (target, v) => {
    if (v === "saved" || v === "refine") return; // shown states, not answers: nothing to write
    const current = target.applicants[index];
    delete current.employees;
    delete current.turnover_eur;
    delete current.balance_sheet_eur;
    delete current.gross_income_usd;
    if (isCompanySize(v)) current.size = v;
    else delete current.size;
  });
  for (const option of wrapper.querySelectorAll("option")) {
    if (!(SIZE_CHOICES as string[]).includes(option.value)) continue;
    const criteria = sizeCriteria(s, data, option.value as CompanySize);
    option.title = criteria.length ? criteriaText(criteria) : NO_SIZE_REDUCTION; // shown on mouse-over
  }
  if (saved) {
    const criteria = shownCriteria(s, data, saved);
    const list = criteria.length
      ? element("ul", { className: "size-criteria" }, criteria.map((item) =>
        element("li", {}, [element("strong", { textContent: `${item.office}: ` }), `${item.saving}. ${item.who}`])))
      : element("p", { className: "size-criteria", textContent: NO_SIZE_REDUCTION });
    const note = element("div", { className: "hint", id: id + "-hint" }, [
      element("p", { textContent: `${SIZE_LABELS[saved]}: check the offices' own rules.` }), list]);
    wrapper.append(note);
    describedBy(wrapper, id + "-hint");
  }
  return wrapper;
}

function applicantsFieldset(s: Scenario, context: FormContext, update: Update): HTMLFieldSetElement {
  const kinds = context.facts["applicant.kind"]?.values ?? [];
  let needsCountries = false;
  const groups = s.applicants.map((applicant: Applicant, index) => {
    const number = index + 1;
    const asked = applicantFieldsAsked(s, context.data, applicant.kind, applicant.size);
    needsCountries ||= asked.has("nationality") || asked.has("residence");
    // facts.json order for the extra questions; the three company size numbers are one question
    const extra = Object.keys(context.facts)
      .filter((name) => name.startsWith("applicant.") && asked.has(name.slice("applicant.".length)))
      .map((name) => name.slice("applicant.".length))
      .filter((fact) => fact !== "nationality" && fact !== "residence" && !NEVER_ASKED.includes(`applicant.${fact}`))
      .filter((fact) => applicant.kind !== "company" || !(SIZE_FACTS as readonly string[]).includes(`applicant.${fact}`));
    const children: Child[] = [
      ...(s.applicants.length > 1 || applicant.name ? [textField(`applicant-${index}-name`, "Name (optional)", applicant.name ?? NOTHING, update, (target, v) => {
        if (v) target.applicants[index].name = v;
        else delete target.applicants[index].name;
      })] : []),
      select(
        `applicant-${index}-kind`,
        capitalise(context.facts["applicant.kind"]?.label ?? "kind"),
        kinds.map((kind) => ({ value: kind, text: KIND_TEXT[kind] ?? kind })),
        applicant.kind,
        update,
        (target, v) => (target.applicants[index].kind = v as Applicant["kind"]),
      ),
      ...(["nationality", "residence"] as const).filter((key) => asked.has(key)).map((key) =>
        describedBy(countryField(
          `applicant-${index}-${key}`, capitalise(context.facts[`applicant.${key}`]?.label ?? key),
          applicant[key], context.countries, update, (target, v) => (target.applicants[index][key] = v),
        ), COUNTRY_HINT_ID),
      ),
      ...(sizeAsked(asked, applicant.kind) ? [sizeField(index, applicant, s, context.data, update)] : []),
      ...extra.map((fact) => applicantField(s, index, fact, context, update)),
    ];
    if (s.applicants.length > 1) {
      const remove = element("button", { type: "button", id: `applicant-${index}-remove`, textContent: `Remove applicant ${number}` });
      remove.addEventListener("click", () => update((target) => target.applicants.splice(index, 1), true));
      children.push(remove);
    }
    return fieldset(`Applicant ${number}`, children, "applicant");
  });
  const add = element("button", { type: "button", id: "add-applicant", textContent: "Add applicant" });
  add.addEventListener("click", () =>
    update((target) => target.applicants.push({ kind: (kinds.includes("company") ? "company" : kinds[0]) as Applicant["kind"], nationality: NOTHING, residence: NOTHING }), true),
  );
  const hint = element("p", {
    className: "hint",
    id: COUNTRY_HINT_ID,
    textContent: "Questions appear as the chosen offices need them.",
  });
  const questions = element("p", { className: "applicant-questions", hidden: true });
  const section = fieldset(APPLICANTS_SECTION, [questions, ...(needsCountries ? [hint] : []), ...groups, add]);
  section.id = "applicants";
  return section;
}

// --- Application size

function sizeFieldset(s: Scenario, data: Dataset, update: Update, byOffice: HTMLElement[]) {
  const asked = measuresAsked(s, data);
  const fields = COUNT_FIELDS.filter((key) => asked.has(key)).map((key) =>
  {
    const wrapper = numberField(`count-${key}`, COUNT_LABELS[key], s.counts[key] ?? 0, update, (target, n) => (target.counts[key] = n ?? 0));
    // office fields that inherit this count show the new number once the visitor leaves the field
    wrapper.querySelector("input")!.addEventListener("change", () => update(() => {}, true));
    const hint = countHint(key, s, data);
    return focusHint(wrapper, `count-${key}`, hint);
  });
  const children = [...(fields.length ? [element("div", { className: "field-grid" }, fields)] : []), ...byOffice];
  return children.length ? [fieldset("Application size", children)] : [];
}

// --- Route

const US_FAVOURABLE_LABEL =
  "The USPTO's international preliminary report, or its written opinion as search authority, finds every claim new, inventive and industrially applicable";
const INTL_BEFORE_PRIORITY = "Must be on or after the priority date.";

const CHAPTER2_LABEL = "Add international preliminary examination (optional, PCT Chapter II)";
const CHAPTER2_HINT = "A further opinion on patentability before the national phase. It adds fees, and can lower the examination fee at some offices.";

// Route: the simple choices (route, receiving Office, search authority, preliminary examination, first office). The
// filing details (priority date, supplementary search, format, international filing date, language): advanced version
// only, folded at the end of the section.
function routeFieldset(s: Scenario, context: FormContext, update: Update): HTMLFieldSetElement {
  const { data, facts } = context;
  const routeFields = routeFieldsAsked(s, data);
  const routes = (facts.route?.values ?? Object.keys(ROUTE_TEXT)).map((v) => ({ value: v, text: ROUTE_TEXT[v] ?? v }));
  // Priority date: defaults to today; sets which fee schedule is in force when each fee falls due and the renewal years.
  const details: Child[] = [
    dateField("priority-date", "Priority date (first filing; set to today by default)", s.priority_date, true, update, (target, v) => (target.priority_date = v)),
  ];
  const children: Child[] = [
    select("route", "Filing route", routes, s.route, update, (target, v) => {
      // direct route: the first office chosen files first; a PCT receiving Office never carries over
      if (v === "direct" && target.route !== "direct") {
        if (target.offices.length > 0) target.ro = target.offices[0];
        else delete target.ro;
      }
      target.route = v as Scenario["route"];
    }),
  ];
  if (s.route === "pct") {
    const ros = authorities(data, "RO");
    if (ros.some(covered) && s.protection !== "utility_model") {
      const ro = ros.find((office) => authorityCode(office) === s.ro);
      children.push(...authoritySelect("ro", "Receiving Office", ros, s.ro, ro ?? ros[0], "ro-hint", update, (target, v) => (target.ro = v), receivingOptions(ros)));
      children.push(element("p", { className: "hint", id: "ro-hint", textContent: RECEIVING_HINT }));
      const isas = isaChoices(data, s.ro);
      if (s.ro === undefined) children.push(element("p", { textContent: "Choose a covered receiving Office first." }));
      else if (isas.length === 0) children.push(element("p", { textContent: "No International Searching Authority is listed for this receiving Office." }));
      else children.push(...authoritySelect("isa", "International Searching Authority", isas, s.isa, ro, AUTHORITY_NOTE_ID, update, (target, v) => (target.isa = v)), ...searchingInfo(s, data));
      const note = element("p", { className: "hint", id: AUTHORITY_NOTE_ID }, [AUTHORITY_NOTE]);
      if (ro) note.append(" ", guideLink(ro, `Guide: ${ro.name}`));
      children.push(note);
      children.push(
        describedBy(checkbox("chapter2", CHAPTER2_LABEL, s.chapter2, update, (target, on) => (target.chapter2 = on)), "chapter2-hint"),
        element("p", { className: "hint", id: "chapter2-hint", textContent: CHAPTER2_HINT }),
      );
      if (s.chapter2) {
        const ipeas = ipeaChoices(data, s.ro, s.isa);
        children.push(
          ...(ipeas.length > 0
            ? authoritySelect("ipea", "International Preliminary Examining Authority", ipeas, s.ipea, ro, AUTHORITY_NOTE_ID, update, (target, v) => (target.ipea = v))
            : [element("p", { textContent: "No International Preliminary Examining Authority is listed for this choice." })]),
        );
      }
      if (usFavourableAsked(s)) {
        details.push(answerSelect("iper-favourable", US_FAVOURABLE_LABEL, s.iper_favourable, update, (target, v) => {
          if (v === undefined) delete target.iper_favourable;
          else target.iper_favourable = v;
        }));
      }
      const sis = [{ value: NOTHING, text: "None" }, ...authorityOptions(sisChoices(data, s.ro, s.isa))];
      details.push(
        describedBy(
          select("sis", "Supplementary international search", sis, s.sis ?? NOTHING, update, (target, v) => {
            if (v) target.sis = v;
            else delete target.sis;
          }),
          AUTHORITY_NOTE_ID,
        ),
      );
      const formats = (facts.filing_format?.values ?? Object.keys(FORMAT_TEXT)).map((v) => ({ value: v, text: FORMAT_TEXT[v] ?? v }));
      if (routeFields.has("filing_format")) details.push(
        select("filing-format", "Filing format", formats, s.filing_format, update, (target, v) => (target.filing_format = v as Scenario["filing_format"])),
      );
    } else {
      children.push(element("p", { className: "hint", textContent: "National phase fees only. International filing, search and preliminary examination fees are excluded." }));
    }
    details.push(
      dateField(
        "intl-filing-date",
        "International filing date (optional; blank = end of the priority period)",
        s.intl_filing_date ?? NOTHING,
        false,
        update,
        (target, v) => {
          if (v) target.intl_filing_date = v;
          else delete target.intl_filing_date;
        },
        // s: the scenario this form edits (priority date edits land in it before this check runs)
        (raw) => (raw < s.priority_date ? INTL_BEFORE_PRIORITY : null),
      ),
    );
  } else {
    const chosen = s.offices.map((code) => data.offices.find((office) => office.code === code)).filter((o): o is Office => !!o);
    children.push(
      chosen.length > 0
        ? select(
            "first-office",
            "First filing office",
            chosen.map((office) => ({ value: office.code, text: office.name })),
            s.ro ?? NOTHING,
            update,
            (target, v) => (target.ro = v),
          )
        : element("p", { textContent: "Choose offices below: the first one chosen files first." }),
    );
    if (chosen.length > 1) { // engine dates.ts: the others file at priority + priority_months
      const hint = element("p", { className: "hint", id: "first-office-hint", textContent: `The other offices are assumed to file on the last day of the ${data.settings.priority_months}-month priority period. Changing the first office can change the total slightly, because it can move a yearly fee.` });
      const field = children.at(-1);
      if (field instanceof HTMLElement) field.querySelector("select")?.setAttribute("aria-describedby", hint.id);
      children.push(hint);
    }
  }
  if (routeFields.has("language")) details.push(
    select("language", "Filing language", languageOptions(context.data, s.language, codesFor(s, context.data)), s.language, update, (target, v) => (target.language = v)),
  );
  if (versionOf(s) === ADVANCED) {
    const answered = s.sis !== undefined || s.intl_filing_date !== undefined || s.iper_favourable !== undefined;
    children.push(optionFold("filing-details", "Dates, language and format", answered, details));
  }
  return fieldset(ROUTE_SECTION, children);
}

// Filing language as full names: the languages some fee condition names, the default and the current answer, plus
// "Other language" (OTHER_LANGUAGE matches no condition, so it gives the same fees as any unlisted language).
const OTHER_LANGUAGE = "other";
const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
// Never throws: an ill-formed code ("e", "en_US") or an unknown one is shown as it is.
export function languageName(code: string): string {
  try {
    return languageNames.of(code) ?? code;
  } catch {
    return code;
  }
}
function conditionLanguages(value: unknown, found: Set<string>): void {
  if (Array.isArray(value)) value.forEach((item) => conditionLanguages(item, found));
  else if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.fact === "language") {
      if (typeof record.eq === "string") found.add(record.eq);
      if (Array.isArray(record.in)) record.in.forEach((code) => typeof code === "string" && found.add(code));
    }
    Object.values(record).forEach((item) => conditionLanguages(item, found));
  }
}
// files: the offices whose fee files count (the chosen ones, their authorities and states); default all. The current
// answer is always listed: a saved "" shows as "Not answered", any other unknown value under its own code.
export function languageOptions(data: Dataset, current: string, files: string[] = Object.keys(data.files)): Option[] {
  const codes = new Set<string>([DEFAULT_LANGUAGE]);
  conditionLanguages(files.map((code) => data.files[code]), codes);
  if (current && current !== OTHER_LANGUAGE) codes.add(current);
  const named = [...codes].map((code) => ({ value: code, text: languageName(code) }));
  named.sort((a, b) => a.text.localeCompare(b.text));
  const options = [...named, { value: OTHER_LANGUAGE, text: "Other language" }];
  return current === "" ? [{ value: NOTHING, text: ANSWER_TEXT.unanswered }, ...options] : options;
}

// --- Offices

// A part most visitors can skip: folded in the default layout, open when it already holds an answer (open) or when
// the visitor opened it (keepFolds).
function optionFold(id: string, title: string, open: boolean, children: Child[]): HTMLDetailsElement {
  const fold = element("details", { className: "option-fold", open: open || !isRose() }, [element("summary", { textContent: title }), ...children]);
  fold.dataset.fold = id;
  return fold;
}
function keepFolds(form: HTMLFormElement, sections: HTMLElement[]): void {
  for (const fold of sections.flatMap((section) => [...section.querySelectorAll<HTMLDetailsElement>(".option-fold")])) {
    const previous = form.querySelector<HTMLDetailsElement>(`.option-fold[data-fold="${fold.dataset.fold}"]`);
    if (previous) fold.open = previous.open;
  }
}

// Who gets lower fees at the chosen offices (data/reduction-guide.json), in plain words.
function reductionsBox(s: Scenario, data: Dataset): HTMLElement[] {
  const guide = data.reduction_guide;
  const codes = s.offices.filter((code) => guide?.[code]);
  if (!guide || codes.length === 0) return [];
  const name = (code: string) => hintOfficeName(code, data);
  const box = element("section", { className: "reduction-guide" }, [element("h3", { id: "reduction-guide-title", textContent: "Who pays less at your offices" })]);
  box.setAttribute("aria-labelledby", "reduction-guide-title");
  for (const code of codes.filter((c) => guide[c].length > 0)) {
    const fold = optionFold(`reduction-${code}`, name(code), codes.length === 1, [element("ul", {}, guide[code].map((rule) => {
      const item = element("li", {}, [element("strong", { textContent: rule.saving }), element("span", { textContent: rule.who })]);
      if (rule.source) {
        const link = element("a", { href: rule.source.url, target: "_blank", rel: "noopener", textContent: "Official source" });
        link.setAttribute("aria-label", `Official source for ${name(code)}`);
        item.append(element("span", { className: "hint" }, ["Not calculated here: the full fee is shown. ", link]));
      }
      return item;
    }))]);
    const percents = guide[code].flatMap((rule) => [...rule.saving.matchAll(/(\d+)%/g)].map((match) => Number(match[1])));
    fold.querySelector("summary")?.append(element("span", { className: "reduction-most", textContent: percents.length ? `up to ${Math.max(...percents)}% off` : "lower fees" }));
    box.append(fold);
  }
  const none = codes.filter((code) => guide[code].length === 0);
  if (none.length) box.append(element("p", { className: "hint", textContent: `No reductions based on the applicant: ${none.map(name).join(", ")}.` }));
  if (codes.some((code) => guide[code].some((rule) => rule.counts))) {
    const answer = element("button", { type: "button", id: "reduction-answer", textContent: "Answer the applicant questions" });
    answer.addEventListener("click", () => {
      const section = document.getElementById("applicants");
      if (section?.classList.contains("folded")) section.querySelector<HTMLButtonElement>(".section-toggle")?.click();
      section?.scrollIntoView({ block: "start" });
      document.getElementById("applicant-0-kind")?.focus({ preventScroll: true });
    });
    box.append(element("p", { className: "hint", textContent: "With several applicants, each one must qualify. Your answers decide which of these reductions are taken off." }), answer);
  }
  return [box];
}

function toggle(list: string[], code: string, on: boolean): void {
  const at = list.indexOf(code);
  if (on && at < 0) list.push(code);
  if (!on && at >= 0) list.splice(at, 1);
}

function stateGroup(
  legend: string,
  idPrefix: string,
  offices: Office[],
  chosen: string[],
  update: Update,
  list: (s: Scenario) => string[],
  isCovered: (office: Office) => boolean,
  inUnitaryPatent: (office: Office) => boolean = () => false,
) {
  const covering = offices.filter(isCovered);
  const available = covering.filter((office) => !inUnitaryPatent(office));
  const unitary = covering.filter(inUnitaryPatent); // named, never chosen (normalise keeps them out of the list)
  const children: Child[] = available.map((office) =>
    checkbox(`${idPrefix}-${office.code}`, office.name, chosen.includes(office.code), update, (target, on) => toggle(list(target), office.code, on)));
  if (covering.length === 0) children.push(element("p", { textContent: "No states covered yet." }));
  if (unitary.length) children.push(element("p", { className: "hint", id: `${idPrefix}-unitary`,
    textContent: `Covered by the Unitary Patent: ${unitary.map((office) => hintOfficeName(office.code, { offices: unitary })).join(", ")}.` }));
  children.push(...notCoveredList(`${idPrefix}-not-covered`, offices.filter((office) => !isCovered(office))));
  return fieldset(legend, children);
}

// Regional office with a fee per member state: which ones. None chosen -> one is counted (engine quantity.ts).
function memberFieldset(s: Scenario, code: string, members: string[], data: Dataset, update: Update): HTMLElement {
  const chosen = s.member_states?.[code] ?? [];
  const named = members.map((state) => ({ state, name: countryOf(state) ?? state })).sort((a, b) => a.name.localeCompare(b.name));
  const title = `${hintOfficeName(code, data)}: states (${chosen.length ? `${chosen.length} chosen` : "one counted"})`;
  return optionFold(`members-${code}`, title, chosen.length > 0, [
    element("p", { className: "hint", textContent: "Each state adds its own designation fee and yearly fee. With none chosen, the total counts one state." }),
    ...named.map(({ state, name }) =>
      checkbox(`member-${code}-${state}`, name, chosen.includes(state), update, (target, on) => {
        const list = ((target.member_states ??= {})[code] ??= []);
        toggle(list, state, on);
      }),
    ),
  ]);
}

function officesFieldset(s: Scenario, context: FormContext, update: Update): HTMLFieldSetElement {
  const { data } = context;
  const children: Child[] = [];
  const model = s.protection === "utility_model";
  if (versionOf(s) === ADVANCED) children.push(protectionChoice(s, data, update)); // Basic: patents only
  if (model) children.push(element("p", { className: "hint",
    textContent: `Choose from ${officesOfKind(data, ["national", "regional"]).filter((office) => covered(office) && supportsModel(office.code)).length} countries with utility model fees here. Some use another name, such as petty patent or short-term patent. The United States, the United Kingdom, Canada, India and the EPO do not grant them.` }));
  for (const office of officesOfKind(data, ["national", "regional"])) {
    if (model && !supportsModel(office.code)) continue;
    const available = covered(office);
    const id = `office-${office.code}`;
    const row = checkbox(id, office.name, available && s.offices.includes(office.code), update,
      (target, on) => {
        const fullTerm = model && target.years_budgeted === utilityTerm(target.offices);
        toggle(target.offices, office.code, on);
        // a budget for the whole term stays one when a longer-lived utility model is added
        if (fullTerm) target.years_budgeted = utilityTerm(target.offices);
        // on by default when the EPO is chosen; normalise drops it where the Unitary Patent is not covered
        if (office.code === EP_CODE) target.up_requested = on;
      }, !available || (s.route === "pct" && directOnly(data, office.code)));
    row.classList.add("office-choice");
    if (available && s.route === "pct" && directOnly(data, office.code)) {
      row.append(element("span", { className: "hint", id: id + "-status" }, [`Direct filing only: ${office.pct_note ?? "not in the PCT"}`]));
      describedBy(row, id + "-status");
    }
    if (!available) {
      const guide = guideLink(office, "Guide");
      guide.setAttribute("aria-label", `Guide for ${office.name}`);
      row.append(element("span", { className: "hint", id: id + "-status" }, ["Pending approval · ", guide]));
      describedBy(row, id + "-status");
    }
    children.push(row);
  }
  if (!children.length) children.push(element("p", { textContent: "No offices listed." }));
  if (versionOf(s) === ADVANCED && data.settings.applicant_discounts && !model) children.push(...reductionsBox(s, data));
  if (s.offices.includes(EP_CODE)) {
    const unitary = unitaryOffice(data);
    const unitaryChildren: Child[] = [];
    if (unitary && covered(unitary)) {
      unitaryChildren.push(
        checkbox("up-requested", "Request unitary effect (Unitary Patent)", s.up_requested, update, (target, on) => {
          target.up_requested = on;
          // normalise clears these from the states to validate in: say so, once
          const cleared = epStates(data).filter((office) => target.ep_states.includes(office.code) && coveredByUnitaryPatent(target, office));
          if (cleared.length > 0) {
            const names = cleared.map((office) => office.name).join(", ");
            announce(`${names} ${cleared.length === 1 ? "is" : "are"} covered by the Unitary Patent and ${cleared.length === 1 ? "was" : "were"} removed from the states to validate in.`);
          }
        }),
      );
    } else {
      unitaryChildren.push(element("p", { textContent: "The Unitary Patent is not covered yet." }));
      if (unitary) unitaryChildren.push(...notCoveredList("unitary-not-covered", [unitary]));
    }
    children.push(
      fieldset("European patent", [
        ...unitaryChildren, // first: it decides which states below can be chosen
        stateGroup("States to validate in", "ep-state", epStates(data), s.ep_states, update, (target) => target.ep_states, covered, (office) =>
          coveredByUnitaryPatent(s, office),
        ),
        optionFold("extension-states", "Countries outside the European Patent Convention", s.ext_states.length > 0, [
          stateGroup("Extension states", "ext-state", extensionStates(data), s.ext_states, update, (target) => target.ext_states, coveredIn(data)),
        ]),
      ]),
    );
  }
  for (const code of s.offices) {
    const members = memberStates(data, code);
    if (members.length) children.push(memberFieldset(s, code, members, data, update));
    const note = data.offices.find((office) => office.code === code)?.fee_note;
    if (note) children.push(element("p", { className: "hint", id: `fee-note-${code}`, textContent: `${hintOfficeName(code, data)}: ${note}` }));
  }
  return fieldset(OFFICES_SECTION, children);
}

// --- Assumptions per office

type Override = Scenario["overrides"][string];

function setOverride(s: Scenario, code: string, change: (override: Override) => void): void {
  const override: Override = s.overrides[code] ?? {};
  change(override);
  for (const key of ["counts", "grant_counts"] as const) {
    if (override[key] && Object.keys(override[key]!).length === 0) delete override[key];
  }
  if (Object.keys(override).length === 0) delete s.overrides[code];
  else s.overrides[code] = override;
}

// Timing overrides of every office removed (and an office left empty): used when the fields are hidden, so a hidden
// field never holds a value that still applies.
function clearTimingOverrides(s: Scenario): void {
  for (const code of Object.keys(s.overrides)) setOverride(s, code, (override) => {
    delete override.grant_after_months;
    delete override.examination_request_months;
  });
}

// Per-office counts show the number they inherit (filing: the application size above; grant: this office's filing
// counts, else above) until the visitor types another (Lina 2026-12-16); clearing a field goes back to the inherited one.
function countOverrides(s: Scenario, data: Dataset, code: string, key: "counts" | "grant_counts", legend: string, update: Update) {
  const current = s.overrides[code]?.[key] ?? {};
  const asked = measuresAsked(s, data, code, key === "grant_counts");
  const inherited = (field: keyof Counts) =>
    (key === "grant_counts" ? s.overrides[code]?.counts?.[field] : undefined) ?? s.counts[field] ?? 0;
  const fields = COUNT_FIELDS.filter((field) => asked.has(field)).map((field) => {
    const own = current[field];
    const wrapper = numberField(`override-${code}-${key}-${field}`, COUNT_LABELS[field], own ?? inherited(field), update, (target, n) =>
      setOverride(target, code, (override) => {
        const counts = (override[key] ??= {});
        if (n === undefined) delete counts[field];
        else counts[field] = n;
      }),
    );
    const input = wrapper.querySelector("input")!;
    if (own === undefined) input.classList.add("inherited");
    input.addEventListener("change", () => update(() => {}, true)); // cleared -> show the inherited number again
    return wrapper;
  });
  return fields.length ? [fieldset(legend, [element("div", { className: "field-grid" }, fields)])] : [];
}

function officeAssumptions(s: Scenario, office: Office, context: FormContext, update: Update): HTMLFieldSetElement {
  const code = office.code;
  const timing = context.data.files[code]?.timing;
  const override = s.overrides[code] ?? {};
  const from = timing?.grant_base === "examination_request" ? "the request for examination" : s.route === "pct" ? "entry" : "filing";
  const months = (key: "grant_after_months" | "examination_request_months", label: string, usual: number | undefined) =>
    numberField(
      `override-${code}-${key}`,
      label,
      override[key],
      update,
      (target, n) =>
        setOverride(target, code, (o) => {
          if (n === undefined) delete o[key];
          else o[key] = n;
        }),
      usual === undefined ? NOTHING : String(usual),
    );
  const children: Child[] = [
    ...countOverrides(s, context.data, code, "counts", "Application size here (same as above unless you change it)", update),
    ...countOverrides(s, context.data, code, "grant_counts", "Application size at grant (same as filed here unless you change it)", update),
    // Timing mainly sets which renewal fees fall due and to whom; it also moves when examination and grant fees fall
    // due and so which fee schedule applies. Hidden when renewals are off: unticking renewals clears the overrides.
    ...(s.include_renewals === false ? [] : [fieldset("Expected timing", [
      months("grant_after_months", `Months from ${from} to grant (blank = office's usual)`, timing?.grant_after_months),
      ...(timing?.examination_request_months === undefined ? [] : [
        months("examination_request_months", `Months from ${timing.examination_request_base ?? "filing"} to the examination request`, timing.examination_request_months),
      ]),
      element("p", { className: "hint", textContent: "These mainly set which renewal fees apply and to which office. They can also move when examination and grant fees fall due and which fee schedule applies." }),
    ])]),
  ];
  if (s.route === "pct" && timing?.entry_months_extended !== undefined) {
    children.push(
      checkbox(`entry-extended-${code}`, "Use the extended national phase entry deadline", s.entry_extended[code] === true, update, (target, on) => {
        if (on) target.entry_extended[code] = true;
        else delete target.entry_extended[code];
      }),
    );
  }
  const group = fieldset(office.name, children, "office-assumptions");
  group.dataset.office = code;
  return group;
}

// Application size by office (advanced version; overrides of the application size above and of the usual timing): one fieldset per chosen office, under one heading.
function officeAssumptionsFold(s: Scenario, context: FormContext, update: Update): HTMLElement[] {
  const offices = s.offices.map((code) => context.data.offices.find((office) => office.code === code)).filter((o): o is Office => !!o);
  const changed = Object.keys(s.overrides).length > 0 || Object.keys(s.entry_extended).length > 0;
  if (!offices.length) return [];
  const national = s.route === "pct"; // a direct filing has no national phase
  const hint = element("p", { className: "hint", textContent: national
    ? "Change this only if the application will differ in one country, for example if you remove claims before entering its national phase. You can also change the expected timing there."
    : "Change this only if the application will differ in one country, for example with fewer claims. You can also change the expected timing there." });
  return [optionFold("size-by-office", national ? "National phase application size" : "Application size by office", changed, [hint, ...offices.map((office) => officeAssumptions(s, office, context, update))])];
}

function protectionChoice(s: Scenario, data: Dataset, update: Update): HTMLElement {
  const model = s.protection === "utility_model";
  const choices = (["patent", "utility_model"] as const).map((value) => {
    const current = value === "utility_model" ? model : !model;
    const button = element("button", { id: `protection-${value}`, type: "button", textContent: value === "patent" ? "Patent" : "Utility model" });
    button.setAttribute("aria-pressed", String(current));
    button.addEventListener("click", () => {
      if (current) return;
      update((target) => {
        target.protection = value;
        if (value === "patent" && target.years_budgeted === utilityTerm(target.offices)) target.years_budgeted = data.settings.default_years;
        // A patent's examination or grant delay is not an estimate for a utility model.
        clearTimingOverrides(target);
      }, true);
    });
    return button;
  });
  // Inside "National fees": patent is the default (absent = patent); utility model only for offices that offer it.
  const group = element("div", { className: "protection-choice", role: "group" }, [
    element("p", { className: "protection-label", id: "protection-label", textContent: "Protection type" }),
    element("div", { className: "protection-options" }, choices),
    element("p", { className: "hint", textContent: "Patent unless you choose otherwise. Switching type resets timing estimates and removes offices that do not offer it." }),
  ]);
  group.setAttribute("aria-labelledby", "protection-label");
  return group;
}

// Default layout: each office of Application size by office folds on its own, says when something in it was changed, and
// stays as the visitor left it when the form is redrawn. A single office starts open.
function foldOffices(form: HTMLFormElement, sections: HTMLElement[], s: Scenario): void {
  const groups = sections.flatMap((section) => [...section.querySelectorAll<HTMLElement>(".office-assumptions")]);
  for (const group of groups) {
    const code = group.dataset.office!;
    const name = group.querySelector(":scope > legend")!.textContent!;
    const status = element("span", { className: "office-fold-status" });
    const showStatus = () => (status.textContent = s.overrides[code] || s.entry_extended[code] ? "Changed" : "");
    const details = element("details", { className: "office-fold" }, [element("summary", {}, [name, " ", status])]);
    details.dataset.office = code;
    details.open = form.querySelector<HTMLDetailsElement>(`.office-fold[data-office="${code}"]`)?.open ?? groups.length === 1;
    details.addEventListener("input", showStatus); // a typed month changes the scenario without a redraw
    showStatus();
    group.replaceWith(details);
    group.querySelector(":scope > legend")!.remove();
    group.setAttribute("aria-label", name);
    details.append(group);
  }
}

// --- Attorney and agent fees (estimate)

const QUOTE_PROBLEM = "Enter an amount of 0 or more.";
function attorneyFieldset(s: Scenario, data: Dataset, update: Update): HTMLFieldSetElement {
  const children: Child[] = [
    checkbox("attorney-on", "Add attorney and agent fees", s.attorney !== undefined, update, (target, on) => {
      if (on) target.attorney = { quotes: {} };
      else delete target.attorney;
    }),
    element("p", { className: "hint", textContent: "An estimated range from published prices, shown apart from the official fees." }),
  ];
  if (!s.attorney) return fieldset(ATTORNEY_SECTION, children);
  const writers = officesOfKind(data, ["national", "regional"]).filter((office) =>
    data.attorney?.[office.code]?.figures.some((figure) => figure.service === "drafting" && figure.unit === "case"));
  const automatic = s.route === "direct" ? "The first filing office" : "Not counted";
  children.push(select(
    "attorney-drafted-in", "Where the application is written",
    [{ value: NOTHING, text: automatic }, ...writers.map((office) => ({ value: office.code, text: hintOfficeName(office.code, data) }))],
    s.attorney.drafted_in ?? NOTHING, update,
    (target, code) => {
      if (code === NOTHING) delete target.attorney!.drafted_in;
      else target.attorney!.drafted_in = code;
    },
  ));
  if (s.offices.length > 0) {
    children.push(element("p", { className: "hint", textContent: "Have a quote? Enter the total for an office to use it instead of the range. A shared link includes your quotes." }));
  }
  for (const code of s.offices) {
    const quote = s.attorney.quotes[code];
    const currency = quote?.currency ?? s.display_currency;
    const stored = quote ? String(quote.amount) : NOTHING;
    const input = element("input", { type: "number", min: "0", step: "any", inputMode: "decimal", value: stored });
    children.push(guard(
      field(`attorney-quote-${code}`, `Your quote, ${hintOfficeName(code, data)} (${currency})`, input), stored,
      (raw) => (input.validity.badInput || (raw !== NOTHING && !(Number(raw) >= 0)) ? QUOTE_PROBLEM : null),
      (raw) => update((target) => {
        if (raw === NOTHING) delete target.attorney!.quotes[code];
        else target.attorney!.quotes[code] = { amount: Number(raw), currency };
      }, false),
    ));
  }
  return fieldset(ATTORNEY_SECTION, children);
}

// --- Calculation

// Renewal fees on by default (absent = on); while on, "for [N] years" sets years_budgeted (same limits as the engine).
function renewalFields(s: Scenario, limits: Dataset["settings"], update: Update): HTMLElement[] {
  const included = s.include_renewals !== false;
  const toggle = checkbox("include-renewals", "Include renewal fees", included, update, (target, on) => {
    target.include_renewals = on;
    // timing fields are hidden while renewals are off: clear them in the same update
    if (!on) clearTimingOverrides(target);
  });
  const group = (children: Child[]): HTMLElement[] => [fieldset("Renewal fees", children, "renewal-fees")];
  if (!included) return group([toggle]);
  const input = element("input", { type: "number", min: "1", max: String(limits.patent_term_years), step: "1", inputMode: "numeric", value: String(s.years_budgeted) });
  input.id = "years";
  // label wraps the input: reads "for [N] years" on screen; a label computed from its own control omits the value, so the name is set: "Renewal fees for N years"
  const label = element("label", { htmlFor: "years" }, ["for ", input, " years"]);
  const nameWithYears = () => input.setAttribute("aria-label", `Renewal fees for ${input.value} years`);
  nameWithYears();
  input.addEventListener("input", nameWithYears);
  const yearsProblem = `Enter whole years from 1 to ${limits.patent_term_years}.`;
  const years = guard(
    element("div", { className: "field field-years" }, [label]),
    String(s.years_budgeted),
    (raw) => (raw !== NOTHING && isYearsInRange(Number(raw), limits) ? null : yearsProblem),
    (raw) => update((target) => (target.years_budgeted = Number(raw)), false),
  );
  return group([toggle, years]);
}

function calculationFieldset(s: Scenario, context: FormContext, update: Update): HTMLFieldSetElement {
  const rates = context.data.rates;
  const currencies = [...new Set([...(rates ? [RATE_BASE_CURRENCY, ...Object.keys(rates.per_eur)] : []), s.display_currency])].sort();
  return fieldset(CALCULATION_SECTION, [
    ...renewalFields(s, context.data.settings, update),
    select(
      "display-currency",
      "Show totals in",
      currencies.map((currency) => ({ value: currency, text: currency })),
      s.display_currency,
      update,
      (target, v) => {
        target.display_currency = v;
        delete target.display_currency_auto; // the visitor's pick stays
      },
    ),
  ]);
}

// Listed before any search: the five largest patent offices (IP5). The others appear when searched for or chosen.
const LISTED_FIRST = new Set(["US", EP_CODE, "JP", "KR", "CN"]);

// These are view preferences only. Rebuilding the form must not clear a filter or reopen folded sections.
function officeFilter(section: HTMLElement, previous: string): void {
  const rows = [...section.querySelectorAll<HTMLElement>(":scope > .office-choice")];
  if (!rows.length) return;
  if (isRose()) {
    const grid = element("div", { className: "office-grid" });
    rows[0].before(grid);
    for (const row of rows) {
      const code = row.querySelector("input")!.id.slice("office-".length);
      const label = row.querySelector("label")!;
      const region = code === EP_CODE ? "Europe (EPO)" : /^[A-Z][A-Z]$/.test(countryCode(code)) ? countryOf(code) : undefined;
      if (region) {
        label.title = label.textContent ?? "";
        label.textContent = region;
      }
      grid.append(row);
    }
  }
  const search = element("input", { type: "search", id: "office-filter", placeholder: "Find an office by name or code", value: previous });
  search.setAttribute("aria-label", "Find an office by name or code");
  const count = element("span", { className: "selection-count", role: "status" });
  const more = element("p", { className: "hint more-offices", id: "more-offices" });
  const filter = () => {
    const query = search.value.trim().toLowerCase();
    let matches = 0;
    let unlisted = 0;
    for (const row of rows) {
      const code = row.querySelector("input")!.id.slice("office-".length);
      const label = row.querySelector("label")!;
      row.hidden = !label.textContent?.toLowerCase().includes(query) && !label.title.toLowerCase().includes(query) && countryCode(code).toLowerCase() !== query;
      if (isRose() && query === "" && !LISTED_FIRST.has(code) && !row.querySelector("input")!.checked) {
        row.hidden = true;
        unlisted++;
      }
      if (!row.hidden) matches++;
    }
    more.hidden = unlisted === 0;
    more.textContent = `${unlisted} more ${unlisted === 1 ? "office" : "offices"}: search by country name or code.`;
    const selected = rows.filter(row => row.querySelector("input")!.checked).length;
    count.textContent = matches ? `${selected} selected` : `No matches · ${selected} selected`;
  };
  search.addEventListener("input", filter);
  search.addEventListener("keydown", event => {
    if (event.key === "Enter") event.preventDefault();
  });
  (section.querySelector(".office-grid") ?? rows[0]).before(element("div", { className: "office-filter" }, [search, count]));
  if (isRose()) {
    section.querySelector(".office-grid")!.after(more);
    search.setAttribute("aria-describedby", more.id);
  }
  filter();
}

const APPLICANTS_SECTION = "Applicants";
const ROUTE_SECTION = "Route";
const OFFICES_SECTION = "National fees";
const CALCULATION_SECTION = "Calculation";
const STEP_TITLE: Record<string, string> = { [ROUTE_SECTION]: "Filing route", [OFFICES_SECTION]: "Choose offices", [CALCULATION_SECTION]: "Renewals and currency" };

function sectionControls(form: HTMLFormElement, sections: HTMLElement[], s: Scenario): HTMLElement {
  const compact = isRose();
  const version = versionOf(s);
  const buttons = sections.map((section, index) => {
    const legend = section.querySelector("legend")!;
    const title = legend.textContent!;
    const id = "toggle-" + title.toLowerCase().replaceAll(" ", "-");
    const toggle = element("button", { id, type: "button", className: "section-toggle", textContent: title });
    if (compact) {
      toggle.textContent = STEP_TITLE[title] ?? title;
      const number = element("span", { className: "step-number", textContent: String(index + 1) });
      number.setAttribute("aria-hidden", "true");
      toggle.prepend(number);
      const info = element("span", { className: "step-value" });
      const updateInfo = () => {
        const years = section.querySelector<HTMLInputElement>("#years")?.value;
        const route = s.route === "direct" ? "Direct" : s.ro && s.ro === s.isa
          ? `PCT · ${s.ro} filing and search`
          : ["PCT", s.ro && `${s.ro} filing`, s.isa && `${s.isa} search`].filter(Boolean).join(" · ");
        const examined = s.route === "pct" && s.chapter2 && s.ipea ? " · Chapter II" : "";
        const values: Record<string, string> = {
          [ROUTE_SECTION]: route + examined, [OFFICES_SECTION]: `${s.offices.length} selected`,
          [CALCULATION_SECTION]: `${years ? years + " yr" : "No renewals"} · ${s.display_currency}`,
          [APPLICANTS_SECTION]: "For fee reductions",
          [ATTORNEY_SECTION]: s.attorney ? "Added" : "Not added",
        };
        info.textContent = values[title] ?? "";
      };
      updateInfo();
      if (section.querySelector("#years")) section.addEventListener("input", updateInfo);
      toggle.append(info);
    }
    const setOpen = (open: boolean) => {
      toggle.setAttribute("aria-expanded", String(open));
      section.classList.toggle("folded", !open);
    };
    // Basic opens every section, Advanced (many more) only the offices; a switch between them starts from that again
    const previous = !compact || form.dataset.version === version ? form.querySelector("#" + id)?.getAttribute("aria-expanded") : null;
    setOpen(previous == null ? !compact || version !== ADVANCED || title === OFFICES_SECTION : previous === "true");
    toggle.addEventListener("click", () => setOpen(section.classList.contains("folded")));
    legend.replaceChildren(toggle);
    return setOpen;
  });
  const action = (label: string, open: boolean) => {
    const button = element("button", { type: "button", textContent: label });
    button.addEventListener("click", () => buttons.forEach(setOpen => setOpen(open)));
    return button;
  };
  return element("div", { className: "section-controls" }, [action("Collapse all", false), action("Expand all", true)]);
}

// Basic: route, offices, renewals and currency. Advanced (Lina 2026-12-19): how and in what form, where,
// who applies and size (their questions depend on the offices), renewals, agent fees. What few visitors need is folded inside these
// (2026-12-19): filing details in the route, size by office in the size.
export function renderForm(form: HTMLFormElement, s: Scenario, context: FormContext, update: Update): void {
  const active = { ...context, data: forProtection(s, context.data) };
  const route = routeFieldset(s, active, update);
  const offices = officesFieldset(s, active, update);
  const calculation = calculationFieldset(s, active, update);
  const patent = s.protection !== "utility_model";
  const sections: HTMLElement[] = versionOf(s) === ADVANCED ? [
    route, offices,
    ...(context.data.settings.applicant_discounts && patent ? [applicantsFieldset(s, active, update)] : []),
    ...sizeFieldset(s, active.data, update, officeAssumptionsFold(s, active, update)),
    calculation,
    ...(patent ? [attorneyFieldset(s, active.data, update)] : []),
  ] : [route, offices, calculation];
  const previous = form.querySelector<HTMLInputElement>("#office-filter")?.value ?? "";
  officeFilter(offices, previous);
  const controls = versionOf(s) === ADVANCED || isRose() ? [sectionControls(form, sections, s)] : [];
  form.dataset.version = versionOf(s);
  if (isRose()) foldOffices(form, sections, s);
  keepFolds(form, sections);
  if (isRose()) form.replaceChildren(...sections, ...controls);
  else form.replaceChildren(...controls, ...sections);
}
