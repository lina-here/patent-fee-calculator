"""Gate sheet: plain-language page for one office (gates/<CODE>.md), read by Lina before she approves the office.

    python3 checks/gate_sheet.py <CODE> [--data-dir DIR] [--out-dir DIR] [--today YYYY-MM-DD]

Runs the engine (scripts/emit_examples.mjs) on the office's examples, then writes: blockers, who gets which reduction,
fees, worked examples (scenario, every line, totals, engine vs independent example), held and stale records, timing,
rounding, assumptions, approval line. Exit 1: unknown office, no examples, validate() problems for the office's file,
or the engine could not run. An engine/example mismatch is written as a blocker at the top, exit 0.
Every office with a data file counts as switched on for the run (the sheet shows what the engine would calculate).
"""

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from datetime import date, timedelta
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))

from checks.load import DATA_DIR, EUROPEAN_DATES_KINDS, SOURCE_DIR, load_dataset, validate  # noqa: E402
from scripts.copy_data import copy_data  # noqa: E402

OUT_DIR = REPO / "gates"
EMIT_SCRIPT = REPO / "scripts" / "emit_examples.mjs"
APPROVAL_LINE = "Approved by: ____ Date: ____"
TEMP_APPROVAL = {"approved_on": "1970-01-01", "approved_by": "Lina", "sheet": None}  # temp copy only, see module doc

OPERATOR_WORDS = {
    "eq": "is", "gt": "is more than", "gte": "is at least", "lt": "is less than", "lte": "is at most",
    "in": "is one of", "contains": "includes",
}
JOIN_SUBJECTS = {
    "all": "Every applicant must meet this",
    "any": "At least one applicant must meet this",
    "first": "The first-named applicant must meet this",
}
JOIN_QUALIFIERS = {"all": "every applicant", "any": "at least one applicant", "first": "the first-named applicant"}
BASE_WORDS = {
    "priority": "the priority date", "filing": "the filing date", "intl_filing": "the international filing date",
    "entry": "national-phase entry", "grant": "grant", "examination_request": "the examination request",
}
COUNT_WORDS = {
    "claims_total": "claims in total", "claims_independent": "independent claims",
    "claims_multiple_dependent": "multiple dependent claims", "pages_total": "pages in total",
    "pages_description": "pages of description", "sheets": "sheets", "drawings_sheets": "sheets of drawings",
    "priority_claims": "priority claims",
}
SCENARIO_FACTS = [
    "route", "ro", "isa", "ipea", "sis", "chapter2", "iper_favourable", "filing_format", "language", "ep_states", "ext_states",
    "up_requested", "years_budgeted",
]
MEASURE_WORDS = {
    **COUNT_WORDS, "claims_dependent": "dependent claims", "states_designated": "states designated", "states_extension": "extension states",
    "member_states": "member states chosen (at least one)",
}
ROUNDING_MODE_WORDS = {"half_up": "half up", "down": "down", "up": "up"}
TRANSLATION_WORDS = {"none": "none", "claims": "the claims", "full": "the full text", "other": "other"}


# ---------- words ----------

def plain(value) -> str:
    """Value as a person reads it."""
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, float) and value == int(value):
        return str(int(value))
    if isinstance(value, list):
        return ", ".join(plain(item) for item in value) or "none"
    return str(value).replace("_", " ")


def money(amount) -> str:
    if float(amount) == int(amount):
        return f"{int(amount):,}"
    return f"{amount:,.2f}"


def amount_text(amount, currency) -> str:
    return f"{money(amount)} {currency}"


def cell(text) -> str:
    return str(text).replace("|", "/").replace("\n", " ")


def source_text(sources) -> str:
    # Engine lines merge every version's sources: show each (part, url) once, first-seen order.
    links = dict.fromkeys(f"[{cell(source['part'])}]({source['url']})" for source in sources)
    return "; ".join(links)


def atom_in_words(condition: dict, facts: dict) -> tuple[str, bool]:
    """(words, uses an applicant fact)."""
    name = condition["fact"]
    fact = facts.get(name, {})
    label = fact.get("label", name)
    applicant = fact.get("scope") == "applicant"
    operator = next(key for key in OPERATOR_WORDS if key in condition)
    value = condition[operator]
    if operator == "in" and len(value) == 1:  # one choice reads as plain equality
        operator, value = "eq", value[0]
    subject = f"their {label}" if applicant else f"the {label}"
    return f"{subject} {OPERATOR_WORDS[operator]} {plain(value)}", applicant


def combinator_in_words(condition: dict, facts: dict, nested: bool) -> tuple[str, bool]:
    if "not" in condition:
        inner, applicant = combinator_in_words(condition["not"], facts, True) if is_combinator(condition["not"]) \
            else atom_in_words(condition["not"], facts)
        return f"it is not the case that {inner}", applicant
    key = "all" if "all" in condition else "any"
    parts = [
        combinator_in_words(part, facts, True) if is_combinator(part) else atom_in_words(part, facts)
        for part in condition[key]
    ]
    applicant = any(uses_applicant for _, uses_applicant in parts)
    words = (", and " if key == "all" else ", or ").join(text for text, _ in parts)
    return (f"({words})" if nested else words), applicant


def is_combinator(condition: dict) -> bool:
    return any(key in condition for key in ("all", "any", "not"))


def condition_in_words(condition: dict, facts: dict, join: str = "all") -> str:
    """Eligibility or fee condition as one sentence; `join` = how applicants' results combine (reductions)."""
    words, applicant = (
        combinator_in_words(condition, facts, False) if is_combinator(condition) else atom_in_words(condition, facts)
    )
    if applicant:
        return f"{JOIN_SUBJECTS[join]}: {words}."
    return f"{words[0].upper()}{words[1:]}."


def due_in_words(due: dict) -> str:
    base = BASE_WORDS[due["base"]]
    end = {"month_end": ", at the end of that month", "year_start": ", on 1 January of that year",
           "day_before": ", on the day before", "month_end_before": ", at the end of the month holding the day before"}.get(due.get("day"), "")
    if "renewal_year" in due:
        moved = {"entry": "moved to entry if earlier", "grant": "moved to grant if earlier", "none": "not moved"}
        when = {"day_before": "due the day before that year starts",
                "month_end_before": "due at the end of the month in which the year before ends"}.get(due.get("day"))
        if when:
            return f"renewal year {due['renewal_year']}: {when}, counted from {base} ({moved[due['catch_up']]})"
        return (f"renewal year {due['renewal_year']}: due when that year starts, counted from {base}{end} "
                f"({moved[due['catch_up']]})")
    if due["months"] == 0:
        return f"on {base}{end}"
    return f"{due['months']} months after {base}{end}"


def effect_in_words(reduction: dict) -> str:
    if "pct" in reduction:
        return f"{plain(reduction['pct'])} percent taken off"
    if "payable_fraction" in reduction:
        numerator, denominator = reduction["payable_fraction"]
        return f"{numerator}/{denominator} of the amount is payable"
    versions = reduction["amount_versions"]
    return "reduced amount payable: " + "; ".join(
        f"{amount_text(v['amount'], v['currency'])} from {v['valid_from']}"
        + (f" to {v['valid_to']}" if "valid_to" in v else "")
        for v in versions
    )


def quantity_in_words(quantity: dict) -> str:
    measures = quantity["measure"] if isinstance(quantity["measure"], list) else [quantity["measure"]]
    measure = " plus ".join(MEASURE_WORDS.get(name, name) for name in measures)
    text = f"charged on the number of {measure} above {plain(quantity['over'])}"
    if "upto" in quantity:
        text += f", up to {plain(quantity['upto'])}"
    if "block" in quantity:
        if quantity.get("whole_blocks"):
            text += f", in whole blocks of {plain(quantity['block'])} (a part block is not charged)"
        else:
            text += f", in blocks of {plain(quantity['block'])} (a part block counts as a block)"
    return text


# ---------- sections ----------

def office_section(office: dict) -> list[str]:
    gate = office["gate"]
    status = f"approved on {gate['approved_on']} by {gate['approved_by']}" if gate["approved_on"] else "not approved yet"
    return [
        "## The office",
        "",
        f"- Name: {office['name']} ({office['code']})",
        f"- Kind: {plain(office['kind'])}; roles: {', '.join(office['roles'])}",
        f"- Guide: {office['guide_url']}",
        f"- Fee schedule: {office['schedule_url']}",
        f"- Gate status: {status}",
        *translation_lines(office),
        "",
    ]


def translation_lines(office: dict) -> list[str]:
    """Validation state: translation of the European patent it requires (cost not in the totals)."""
    translation = office.get("translation")
    if office["kind"] != "validation_state" or not translation:
        return []
    return [
        f"- Translation required: {TRANSLATION_WORDS[translation['requirement']]}. {translation['text']}",
        f"- Translation source: {source_text(translation['sources'])}",
        "- Translation costs are not included in the amounts.",
    ]


def fee_section(office_file: dict, facts: dict) -> list[str]:
    lines = ["## Fees in this file", ""]
    for fee in office_file["fees"]:
        lines.append(f"### {fee['name']}")
        lines.append("")
        lines.append(f"- Stage: {plain(fee['stage'])}; due: {due_in_words(fee['due'])}")
        for version in fee["versions"]:
            until = f" to {version['valid_to']}" if "valid_to" in version else " until changed"
            lines.append(f"- Amount: {amount_text(version['amount'], version['currency'])}, from {version['valid_from']}{until}")
        if "quantity" in fee:
            lines.append(f"- {quantity_in_words(fee['quantity'])}")
        if "when" in fee:
            lines.append(f"- Applies when: {condition_in_words(fee['when'], facts)}")
        if "payable" in fee:
            lines.append(f"- Payable: {plain(fee['payable'])}")
        if fee.get("credit") and "credit_if" in fee:
            lines.append(f"- This amount is credited back only when reduction {fee['credit_if']} applies to the "
                         "scenario (deducted from totals); otherwise 0, never assumed.")
        elif "credit_eligibility" in fee:
            gate = fee["credit_eligibility"]
            lines.append(f"- This amount is credited back only when: {gate['explain']} "
                         f"({JOIN_QUALIFIERS[gate['join']]} must qualify).")
            lines.append(f"- Who qualifies for this credit: {condition_in_words(gate['eligibility'], facts, gate['join'])}")
        elif fee.get("credit"):
            lines.append("- This amount is credited back (deducted from totals).")
        if "credit_unless" in fee:
            ref = fee["credit_unless"]
            lines.append(f"- This amount is not credited while reduction {ref['reduction']} of {ref['office']} may apply "
                         "(the credit assumes the full fee was paid): 0 when it applies or is undecided.")
        if "credit_cap" in fee:
            lines.append(f"- The credit is at most what is left of {' + '.join(fee['credit_cap'])} after "
                         "reductions (0 when none of them is due); any rest is not set against other fees.")
        if fee.get("priced_on") == "intl_filing":
            lines.append("- Uses the amount in force on the international filing date, not on the due date.")
        if "payer_office" in fee:
            payer = fee["payer_office"]
            lines.append(f"- Collected by {'the receiving Office' if payer == 'RO' else payer}")
        lines.append(f"- Source: {source_text(fee['sources'])}; last checked {fee['checked_on']}")
        if "held" in fee:
            lines.append(f"- HELD (not used in totals): {fee['held']['reason']}")
        lines.append("")
    return lines


def reduction_section(office_file: dict, facts: dict) -> list[str]:
    lines = ["## Who gets which reduction", ""]
    if not office_file["reductions"]:
        return lines + ["This file has no reductions.", ""]
    names = {fee["id"]: fee["name"] for fee in office_file["fees"]}
    for reduction in office_file["reductions"]:
        lines += [f"### {reduction['explain']}", ""]
        lines.append(f"- Applies to: {'; '.join(names[fee_id] for fee_id in reduction['applies_to'])}")
        lines.append(f"- Effect: {effect_in_words(reduction)}")
        lines.append(f"- Who qualifies: {condition_in_words(reduction['eligibility'], facts, reduction['join'])}")
        stacking = "can be combined with other reductions" if reduction["stacks"] else "cannot be combined with other reductions"
        lines.append(f"- Applied at step {reduction['order']}; {stacking}")
        needed = [facts.get(name, {}).get("label", name) for name in reduction["facts_needed"]]
        lines.append(f"- Facts asked of the user: {', '.join(needed) or 'none'}")
        lines.append(f"- Source: {source_text(reduction['sources'])}; last checked {reduction['checked_on']}")
        lines.append("")
    return lines


def scenario_lines(example: dict, facts: dict, settings: dict) -> list[str]:
    scenario = example["scenario"]
    out = [f"- Calculated as of: {example['today']}"]
    out.append(f"- Priority date: {scenario['priority_date']}")
    if "intl_filing_date" in scenario:
        out.append(f"- International filing date: {scenario['intl_filing_date']}")
    for name in SCENARIO_FACTS:
        if name in scenario and scenario[name] not in (None, ""):
            out.append(f"- {facts.get(name, {}).get('label', name)}: {plain(scenario[name])}")
    extended = [office for office, flag in scenario.get("entry_extended", {}).items() if flag]
    if extended:
        out.append(f"- entry deadline extended for: {', '.join(extended)}")
    out.append(f"- Offices to pay: {plain(scenario['offices']) if scenario['offices'] else 'none'}")
    for position, applicant in enumerate(scenario["applicants"], start=1):
        name = f" ({applicant['name']})" if "name" in applicant else ""
        facts_text = "; ".join(
            f"{facts.get(f'applicant.{key}', {}).get('label', key)}: {plain(value)}" for key, value in applicant.items()
            if key != "name"
        )
        out.append(f"- Applicant {position}{name}: {facts_text}")
    counts = "; ".join(f"{COUNT_WORDS.get(key, key)}: {plain(value)}" for key, value in scenario["counts"].items())
    out.append(f"- Counts: {counts}")
    for office, override in scenario.get("overrides", {}).items():
        parts = []
        for key, value in override.items():
            if isinstance(value, dict):
                parts.append(f"{plain(key)} " + ", ".join(f"{COUNT_WORDS.get(k, k)} {plain(v)}" for k, v in value.items()))
            else:
                parts.append(f"{plain(key)} {plain(value)}")
        out.append(f"- Overrides for {office}: {'; '.join(parts)}")
    out.append(f"- Display currency: {scenario['display_currency']}")
    return out


def line_notes(line: dict) -> str:
    notes = []
    for reduction in line["reductions"]:
        notes.append(f"{reduction['explain']} (full amount {amount_text(line['base_amount'], line['currency'])})")
    notes += [f"Not applied: {refused['why']}" for refused in line["refused"]]
    if line.get("quantity") is not None:
        notes.append(f"quantity {plain(line['quantity'])}")
    if line.get("flag") == "stale":
        notes.append("may be out of date")
    if line.get("held_flat"):
        notes.append("amount held flat at the last published rate")
    if line.get("credit"):
        notes.append("credit, deducted" if line["amount"] else "credit, not applied")
    if line.get("capped"):  # amount differs from the credit's own: say why
        notes.append("capped at what is left of the fees it is set against")
    if line.get("payer_office"):
        notes.append(f"collected by {line['payer_office']}")
    return "; ".join(notes) or "none"


def total_lines(result: dict, window: int) -> list[str]:
    totals = result["totals"]["by_currency"]
    if not totals:
        return ["No amounts due."]
    out = []
    for currency in sorted(totals):
        within, projected = totals[currency]["within"], totals[currency]["projected"]
        out.append(f"Total {currency}: {money(within + projected)} "
                   f"(due within {window} months at published rates: {money(within)}; projected: {money(projected)})")
    return out


def fee_name(dataset: dict, fee_id: str, office: str | None = None) -> str:
    for code in ([office] if office else []) + list(dataset["files"]):
        for fee in dataset["files"].get(code, {}).get("fees", []):
            if fee["id"] == fee_id:
                return fee["name"]
    return fee_id


def note_in_words(dataset: dict, flag: dict) -> str:
    name = fee_name(dataset, flag["fee_id"], flag.get("office")) if "fee_id" in flag else ""
    return {
        "held": f"{name} is held and left out of the totals",
        "stale": f"{name} may be out of date",
        "no_amount": f"{name} falls due but no amount is in force on that date",
        "priority_lost": "the priority claim is lost, so dates count from the international filing date",
        "priority_restored": "filed after the priority year: restoration of priority is assumed granted; its fee is not included",
    }[flag["flag"]]


def example_section(example: dict, result: dict, dataset: dict) -> list[str]:
    facts, settings = dataset["facts"], dataset["settings"]
    out = [f"### {example['id']}: {example['title']}", "", "Scenario:", ""]
    out += scenario_lines(example, facts, settings)
    out += ["", "Lines the engine calculated:", ""]
    if result["lines"]:
        out += ["| Fee | Due | Amount | Reduction and why | Source |", "| --- | --- | --- | --- | --- |"]
        for line in result["lines"]:
            counted = "" if line["bucket"] == "within" else " (projected)"
            out.append(
                f"| {cell(line['name'])} | {line['due']}{counted} | {amount_text(line['amount'], line['currency'])} "
                f"| {cell(line_notes(line))} | {cell(source_text(line['sources']))} |"
            )
    else:
        out.append("No lines.")
    out += [""] + [f"{text}  " for text in total_lines(result, settings["within_bucket_months"])]
    if result["not_covered"]:
        out += ["", f"Not covered in this run: {', '.join(result['not_covered'])}."]
    notes = [note_in_words(dataset, flag) for flag in result["flags"]]
    if notes:
        out += ["", "Engine notes: " + "; ".join(notes) + "."]
    out += ["", f"Independent worked calculation: {example['worked']}", ""]
    matches = result["match"]
    out.append(f"Engine result matches the independent example: {'yes' if matches else 'no'}")
    if not matches:
        expected = example["expected"]
        out += ["", "The independent example expected:", ""]
        # Fee ids repeat across files (search_fee_USD in every ISA): name from this scenario's engine lines only.
        names = {line["fee_id"]: line["name"] for line in result["lines"]}
        out += [f"- {names.get(line['fee_id'], line['fee_id'] + ' (no such line in the engine result)')}: "
                f"{amount_text(line['amount'], line['currency'])}" for line in expected["lines"]]
        out += [f"- Total {currency}: {money(total)}" for currency, total in sorted(expected["total_by_currency"].items())]
    out.append("")
    return out


def held_section(office_file: dict) -> list[str]:
    held = [fee for fee in office_file["fees"] if "held" in fee]
    out = ["## Held records (not used in totals)", ""]
    if not held:
        return out + ["No held records.", ""]
    return out + [f"- {fee['name']}: {fee['held']['reason']}" for fee in held] + [""]


def stale_records(office_file: dict, today: date, stale_days: int) -> list[tuple[str, str]]:
    """(name, checked_on) of records checked before today - stale_days (same rule as the engine)."""
    limit = (today - timedelta(days=stale_days)).isoformat()
    records = [(f"{fee['name']} (fee)", fee["checked_on"]) for fee in office_file["fees"]]
    records += [(f"{reduction['explain']} (reduction)", reduction["checked_on"]) for reduction in office_file["reductions"]]
    if "timing" in office_file:
        records.append(("Timing defaults", office_file["timing"]["checked_on"]))
    records += [(f"Rounding rule for {currency}", rule["checked_on"]) for currency, rule in office_file["rounding"].items()]
    return [(name, checked) for name, checked in records if checked < limit]


def stale_section(office_file: dict, today: date, settings: dict) -> list[str]:
    stale = stale_records(office_file, today, settings["stale_days"])
    out = [f"## Stale records (checked more than {settings['stale_days']} days before {today.isoformat()})", ""]
    if not stale:
        return out + ["No stale records.", ""]
    out.append("These records may be out of date and are flagged so on the page:")
    out.append("")
    return out + [f"- {name}: last checked {checked}" for name, checked in stale] + [""]


def timing_section(office: dict, office_file: dict, settings: dict) -> list[str]:
    out = ["## Timing defaults", ""]
    timing = office_file.get("timing")
    if office["kind"] in EUROPEAN_DATES_KINDS:
        out.append("- Its dates come from the European patent: filing, priority, entry, examination request and grant, "
                   "with any change made for the European patent in the form. Its lines show only once the European "
                   "Patent Office (EP) is approved.")
    elif timing:
        out.append(f"- Entry: {timing['entry_months']} months from priority" if "entry_months" in timing
                   else "- Entry: none (direct filing only, outside the PCT)")
        if "entry_months_extended" in timing:
            out.append(f"- Entry, extended: {timing['entry_months_extended']} months from priority")
        if timing.get("grant_base") == "examination_request":
            out.append(f"- Grant: {timing['grant_after_months']} months after the request for examination")
        else:
            out.append(f"- Grant: {timing['grant_after_months']} months after national entry (PCT route) or after filing (direct route)")
        if "examination_request_months" in timing:
            base = BASE_WORDS[timing.get("examination_request_base", "filing")]
            out.append(f"- Examination request: {timing['examination_request_months']} months after {base}")
        else:
            out.append("- Examination request: made at entry (PCT route) or filing (direct route)")
        out.append(f"- Source: {source_text(timing['sources'])}; last checked {timing['checked_on']}")
    else:
        out.append("- This file sets no timing defaults.")
    out.append("")
    out.append("Settings that apply to every office:")
    out.append("")
    for key, words in (("priority_months", "Priority period"), ("priority_restoration_months", "Priority restoration window")):
        sources = settings["settings_sources"][key]
        out.append(f"- {words}: {settings[key]} months. Source: {source_text(sources)}")
    out.append(f"- Totals are split at {settings['within_bucket_months']} months: due within that window at published "
               "rates, or projected.")
    out.append(f"- A record not checked for {settings['stale_days']} days is flagged as possibly out of date.")
    out.append("")
    return out


def rounding_section(office_file: dict) -> list[str]:
    out = ["## Rounding rules", ""]
    for currency, rule in sorted(office_file["rounding"].items()):
        out.append(f"- {currency}: rounded {ROUNDING_MODE_WORDS[rule['mode']]} to a step of {plain(rule['step'])}. "
                   f"Source: {source_text(rule['sources'])}; last checked {rule['checked_on']}")
    return out + [""]


def assumptions_section(office_file: dict) -> list[str]:
    out = ["## Assumptions", ""]
    if not office_file["assumptions"]:
        return out + ["No assumptions listed.", ""]
    return out + [f"- {text}" for text in office_file["assumptions"]] + [""]


def blocker_lines(results: list[dict]) -> list[str]:
    bad = [result["id"] for result in results if not result["match"]]
    if not bad:
        return []
    return [f"**BLOCKER: the engine result differs from the independent example for {', '.join(bad)}. "
            "Do not approve this office until the difference is resolved.**", ""]


def build_sheet(code: str, dataset: dict, results: list[dict], today: date) -> str:
    office = next(item for item in dataset["offices"] if item["code"] == code)
    office_file = dataset["files"][code]
    facts, settings = dataset["facts"], dataset["settings"]
    by_id = {result["id"]: result for result in results}
    lines = [f"# Gate sheet: {office['name']} ({code})", "", f"Generated on {today.isoformat()}.", ""]
    lines += blocker_lines(results)
    lines += ["Read each part below. The office can go live only when you approve it at the end.",
              "Amounts in the examples are calculated as if every office with data were switched on.", ""]
    lines += office_section(office)
    lines += reduction_section(office_file, facts)
    lines += fee_section(office_file, facts)
    lines += ["## Worked examples", ""]
    for example in dataset["examples"][code]:
        lines += example_section(example, by_id[example["id"]], dataset)
    lines += held_section(office_file)
    lines += stale_section(office_file, today, settings)
    lines += timing_section(office, office_file, settings)
    lines += rounding_section(office_file)
    lines += assumptions_section(office_file)
    lines += [APPROVAL_LINE, ""]
    return "\n".join(lines)


# ---------- run ----------

def problems_for(code: str, report: dict, other_codes: set) -> list[str]:
    """validate() problems that belong to this office's file or to no file (settings, facts, engine)."""
    found = []
    for check, problems in report.items():
        for problem in problems:
            segments = problem.split(":")[0].split("/")
            owner = segments[1] if segments[0] in ("offices", "examples") and len(segments) > 1 else segments[0]
            if owner not in other_codes:
                found.append(f"{check}: {problem}")
    return found


def run_engine(data_dir: Path, work_dir: Path) -> list[dict]:
    """Engine on the examples of a copy of data/ where every office is switched on; returns emit_examples' list."""
    data_copy = work_dir / "data"
    shutil.copytree(data_dir, data_copy)
    offices = json.loads((data_copy / "offices.json").read_text(encoding="utf-8"))
    for office in offices:
        office["gate"] = dict(TEMP_APPROVAL)
    (data_copy / "offices.json").write_text(json.dumps(offices), encoding="utf-8")
    copy_data(data_copy, work_dir / "site-data")
    out_file = work_dir / "examples.json"
    done = subprocess.run(
        ["node", str(EMIT_SCRIPT), "--site-data", str(work_dir / "site-data"), "--out", str(out_file)],
        cwd=REPO, capture_output=True, text=True,
    )
    if done.returncode not in (0, 1) or not out_file.exists():  # 1 = some example differs: shown on the sheet
        raise RuntimeError(f"engine failed to run:\n{done.stderr or done.stdout}")
    return json.loads(out_file.read_text(encoding="utf-8"))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("code", help="office code, e.g. EP or ISA-EP")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--out-dir", type=Path, default=OUT_DIR)
    parser.add_argument("--today", default=date.today().isoformat())
    args = parser.parse_args(argv)
    code, today = args.code, date.fromisoformat(args.today)

    dataset = load_dataset(args.data_dir)
    if code not in {office["code"] for office in dataset["offices"]} or code not in dataset["files"]:
        print(f"{code}: no such office with a data file", file=sys.stderr)
        return 1
    if not dataset["examples"].get(code):
        print(f"{code}: no examples (data/examples/{code}.json); no sheet written", file=sys.stderr)
        return 1
    other_codes = ({office["code"] for office in dataset["offices"]} | set(dataset["files"])) - {code}
    problems = problems_for(code, validate(args.data_dir, SOURCE_DIR), other_codes)
    if problems:
        print(f"{code}: data checks report problems; no sheet written", file=sys.stderr)
        for problem in problems:
            print(f"  {problem}", file=sys.stderr)
        return 1
    with tempfile.TemporaryDirectory() as work:
        try:
            results = [result for result in run_engine(args.data_dir, Path(work)) if result["office"] == code]
        except RuntimeError as error:
            print(error, file=sys.stderr)
            return 1
    args.out_dir.mkdir(parents=True, exist_ok=True)
    path = args.out_dir / f"{code}.md"
    path.write_text(build_sheet(code, dataset, results, today), encoding="utf-8")
    mismatched = [result["id"] for result in results if not result["match"]]
    print(f"{path}: {len(results)} example(s), not matching: {', '.join(mismatched) or 'none'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
