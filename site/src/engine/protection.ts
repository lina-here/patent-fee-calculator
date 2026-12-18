import rates from "../../../data/utility-models.json" with { type: "json" };
import type { Dataset, FeeRecord, OfficeFile, Scenario } from "./types";

export const utilityYears = rates.termYears;
const models = ["JP", "KR", "CN"] as const;
type Model = (typeof models)[number];
export const supportsModel = (code: string): code is Model => models.some((item) => item === code);

function charge(code: Model, id: string, name: string, amount: number, stage: FeeRecord["stage"],
  due: FeeRecord["due"], quantity?: FeeRecord["quantity"]): FeeRecord {
  const schedule = rates[code];
  return {
    id, name, stage, due, quantity, checked_on: rates.checked,
    versions: [{ currency: schedule.currency, valid_from: schedule.from, amount }],
    sources: [...new Set([schedule.source, schedule.guide])].map((url) => ({
      url, part: `${code} · ${name}`, page_updated: rates.checked,
    })),
  };
}

function koreanPriority(): FeeRecord {
  return {
    ...charge("KR", "priority_claim_fee", "Electronic priority request per priority", rates.KR.priority,
      "filing", { base: "filing", months: 0 }, { measure: "priority_claims", over: 0 }),
    when: { fact: "route", eq: "direct" },
  };
}

// Assumption notes about applicant-dependent reductions and credits (who the applicant is): micro and small entity,
// individual inventor, the PCT 90% and 75% reductions. Notes about a reduction everyone gets do not match.
const APPLICANT_NOTE = /micro.entity|small entity|individual inventor|^\d+% reduction\b/i;
// Notes standardFees drops too: it removes every reduction (KR search-report and modelled-reduction notes).
const REDUCTION_NOTE = /reductions modelled|priority claim fee .*may be charged|epo search report is assumed|% examination fee reduction/i;

// A file's notes without those about applicant reductions (also: matching extra); the US direct-filing note named
// the small-entity fee: its electronic-format part is restated.
export function withoutApplicantNotes(code: string, notes: string[], extra?: RegExp): string[] {
  const kept = notes.filter((note) => !APPLICANT_NOTE.test(note) && !extra?.test(note));
  if (code === "US") kept.push("Direct filing assumes an electronic DOCX application.");
  return kept;
}

// The full source dataset remains available for checking historical examples.
// Build a separate standard-rate view for the calculator, including old shared links.
export function standardFees(data: Dataset): Dataset {
  const files: Dataset["files"] = {};
  for (const [code, file] of Object.entries(data.files)) {
    const fees = file.fees.filter((fee) => !fee.credit_if && !fee.credit_eligibility && !fee.credit_unless);
    const assumptions = withoutApplicantNotes(code, file.assumptions, REDUCTION_NOTE);
    if (code === "KR") {
      fees.push(koreanPriority());
      assumptions.push("Direct filing includes an electronic priority request for each priority claim entered. No separate priority request is assumed at PCT entry.");
    }
    files[code] = { ...file, fees, reductions: [], assumptions };
  }
  return { ...data, files };
}

const perClaim = { measure: "claims_total", over: 0 } as const;

function modelFile(code: Model, patent: OfficeFile, pct: boolean): OfficeFile {
  const schedule = rates[code];
  const timing = { ...patent.timing!, grant_after_months: schedule.grantMonths };
  if (code !== "KR") {
    delete timing.grant_base;
    delete timing.examination_request_base;
    delete timing.examination_request_months;
  }
  const fees: FeeRecord[] = [];
  const start = pct ? "entry" : "filing";
  const filing = charge(code, "model_filing", "Utility model filing fee", schedule.filing, start, { base: start, months: 0 });
  if (code === "KR" && !pct) {
    filing.when = { fact: "language", eq: "ko" };
    fees.push({ ...charge(code, "model_foreign", "Utility model filing in English", rates.KR.foreign, "filing", filing.due),
      when: { not: filing.when } });
  }
  fees.push(filing);
  if (code === "CN") {
    // CN utility models share the patent schedule's excess pages, excess claims, priority and late entry charges.
    for (const fee of patent.fees) {
      if (fee.id === "nat_filing_fee" && pct) filing.when = fee.when;
      if (/^(nat_)?(claims_fee|pages_fee_31|pages_fee_301|priority_claim_fee)$|^entry_late_fee$/.test(fee.id)) {
        fees.push({ ...fee, sources: filing.sources.map((source) => ({ ...source, part: `CN · Utility models · ${fee.name}` })) });
      }
    }
  }
  if (code === "KR") {
    const due = { base: "examination_request", months: 0 } as const;
    fees.push(koreanPriority(),
      charge(code, "model_exam", "Utility model examination", rates.KR.exam, "examination", due),
      charge(code, "model_exam_claims", "Examination per claim", rates.KR.examClaim, "examination", due, perClaim));
  }
  for (let year = 1; year <= utilityYears; year++) {
    const rate = schedule.annual.find((row) => row.through >= year)!;
    const prepaid = code !== "CN" && year <= rates.prepaidYears;
    const stage = prepaid ? (code === "JP" ? start : "grant") : "renewal";
    const due: FeeRecord["due"] = prepaid ? { base: code === "JP" ? start : "grant", months: 0 }
      : code === "CN" ? { base: "filing", renewal_year: year, catch_up: "grant" }
      : { base: "grant", renewal_year: year, catch_up: "none" };
    const id = `model_year_${year}`;
    const name = `Utility model year ${year}`;
    const base = charge(code, id, name, rate.base, stage, due);
    if (code === "CN") base.payable = "grant_year_and_after";
    fees.push(base);
    if (rate.claim) fees.push(charge(code, id + "_claims", name + " per claim", rate.claim, stage, due, perClaim));
  }
  return { office: code, timing, rounding: patent.rounding, fees, reductions: [], assumptions: schedule.notes };
}

// No patent fallback for a utility model, even on a hand-edited link.
export function forProtection(s: Scenario, data: Dataset): Dataset {
  if (s.protection !== "utility_model") return data;
  const files: Dataset["files"] = {};
  for (const code of models) {
    if (data.files[code]?.timing) files[code] = modelFile(code, data.files[code], s.route === "pct");
  }
  return { ...data, files, settings: { ...data.settings, patent_term_years: utilityYears } };
}
