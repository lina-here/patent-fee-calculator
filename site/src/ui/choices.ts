import { convert } from "../engine/currency";
import { supportsModel, utilityTerm } from "../engine/protection";
import { evaluate } from "../engine/conditions";
import { forProtection } from "../engine/protection";
import { codesFor } from "../engine/calculate";
import { gateOffice } from "../engine/states";
import { factsFor } from "../engine/facts";
import { type CompanySize, SIZE_CHOICES, SIZE_FACTS, SIZE_GROUPS, sizeFacts, sizeOfNumbers, type SizeAnswer } from "../engine/size";
import type { Applicant, Condition, Dataset, Facts, Office, Scenario } from "../engine/types";

// What the form may offer, from offices.json: authorities by role and competence, selectable offices, EP extras.
// Covered = gate approved. Only covered entries are ever chosen: uncovered authorities are shown disabled, uncovered
// offices only listed.

export type AuthorityRole = "RO" | "ISA" | "IPEA" | "SISA";
export const EP_CODE = "EP"; // regional office whose choice opens EP states, extension states and Unitary Patent
const SELECTABLE_KINDS: Office["kind"][] = ["national", "regional"];
const CORE_FIELDS = ["kind", "nationality", "residence"];
const APPLICANT_FACT = "applicant.";

export const covered = (office: Office): boolean => Boolean(office.gate.approved_on);

// Covered by the office whose gate decides it: an extension state by EP's approval (engine gateOffice).
export const coveredIn = (data: Dataset) => (office: Office): boolean => {
  const gate = gateOffice(office, data.offices);
  return gate !== undefined && covered(gate);
};

// Scenario value of an authority entry: <CODE> of <ROLE>-<CODE>.
export const authorityCode = (office: Office): string => office.code.slice(office.code.indexOf("-") + 1);

export function authorities(data: Dataset, role: AuthorityRole): Office[] {
  return data.offices.filter((office) => office.code.startsWith(`${role}-`));
}

const listed = (list: string[] | undefined, code: string | undefined): boolean =>
  list === undefined || (code !== undefined && list.includes(code));

export function isaChoices(data: Dataset, ro: string | undefined): Office[] {
  return authorities(data, "ISA").filter((office) => listed(office.competence?.ro, ro));
}

export function ipeaChoices(data: Dataset, ro: string | undefined, isa: string | undefined): Office[] {
  return authorities(data, "IPEA").filter(
    (office) => listed(office.competence?.ro, ro) &&
      listed(office.competence?.isa_by_ro?.[ro ?? ""] ?? office.competence?.isa, isa),
  );
}

export function sisChoices(data: Dataset, ro: string | undefined, isa: string | undefined): Office[] {
  return authorities(data, "SISA").filter(
    (office) =>
      listed(office.competence?.ro, ro) && !(isa !== undefined && office.competence?.isa_excluded?.includes(isa)),
  );
}

// The preferred code when covered, else the first covered choice; none covered -> undefined.
export function firstChoice(list: Office[], preferred?: string): string | undefined {
  if (has(list, preferred)) return preferred;
  const office = list.find(covered);
  return office ? authorityCode(office) : undefined;
}

export const officesOfKind = (data: Dataset, kinds: Office["kind"][]): Office[] =>
  data.offices.filter((office) => kinds.includes(office.kind));

export const selectableOffices = (data: Dataset): Office[] =>
  officesOfKind(data, SELECTABLE_KINDS).filter(covered);

// Office outside the PCT: never reached by the PCT route.
export const directOnly = (data: Dataset, code: string): boolean =>
  data.offices.some((office) => office.code === code && office.direct_only === true);

export const epStates = (data: Dataset): Office[] => officesOfKind(data, ["validation_state"]);

export const extensionStates = (data: Dataset): Office[] => officesOfKind(data, ["extension_state"]);

// Countries a regional office charges a fee for each of (empty: no such choice there).
export const memberStates = (data: Dataset, code: string): string[] =>
  data.offices.find((office) => office.code === code)?.member_states ?? [];

export const unitaryOffice = (data: Dataset): Office | undefined => officesOfKind(data, ["unitary"])[0];

// Unitary effect requested: a participating state is covered by the Unitary Patent (a classic validation there is
// possible only without unitary effect), so it is not offered as a state to validate in.
export const coveredByUnitaryPatent = (s: Pick<Scenario, "up_requested">, office: Office): boolean =>
  s.up_requested && office.up_participant === true;

// code is a covered entry of list
const has = (list: Office[], code: string | undefined): boolean =>
  code !== undefined && list.some((office) => covered(office) && authorityCode(office) === code);

function setOptional<K extends "ro" | "isa" | "ipea" | "sis">(s: Scenario, key: K, value: string | undefined): void {
  if (value === undefined) delete s[key];
  else s[key] = value;
}

// US favourable-report question (37 CFR 1.492(b)(1), (c)(1); US.json `when`): asked only when the US is chosen and the
// USPTO is the search authority, or the examining authority under Chapter II. Another Authority's report does not count.
export const US_CODE = "US";
export const usFavourableAsked = (s: Pick<Scenario, "offices" | "isa" | "ipea" | "chapter2">): boolean =>
  s.offices.includes(US_CODE) && (s.isa === US_CODE || (s.chapter2 && s.ipea === US_CODE));

const unique = (codes: string[]): string[] => [...new Set(codes)];

// Scenario made consistent with the data: covered competent authorities on the PCT route, none on the direct route
// (ro = first filing office there), US favourable-report answer only when asked, only selectable offices (each once),
// EP extras only with EP, no state covered by the Unitary Patent among the states to validate in.
// Returns a copy.
export function normalise(input: Scenario, data: Dataset): Scenario {
  const s: Scenario = structuredClone(input);
  // Basic version: patents only (the protection type is an Advanced choice)
  if (s.version !== "advanced") delete s.protection;
  const model = s.protection === "utility_model";
  // timing fields are hidden while renewals are off: a saved link holding both never applies a value no one can see
  if (s.include_renewals === false) {
    for (const [code, override] of Object.entries(s.overrides)) {
      delete override.grant_after_months;
      delete override.examination_request_months;
      if (Object.keys(override).length === 0) delete s.overrides[code];
    }
  }
  const selectable = new Set(selectableOffices(data).filter((office) => !model || supportsModel(office.code)).map((office) => office.code));
  s.offices = unique(s.offices).filter((code) => selectable.has(code) && !(s.route === "pct" && directOnly(data, code)));
  if (model) s.years_budgeted = Math.min(s.years_budgeted, utilityTerm(s.offices));
  if (s.route === "pct") {
    const ros = authorities(data, "RO");
    if (!has(ros, s.ro)) setOptional(s, "ro", firstChoice(ros));
    const isas = isaChoices(data, s.ro);
    if (!has(isas, s.isa)) setOptional(s, "isa", firstChoice(isas, s.ro));
    if (s.chapter2) {
      const ipeas = ipeaChoices(data, s.ro, s.isa);
      if (!has(ipeas, s.ipea)) setOptional(s, "ipea", firstChoice(ipeas, s.isa));
    }
    if (s.sis !== undefined && !has(sisChoices(data, s.ro, s.isa), s.sis)) delete s.sis;
  } else {
    delete s.isa;
    delete s.ipea;
    delete s.sis;
    delete s.intl_filing_date;
    s.chapter2 = false;
    if (s.ro === undefined || !s.offices.includes(s.ro)) setOptional(s, "ro", s.offices[0]);
  }
  // simple version: advanced answers stay stored (unused) until the visitor goes back to advanced
  const advanced = s.version === "advanced";
  if (advanced && !usFavourableAsked(s)) delete s.iper_favourable;
  if (s.offices.includes(EP_CODE)) {
    const states = new Set(epStates(data).filter(covered).map((office) => office.code));
    s.ep_states = unique(s.ep_states).filter((code) => states.has(code));
    const extension = new Set(extensionStates(data).filter(coveredIn(data)).map((office) => office.code));
    s.ext_states = unique(s.ext_states).filter((code) => extension.has(code));
    const unitary = unitaryOffice(data);
    s.up_requested = s.up_requested && unitary !== undefined && covered(unitary);
    const participants = new Set(epStates(data).filter((office) => coveredByUnitaryPatent(s, office)).map((office) => office.code));
    s.ep_states = s.ep_states.filter((code) => !participants.has(code));
  } else {
    s.ep_states = [];
    s.ext_states = [];
    s.up_requested = false;
  }
  if (s.member_states) {
    for (const [code, chosen] of Object.entries(s.member_states)) {
      const members = memberStates(data, code);
      const kept = s.offices.includes(code) ? unique(chosen).filter((state) => members.includes(state)) : [];
      if (kept.length) s.member_states[code] = kept;
      else delete s.member_states[code];
    }
    if (Object.keys(s.member_states).length === 0) delete s.member_states;
  }
  if (s.protection === "utility_model") delete s.attorney; // published prices are for patents
  if (s.attorney) {
    for (const code of Object.keys(s.attorney.quotes)) {
      const { currency } = s.attorney.quotes[code];
      if (!s.offices.includes(code) || convert(1, currency, s.display_currency, data.rates) === null) delete s.attorney.quotes[code];
    }
    const writer = data.offices.find((office) => office.code === s.attorney!.drafted_in);
    if (!writer || (writer.kind !== "national" && writer.kind !== "regional")) delete s.attorney.drafted_in;
  }
  // country codes are upper case (the old field upper-cased input): a hand-made link in lower case is the same country
  for (const applicant of s.applicants) {
    applicant.nationality = applicant.nationality.toUpperCase();
    applicant.residence = applicant.residence.toUpperCase();
  }
  if (advanced) clearHiddenAnswers(s, forProtection(s, data)); // the form asks from the same dataset (a utility model has no applicant reductions)
  return s;
}

const ROLE_TEXT: Record<"ro" | "isa" | "ipea" | "sis", [AuthorityRole, string]> = {
  ro: ["RO", "receiving Office"],
  isa: ["ISA", "search authority"],
  ipea: ["IPEA", "preliminary examination authority"],
  sis: ["SISA", "supplementary search authority"],
};

// Office name by code; a code missing from offices.json is named as such.
function nameOf(data: Dataset, code: string): string {
  return data.offices.find((office) => office.code === code)?.name ?? `an office not in the data (${code})`;
}

// What normalise changed in a scenario read from a link, in visitor words by office name (shared-link notice):
// offices and states dropped, authorities swapped or dropped, Unitary Patent request and favourable-report answer
// dropped. Repeated codes collapsing to one are not changes. before: as decoded; after: normalise(before).
export function changedChoices(before: Scenario, after: Scenario, data: Dataset): string[] {
  const changes: string[] = [];
  const dropped = (was: string[], now: string[]) => {
    for (const code of unique(was).filter((code) => !now.includes(code))) {
      const office = data.offices.find((entry) => entry.code === code);
      changes.push(`${nameOf(data, code)} ${office && coveredIn(data)(office) ? "removed" : "not covered"}`);
    }
  };
  dropped(before.offices, after.offices);
  dropped(before.ep_states, after.ep_states);
  dropped(before.ext_states, after.ext_states);
  if (before.up_requested && !after.up_requested) {
    const unitary = unitaryOffice(data);
    changes.push(`${unitary?.name ?? "Unitary Patent"} ${unitary && covered(unitary) ? "request removed" : "not covered"}`);
  }
  for (const key of ["ro", "isa", "ipea", "sis"] as const) {
    const was = before[key];
    const now = after[key];
    if (was === now) continue;
    const [role, text] = ROLE_TEXT[key];
    // direct route: ro is the first filing office, named by its own code
    const name = (code: string) => nameOf(data, after.route === "pct" ? `${role}-${code}` : code);
    if (now === undefined) changes.push(after.route === "pct" && key !== "sis" ? `${text} ${name(was!)} not covered` : `${text} ${name(was!)} removed`);
    else if (was === undefined) changes.push(`${text} set to ${name(now)}`);
    else changes.push(`${text} changed to ${name(now)}`);
  }
  if (before.iper_favourable !== undefined && after.iper_favourable === undefined) {
    changes.push("answer on the USPTO favourable report removed");
  }
  return changes;
}

// Condition with the applicant's kind known: true/false when kind decides it, else what is left to answer.
type Simplified = boolean | Condition;
const KIND_FACT = "applicant.kind";

function simplify(c: Condition, kind: string, known: Facts = {}): Simplified {
  if ("all" in c || "any" in c) {
    const isAll = "all" in c;
    const parts = (isAll ? c.all : c.any).map((part) => simplify(part, kind, known));
    if (parts.some((part) => part === !isAll)) return !isAll; // all: a false part; any: a true part
    const left = parts.filter((part): part is Condition => typeof part !== "boolean");
    if (left.length === 0) return isAll;
    return isAll ? { all: left } : { any: left };
  }
  if ("not" in c) {
    const inner = simplify(c.not, kind, known);
    return typeof inner === "boolean" ? !inner : { not: inner };
  }
  if (c.fact === KIND_FACT) return evaluate(c, { [KIND_FACT]: kind });
  return known[c.fact] === undefined ? c : evaluate(c, known);
}

function factsIn(c: Condition, into: Set<string>): void {
  if ("all" in c) c.all.forEach((part) => factsIn(part, into));
  else if ("any" in c) c.any.forEach((part) => factsIn(part, into));
  else if ("not" in c) factsIn(c.not, into);
  else into.add(c.fact);
}

// The filing language is known: a condition tied to another language asks nothing and splits no band.
const knownLanguage = (s: Pick<Scenario, "language">): Facts => (s.language ? { language: s.language } : {});

// Facts the eligibility conditions still read for an applicant of this kind (partial evaluation: a comparison on
// applicant.kind becomes true or false, all/any/not simplify). Whole fact names ("applicant.employees").
export function relevantApplicantFacts(conditions: Condition[], kind: string, size?: SizeAnswer, known: Facts = {}): Set<string> {
  const left = new Set<string>();
  for (const condition of conditions) {
    const simplified = simplify(condition, kind, known);
    if (typeof simplified === "boolean") continue;
    if (!size || kind !== "company") {
      factsIn(simplified, left);
      continue;
    }
    // Keep the size selector editable. Ask follow-ups only for possible bands.
    const fields = new Set<string>();
    factsIn(simplified, fields);
    for (const fact of SIZE_FACTS) if (fields.has(fact)) left.add(fact);
    for (const band of SIZE_GROUPS[size]) {
      const remaining = simplify(simplified, kind, { ...known, ...sizeFacts(band) });
      if (typeof remaining !== "boolean") factsIn(remaining, left);
    }
  }
  return left;
}

// Use only files the engine can actually price. The form must still ask for a
// quantity when its current value is zero, so do not infer inputs from priced lines.
function* selectedFiles(s: Scenario, data: Dataset) {
  for (const code of codesFor(s, data)) {
    const office = data.offices.find((entry) => entry.code === code);
    const file = data.files[code];
    if (!office || !file || !coveredIn(data)(office)) continue;
    const facts = factsFor(s, code);
    const fees = file.fees.filter((fee) => !fee.held && evaluate(fee.when, facts) && (fee.stage !== "renewal" || s.include_renewals !== false));
    yield { code, file, fees };
  }
}

// A reduction reading the priority claim count (a first filing): the count is asked while the reduction's
// scenario conditions (route, authorities) hold; its applicant conditions are left to the applicant questions.
const PRIORITY_CLAIMS = "priority_claims";
function readsPriorityClaims(file: Dataset["files"][string], facts: Facts): boolean {
  return (file.reductions ?? []).some((reduction) => {
    if (!reduction.facts_needed?.includes(PRIORITY_CLAIMS)) return false;
    const parts = "all" in reduction.eligibility ? reduction.eligibility.all : [reduction.eligibility];
    return parts.every((part) => !("fact" in part) || part.fact === PRIORITY_CLAIMS || part.fact.startsWith(APPLICANT_FACT) || evaluate(part, facts));
  });
}

export function measuresAsked(s: Scenario, data: Dataset, office?: string, atGrant = false): Set<string> {
  const measures = new Set<string>();
  for (const { code, file, fees } of selectedFiles(s, data)) {
    if (office && office !== code) continue;
    if (!office && !atGrant && readsPriorityClaims(file, factsFor(s, code))) measures.add(PRIORITY_CLAIMS); // asked once, for the whole application
    for (const fee of fees) {
      if (!fee.quantity || (atGrant && fee.stage !== "grant")) continue;
      for (const measure of [fee.quantity.measure].flat()) {
        if (measure === "claims_dependent") measures.add("claims_total").add("claims_independent"); // derived: ask both
        else measures.add(measure);
      }
    }
  }
  return measures;
}

export function routeFieldsAsked(s: Scenario, data: Dataset): Set<string> {
  const asked = new Set<string>();
  for (const { file } of selectedFiles(s, data)) {
    for (const fee of file.fees) if (fee.when) factsIn(fee.when, asked);
    for (const reduction of file.reductions) factsIn(reduction.eligibility, asked);
  }
  return asked;
}

function eligibilityConditions(s: Scenario, data: Dataset): Condition[] {
  const conditions: Condition[] = [];
  for (const { file, fees } of selectedFiles(s, data)) {
    for (const reduction of file.reductions) {
      if (reduction.applies_to && !fees.some((fee) => reduction.applies_to.includes(fee.id))) continue;
      conditions.push(reduction.eligibility);
    }
    for (const fee of fees) {
      if (fee.credit_eligibility) conditions.push(fee.credit_eligibility.eligibility);
      // a credit also reads the reduction it hangs on, whether or not that reduction applies to an active fee
      if (fee.credit_if) conditions.push(...file.reductions.filter((r) => r.id === fee.credit_if).map((r) => r.eligibility));
      if (fee.credit_unless) {
        const other = data.files[fee.credit_unless.office];
        conditions.push(...(other?.reductions ?? []).filter((r) => r.id === fee.credit_unless!.reduction).map((r) => r.eligibility));
      }
    }
  }
  return conditions;
}

// Applicant fields asked beyond kind of an applicant of this kind: those a condition of the
// selected offices still reads once the kind is known ("employees", not "applicant.employees").
export function applicantFieldsAsked(s: Scenario, data: Dataset, kind: string, size?: SizeAnswer): Set<string> {
  const asked = new Set<string>();
  for (const fact of relevantApplicantFacts(eligibilityConditions(s, data), kind, size, knownLanguage(s))) {
    if (!fact.startsWith(APPLICANT_FACT)) continue;
    const field = fact.slice(APPLICANT_FACT.length);
    if (field !== "kind") asked.add(field);
  }
  return asked;
}

// The company size question: shown for a company when a condition still reads employees, turnover or balance sheet.
export const sizeAsked = (asked: Set<string>, kind: string): boolean =>
  kind === "company" && SIZE_FACTS.some((fact) => asked.has(fact.slice(APPLICANT_FACT.length)));

// The five plain choices, whatever the offices (Lina 2026-12-23; five since 2026-12-28): no numbers asked.
export function sizeChoices(): CompanySize[] {
  return SIZE_CHOICES;
}

// Per chosen office: its reduction-guide lines a company of this size can get, by that office's own definition
// (scenario facts known, other applicant answers left open). Shown beside the size choice.
export interface SizeCriterion { office: string; saving: string; who: string }
export function sizeCriteria(s: Scenario, data: Dataset, size: CompanySize): SizeCriterion[] {
  const criteria: SizeCriterion[] = [];
  for (const { code, file } of selectedFiles(s, data)) {
    const office = data.offices.find((entry) => entry.code === code);
    for (const rule of data.reduction_guide?.[code] ?? []) {
      const ids = new Set(rule.counts ?? []);
      const reductions = (file.reductions ?? []).filter((reduction) => ids.has(reduction.id));
      const readsSize = reductions.some((reduction) => reduction.facts_needed?.some((fact) => (SIZE_FACTS as readonly string[]).includes(fact)));
      if (!readsSize) continue;
      const known = { ...factsFor(s, code), ...sizeFacts(size) };
      if (reductions.some((reduction) => simplify(reduction.eligibility, "company", known) !== false)) {
        criteria.push({ office: office?.name ?? code, saving: rule.saving, who: rule.who });
      }
    }
  }
  return criteria;
}

export function selectedSize(value: SizeAnswer, choices: CompanySize[]): CompanySize | undefined {
  return choices.find((choice) => SIZE_GROUPS[value].every((band) => band === choice));
}

// Answers hidden for the applicant's kind are dropped, so none lingers after a kind change. Numbers saved before the
// size question become its band (when one fits) and leave the applicant.
function clearHiddenAnswers(s: Scenario, data: Dataset): void {
  const conditions = eligibilityConditions(s, data);
  s.applicants = s.applicants.map((applicant) => {
    const kept: Record<string, unknown> = { ...applicant };
    if (applicant.kind === "company" && applicant.size === undefined) {
      const size = sizeOfNumbers(applicant);
      if (size) kept.size = size;
    }
    // A legacy link may have only a headcount. Keep it until a band is supplied.
    if (kept.size !== undefined) for (const fact of SIZE_FACTS) delete kept[fact.slice(APPLICANT_FACT.length)];
    const asked = new Set<string>();
    for (const fact of relevantApplicantFacts(conditions, applicant.kind, kept.size as SizeAnswer | undefined, knownLanguage(s))) asked.add(fact.slice(APPLICANT_FACT.length));
    if (!sizeAsked(asked, applicant.kind)) delete kept.size;
    for (const field of Object.keys(kept)) {
      if (field === "name" || field === "size" || CORE_FIELDS.includes(field)) continue;
      if (!asked.has(field)) delete kept[field];
    }
    return kept as unknown as Applicant;
  });
}

const COUNTRY_FACTS = ["applicant.nationality", "applicant.residence"];
const COUNTRY_CODE = /^[A-Z]{2}$/; // format

// Datalist codes for country fields: values reduction conditions test nationality/residence against, plus codes of
// national offices and validation states. Codes only: names can come later from data.
export function countryCodes(data: Dataset): string[] {
  const codes = new Set<string>();
  const visit = (condition: unknown): void => {
    if (Array.isArray(condition)) return condition.forEach(visit);
    if (typeof condition !== "object" || condition === null) return;
    const record = condition as Record<string, unknown>;
    if (typeof record.fact === "string" && COUNTRY_FACTS.includes(record.fact)) {
      for (const value of [record.eq, record.in].flat()) if (typeof value === "string") codes.add(value);
    }
    Object.values(record).forEach(visit);
  };
  for (const file of Object.values(data.files)) file.reductions.forEach((reduction) => visit(reduction.eligibility));
  for (const office of officesOfKind(data, ["national", "validation_state"])) codes.add(office.code);
  return [...codes].filter((code) => COUNTRY_CODE.test(code)).sort();
}
