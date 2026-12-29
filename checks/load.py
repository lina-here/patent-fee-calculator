"""Load data/ and check it. Used by checks/tests/test_data.py and the gate sheet generator.

Check = function -> list of problems ("<where>: <what>"); [] = pass. Vocabulary below = data/schema.md: change both.
Data checks take the dict from load_dataset(); no_number_literals_in_engine takes the engine folder.
"""

import json
import math
import re
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

REPO = Path(__file__).resolve().parents[1]
DATA_DIR = REPO / "data"
SOURCE_DIR = REPO / "site" / "src"  # all site TypeScript: engine, ui, main

SETTINGS_KEYS = {
    "stale_days", "within_bucket_months", "default_years", "rates_source", "priority_months",
    "priority_restoration_months", "patent_term_years", "compare_max", "settings_sources",
}
SETTINGS_OPTIONAL = {"applicant_discounts"}  # product switch, boolean
# legal periods: each needs a settings_sources entry
SOURCED_SETTINGS = {"priority_months", "priority_restoration_months", "patent_term_years"}
# whole-number settings and their least value (date arithmetic: a text or fraction would silently go wrong)
WHOLE_SETTINGS = {"stale_days": 0, "within_bucket_months": 0, "default_years": 1, "priority_months": 1,
                  "priority_restoration_months": 0, "patent_term_years": 1}
PERCENT_RANGE = (0, 100)  # reduction pct: percent taken off
# fee `when` facts naming states: each value must be an offices.json code of this kind
STATE_FACT_KINDS = {"ep_states": "validation_state", "ext_states": "extension_state"}
SETTING_SOURCE_KEYS = {"url", "part"}
FACT_SCOPES = {"scenario", "applicant"}
FACT_TYPES = {"enum", "boolean", "string", "number", "string[]"}
OFFICE_KINDS = {"national", "regional", "international_authority", "unitary", "validation_state", "extension_state"}
ROLES = {"RO", "ISA", "IPEA", "SISA", "DO"}
STAGES = {"international", "filing", "entry", "search", "examination", "grant", "renewal", "validation", "extension", "other"}
BASES = {"priority", "filing", "intl_filing", "entry", "grant", "examination_request"}
CATCH_UP = {"entry", "grant", "none"}
DUE_DAYS = {"same", "month_end", "year_start", "day_before", "month_end_before"}
PAYABLE = {"before_grant", "after_grant", "grant_year_and_after", "grant_calendar_year_and_after", "always"}
MEASURES = {
    "claims_total", "claims_independent", "claims_dependent", "claims_multiple_dependent", "pages_total", "pages_description", "sheets",
    "drawings_sheets", "priority_claims", "states_designated", "states_extension",
    "member_states",
}
ROUNDING_MODES = {"half_up", "down", "up"}
JOINS = {"all", "any", "first"}
OPERATORS = {"eq", "in", "gt", "gte", "lt", "lte", "contains"}
COMBINATORS = {"all", "any", "not"}
OPERATORS_BY_TYPE = {
    "enum": {"eq", "in"},
    "boolean": {"eq"},
    "string": {"eq", "in"},
    "number": {"eq", "in", "gt", "gte", "lt", "lte"},
    "string[]": {"contains"},
}
VALUE_KIND = {"enum": "string", "boolean": "boolean", "string": "string", "number": "number", "string[]": "string"}

FEE_REQUIRED = {"id", "stage", "name", "versions", "due", "sources", "checked_on"}
FEE_OPTIONAL = {"quantity", "when", "payable", "payer_office", "credit", "credit_if", "credit_unless", "credit_cap",
                "priced_on", "held", "credit_eligibility"}
CREDIT_ELIGIBILITY_KEYS = {"eligibility", "join", "facts_needed", "explain"}
PRICED_ON = {"intl_filing"}
REDUCTION_REQUIRED = {
    "id", "applies_to", "eligibility", "join", "order", "stacks", "facts_needed", "explain", "sources", "checked_on",
}
REDUCTION_AMOUNT_KEYS = {"pct", "amount_versions", "payable_fraction"}
REDUCTION_OPTIONAL = {"name"}  # short readable label for result lines
FILE_REQUIRED = {"office", "rounding", "fees", "reductions", "assumptions"}
TIMING_REQUIRED = {"grant_after_months", "sources", "checked_on"}
TIMING_OPTIONAL = {"entry_months", "entry_months_extended", "examination_request_months", "examination_request_base", "grant_base"}
TIMING_TEXT_KEYS = {"sources", "checked_on", "examination_request_base", "grant_base"}
GRANT_BASES = {"examination_request"}  # absent = entry (PCT) or filing (direct)
EXAMINATION_REQUEST_BASES = {"priority", "filing", "entry"}
OFFICE_KEYS = {"code", "name", "kind", "roles", "guide_url", "schedule_url", "gate"}
GATE_KEYS = {"approved_on", "approved_by", "sheet"}
COMPETENCE_ROLES = {"ISA", "IPEA", "SISA"}  # entries that may carry competence
SEARCHING_TEXTS = {"earlier_search", "lower_fees", "later", "other"}
CHOSEN_RO = "RO"  # payer_office value: the receiving Office of the scenario
COMPETENCE_KEYS = {"ro"}
COMPETENCE_OPTIONAL = {"isa", "isa_excluded", "isa_by_ro", "sources"}  # sources: the guide pages the lists come from
TRANSLATION_KEYS = {"requirement", "text", "sources"}  # validation_state entries only, required there
TRANSLATION_REQUIREMENTS = {"none", "claims", "full", "other"}
EUROPEAN_DATES_KINDS = {"validation_state", "unitary"}  # no timing of their own: dates come from the EP file
EUROPEAN_PATENT_OFFICE = "EP"  # grants the European patent; its file's timing gives those offices their dates
MONTHS_IN_YEAR = range(1, 13)  # calendar months, reminder `month`
RECHECK_KEYS = {"reminders", "watch"}  # recheck.json, read by scripts/recheck.py
REMINDER_KEYS = {"text"}
REMINDER_OPTIONAL = {"month"}  # absent = every month
WATCH_KEYS = {"url", "why"}
EXAMPLE_KEYS = {"id", "title", "scenario", "today", "expected", "worked", "author", "checked_on"}
SOURCE_REQUIRED = {"url", "part", "page_updated"}
SOURCE_OPTIONAL = {"amount", "currency", "valid_from"}
ROUNDING_KEYS = {"step", "mode", "sources", "checked_on"}
VERSION_REQUIRED, VERSION_OPTIONAL = {"amount", "currency", "valid_from"}, {"valid_to"}
FACT_KEYS = {"scope", "type", "label"}
CURRENCIES_REQUIRED, CURRENCIES_OPTIONAL = {"codes"}, {"standard", "list", "source"}
APPROVER = "Lina"  # only Lina switches an office on (gate.approved_by)
SCENARIO_REQUIRED = {
    "id", "label", "route", "chapter2", "filing_format", "language", "priority_date", "applicants", "counts", "offices",
    "ep_states", "ext_states", "up_requested", "entry_extended", "years_budgeted", "display_currency", "overrides",
}
SCENARIO_OPTIONAL = {"member_states", "ro", "isa", "ipea", "sis", "intl_filing_date", "iper_favourable", "include_renewals"}  # include_renewals absent = true
COUNTS_KEYS = {
    "claims_total", "claims_independent", "claims_multiple_dependent", "pages_total", "pages_description", "sheets",
    "drawings_sheets",
}
COUNTS_OPTIONAL = {"priority_claims"}  # absent in scenarios saved before it existed: read as 0
APPLICANT_REQUIRED = {"kind", "nationality", "residence"}
APPLICANT_OPTIONAL = {
    "name", "size", "employees", "turnover_eur", "balance_sheet_eur", "gross_income_usd", "prior_filings_ep_5y", "prior_us_applications",
    "licensed_to_large", "owned_by_larger", "stake_in_same_field_company", "is_inventor", "is_student",
}
OVERRIDE_KEYS = {"counts", "grant_counts", "grant_after_months", "examination_request_months"}
OPEN_END = "9999-12-31"  # stands in for a missing valid_to when comparing periods

# token starting with a digit, not inside an identifier: 45, 1.5 (-> "1", "5"), 0x10, 1_000, 10n
NUMBER_TOKEN = re.compile(r"(?<![\w$])\d\w*")
ALLOWED_NUMBER_TOKENS = {"0", "1"}
EXEMPT_MARKERS = ("// format", "// unit")  # format: output layout; unit: unit of measure (percent, base 10, months per year)


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_dataset(data_dir: Path = DATA_DIR) -> dict:
    """data/ -> {settings, offices, facts, hosts, currencies, recheck (None when absent), files: {code: office file},
    examples: {code: list}}."""
    files: dict = {}
    for path in sorted((data_dir / "fees").glob("*.json")) + sorted((data_dir / "fees" / "intl").glob("*.json")):
        if path.stem in files:
            raise ValueError(f"{path}: office code {path.stem} has two fee files")
        files[path.stem] = read_json(path)
    return {
        "settings": read_json(data_dir / "settings.json"),
        "offices": read_json(data_dir / "offices.json"),
        "facts": read_json(data_dir / "facts.json"),
        "hosts": read_json(data_dir / "hosts.json"),
        "currencies": read_json(data_dir / "currencies.json"),
        "recheck": read_json(data_dir / "recheck.json") if (data_dir / "recheck.json").exists() else None,
        "files": files,
        "attorney": {path.stem: read_json(path) for path in sorted((data_dir / "attorney").glob("*.json"))},
        "rates": read_json(data_dir / "rates.json") if (data_dir / "rates.json").exists() else None,
        "reduction_guide": read_json(data_dir / "reduction-guide.json") if (data_dir / "reduction-guide.json").exists() else None,
        "utility_schedules": read_json(data_dir / "utility-schedules.json") if (data_dir / "utility-schedules.json").exists() else None,
        "searching_authorities": read_json(data_dir / "searching-authorities.json") if (data_dir / "searching-authorities.json").exists() else None,
        "examples": {path.stem: read_json(path) for path in sorted((data_dir / "examples").glob("*.json"))},
    }


# ---------- helpers ----------

def is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def is_text(value) -> bool:
    return isinstance(value, str) and value.strip() != ""


def is_whole(value, least: int = 0) -> bool:
    """A whole number (1.0 counts) of at least `least`."""
    return is_number(value) and math.isfinite(value) and value == int(value) and value >= least


def is_date(value) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


VALUE_TEST = {
    "enum": lambda value: isinstance(value, str),
    "boolean": lambda value: isinstance(value, bool),
    "string": lambda value: isinstance(value, str),
    "number": is_number,
    "string[]": lambda value: isinstance(value, str),
}


def as_list(value) -> list:
    return value if isinstance(value, list) else []


def as_dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def fees(dataset):
    """(where, fee record) for every fee in every office file."""
    for code, office_file in dataset["files"].items():
        for index, fee in enumerate(as_list(as_dict(office_file).get("fees"))):
            yield f"{code}/{as_dict(fee).get('id', f'fees[{index}]')}", as_dict(fee)


def reductions(dataset):
    for code, office_file in dataset["files"].items():
        for index, reduction in enumerate(as_list(as_dict(office_file).get("reductions"))):
            yield f"{code}/{as_dict(reduction).get('id', f'reductions[{index}]')}", as_dict(reduction)


def timings(dataset):
    for code, office_file in dataset["files"].items():
        if "timing" in as_dict(office_file):
            yield f"{code}/timing", as_dict(office_file["timing"])


def translations(dataset):
    """(where, translation) for every office entry carrying one."""
    for office in as_list(dataset["offices"]):
        office = as_dict(office)
        if "translation" in office:
            yield f"offices/{office.get('code')}/translation", as_dict(office["translation"])


def rounding_rules(dataset):
    """(where, rounding rule) for every currency rule in every office file."""
    for code, office_file in dataset["files"].items():
        for currency, rule in as_dict(as_dict(office_file).get("rounding")).items():
            yield f"{code}/rounding/{currency}", as_dict(rule)


def currency_codes(dataset) -> set:
    return set(as_list(as_dict(dataset["currencies"]).get("codes")))


def period(version: dict) -> tuple[str, str]:
    return str(version.get("valid_from")), str(version.get("valid_to", OPEN_END))


def overlaps(first: dict, second: dict) -> bool:
    (first_from, first_to), (second_from, second_to) = period(first), period(second)
    return first_from <= second_to and second_from <= first_to


def versioned(dataset):
    """(where, versions list) for fee versions and reduction amount_versions."""
    for where, fee in fees(dataset):
        yield where, as_list(fee.get("versions"))
    for where, reduction in reductions(dataset):
        if "amount_versions" in reduction:
            yield where, as_list(reduction["amount_versions"])


def setting_sources(dataset):
    for key, sources in as_dict(as_dict(dataset["settings"]).get("settings_sources")).items():
        for index, source in enumerate(as_list(sources)):
            yield f"settings_sources/{key}", index, as_dict(source)


def competences(dataset):
    """(where, competence) for every office entry whose competence cites its sources."""
    for office in as_list(dataset["offices"]):
        office = as_dict(office)
        if "sources" in as_dict(office.get("competence")):
            yield f"offices/{office.get('code')}/competence", office["competence"]


def source_lists(dataset):
    for where, record in [*fees(dataset), *reductions(dataset), *timings(dataset), *rounding_rules(dataset),
                          *translations(dataset), *competences(dataset)]:
        yield where, record.get("sources")


# ---------- checks ----------

def every_amount_has_source_and_checked_on(dataset) -> list[str]:
    problems = []
    for where, sources in source_lists(dataset):
        if not isinstance(sources, list) or not sources:
            problems.append(f"{where}: no sources")
            continue
        for index, source in enumerate(sources):
            source = as_dict(source)
            missing = sorted(key for key in SOURCE_REQUIRED if not is_text(source.get(key)))
            if missing:
                problems.append(f"{where}: source {index} lacks {', '.join(missing)}")
            elif not is_date(source["page_updated"]):
                problems.append(f"{where}: source {index} page_updated not a date")
            if "valid_from" in source and not is_date(source["valid_from"]):
                problems.append(f"{where}: source {index} valid_from not a date")
            if "amount" in source and not is_number(source["amount"]):
                problems.append(f"{where}: source {index} amount not a number")
    for where, record in [*fees(dataset), *reductions(dataset), *timings(dataset), *rounding_rules(dataset)]:
        if not is_date(record.get("checked_on")):
            problems.append(f"{where}: checked_on missing or not a date")
    for where, versions in versioned(dataset):
        if not versions:
            problems.append(f"{where}: no versions")
        for index, version in enumerate(versions):
            if not is_number(as_dict(version).get("amount")):
                problems.append(f"{where}: version {index} amount missing or not a number")
    return problems


def host_allowed(url, hosts) -> bool:
    if not isinstance(url, str):
        return False
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    return parts.scheme == "https" and any(host == allowed or host.endswith("." + allowed) for allowed in hosts)


def sources_on_allowed_hosts(dataset) -> list[str]:
    hosts = dataset["hosts"]
    problems = []
    for where, sources in source_lists(dataset):
        for index, source in enumerate(as_list(sources)):
            url = as_dict(source).get("url")
            if not host_allowed(url, hosts):
                problems.append(f"{where}: source {index} url {url!r} not https on an allowed host")
    for where, index, source in setting_sources(dataset):
        if not host_allowed(source.get("url"), hosts):
            problems.append(f"{where}: source {index} url {source.get('url')!r} not https on an allowed host")
    for office in as_list(dataset["offices"]):
        office = as_dict(office)
        for key in ("guide_url", "schedule_url"):
            if not host_allowed(office.get(key), hosts):
                problems.append(f"offices/{office.get('code')}: {key} {office.get(key)!r} not https on an allowed host")
    return problems


def condition_problems(condition, facts: dict, where: str) -> list[str]:
    if not isinstance(condition, dict):
        return [f"{where}: condition {condition!r} not an object"]
    combinators = COMBINATORS & condition.keys()
    if combinators:
        if len(condition) != 1:
            return [f"{where}: combinator mixed with other keys {sorted(condition)}"]
        key = next(iter(combinators))
        if key == "not":
            return condition_problems(condition["not"], facts, where)
        children = condition[key]
        if not isinstance(children, list) or not children:
            return [f"{where}: {key} needs a non-empty list"]
        return [problem for child in children for problem in condition_problems(child, facts, where)]
    fact = condition.get("fact")
    operators = sorted(OPERATORS & condition.keys())
    extra = sorted(condition.keys() - OPERATORS - {"fact"})
    if not isinstance(fact, str) or fact not in facts:  # a list or other non-text: problem line, never a crash
        return [f"{where}: unknown fact {fact!r}"]
    if len(operators) != 1 or extra:
        return [f"{where}: fact {fact} needs exactly one operator of {sorted(OPERATORS)}, has {operators + extra}"]
    operator, value = operators[0], condition[operators[0]]
    definition = as_dict(facts[fact])
    fact_type = definition.get("type")
    if operator not in OPERATORS_BY_TYPE.get(fact_type, set()):
        return [f"{where}: fact {fact} ({fact_type}) takes {sorted(OPERATORS_BY_TYPE.get(fact_type, set()))}, not {operator}"]
    if operator == "in" and (not isinstance(value, list) or not value):
        return [f"{where}: fact {fact} 'in' needs a non-empty list"]
    items = value if operator == "in" else [value]
    if not all(VALUE_TEST[fact_type](item) for item in items):
        return [f"{where}: fact {fact} {operator} needs a {VALUE_KIND[fact_type]}, has {value!r}"]
    if fact_type == "enum":
        unknown = [item for item in items if item not in definition.get("values", [])]
        if unknown:
            return [f"{where}: fact {fact} has no value {unknown}"]
    return []


def condition_facts(condition) -> list:
    """Every fact a condition names, nested combinators included."""
    if not isinstance(condition, dict):
        return []
    if "not" in condition:
        return condition_facts(condition["not"])
    for key in ("all", "any"):
        if key in condition:
            return [fact for child in as_list(condition[key]) for fact in condition_facts(child)]
    return [condition["fact"]] if isinstance(condition.get("fact"), str) else []  # non-text: condition_problems


def conditions_use_known_facts(dataset) -> list[str]:
    facts = dataset["facts"]
    problems = []
    for where, fee in fees(dataset):
        if "when" in fee:
            problems += condition_problems(fee["when"], facts, where)
            # fee when = scenario facts only; amounts that depend on the applicant are reductions
            problems += [f"{where}: when uses applicant fact {fact!r} (model it as a reduction)"
                         for fact in condition_facts(fee["when"]) if str(fact).startswith("applicant.")]
    for where, fee in fees(dataset):
        gate = as_dict(fee.get("credit_eligibility"))
        if "eligibility" not in gate:
            continue
        problems += condition_problems(gate["eligibility"], facts, where)
        listed = [fact for fact in as_list(gate.get("facts_needed")) if isinstance(fact, str)]
        problems += [f"{where}: credit_eligibility facts_needed names unknown fact {fact!r}" for fact in listed if fact not in facts]
        problems += [f"{where}: credit_eligibility reads {fact!r} not in facts_needed"
                     for fact in sorted(set(condition_facts(gate["eligibility"]))) if fact not in listed]
    for where, reduction in reductions(dataset):
        problems += condition_problems(reduction.get("eligibility"), facts, where)
        problems += [f"{where}: facts_needed names unknown fact {fact!r}"
                     for fact in as_list(reduction.get("facts_needed")) if not isinstance(fact, str) or fact not in facts]
    problems += state_codes_known(dataset)
    problems += language_guard_problems(dataset)
    return problems


def condition_leaves(condition) -> list[dict]:
    """Every fact test (fact + operator) in a condition, nested combinators included."""
    if not isinstance(condition, dict):
        return []
    if "not" in condition:
        return condition_leaves(condition["not"])
    for key in ("all", "any"):
        if key in condition:
            return [leaf for child in as_list(condition[key]) for leaf in condition_leaves(child)]
    return [condition]


def language_guard_problems(dataset) -> list[str]:
    """A reduction whose eligibility starts with a top-level `language in` guard: the guard lists exactly the
    `language eq` values in the rest of the condition (the list lives twice; one copy must not drift)."""
    problems = []
    for where, reduction in reductions(dataset):
        parts = as_list(as_dict(reduction.get("eligibility")).get("all"))
        guards = [part for part in parts if isinstance(part, dict) and part.get("fact") == "language" and "in" in part]
        if not guards:
            continue
        guarded = {code for guard in guards for code in as_list(guard["in"])}
        rest = [part for part in parts if part not in guards]
        named = {leaf["eq"] for part in rest for leaf in condition_leaves(part) if leaf.get("fact") == "language" and "eq" in leaf}
        if named - guarded:
            problems.append(f"{where}: language guard lacks {sorted(named - guarded)}")
        if guarded - named:
            problems.append(f"{where}: language guard lists {sorted(guarded - named)} no condition reads")
    return problems


def state_codes_known(dataset) -> list[str]:
    """A fee `when` or reduction eligibility naming a European state (ep_states, ext_states) names an offices.json code
    of that kind: an obsolete or misspelt state (MD left the extension list) would keep a record nobody can choose."""
    kinds = {as_dict(office).get("code"): as_dict(office).get("kind") for office in as_list(dataset["offices"])}
    conditions = [(where, fee.get("when")) for where, fee in fees(dataset)]
    conditions += [(where, reduction.get("eligibility")) for where, reduction in reductions(dataset)]
    problems = []
    for where, condition in conditions:
        for leaf in condition_leaves(condition):
            fact = leaf.get("fact")
            kind = STATE_FACT_KINDS.get(fact) if isinstance(fact, str) else None  # non-text fact: condition_problems
            if kind is None:
                continue
            for operator in OPERATORS & leaf.keys():
                for value in (leaf[operator] if isinstance(leaf[operator], list) else [leaf[operator]]):
                    if not isinstance(value, str) or kinds.get(value) != kind:
                        problems.append(f"{where}: {fact} names {value!r}, not a {kind} in offices.json")
    return problems


def versions_ordered_and_non_overlapping(dataset) -> list[str]:
    """One timeline per currency: valid_to inclusive; only the last may be open-ended; gaps allowed."""
    problems = []
    for where, versions in versioned(dataset):
        versions = [as_dict(version) for version in versions]
        for index, version in enumerate(versions):
            if not is_date(version.get("valid_from")):
                problems.append(f"{where}: version {index} valid_from missing or not a date")
            elif "valid_to" in version and not (is_date(version["valid_to"]) and version["valid_to"] >= version["valid_from"]):
                problems.append(f"{where}: version {index} valid_to not a date on or after valid_from")
        for currency in sorted({str(version.get("currency")) for version in versions}):
            timeline = [(index, version) for index, version in enumerate(versions) if str(version.get("currency")) == currency]
            for (index, earlier), (later_index, later) in zip(timeline, timeline[1:]):
                if "valid_to" not in earlier:
                    problems.append(f"{where}: version {index} ({currency}) open-ended but not the last")
                elif str(later.get("valid_from")) <= str(earlier["valid_to"]):
                    problems.append(f"{where}: version {later_index} starts on or before version {index} ends ({currency})")
    return problems


def currency_is_iso4217(dataset) -> list[str]:
    codes = currency_codes(dataset)
    problems = []
    for where, versions in versioned(dataset):
        for index, version in enumerate(versions):
            currency = as_dict(version).get("currency")
            if currency not in codes:
                problems.append(f"{where}: version {index} currency {currency!r} not ISO 4217")
    for where, sources in source_lists(dataset):
        for index, source in enumerate(as_list(sources)):
            if "currency" in as_dict(source) and source["currency"] not in codes:
                problems.append(f"{where}: source {index} currency {source['currency']!r} not ISO 4217")
    for code, office_file in dataset["files"].items():
        for currency in as_dict(as_dict(office_file).get("rounding")):
            if currency not in codes:
                problems.append(f"{code}/rounding: {currency!r} not ISO 4217")
    for code, examples in dataset["examples"].items():
        for example in as_list(examples):
            for line in as_list(as_dict(as_dict(example).get("expected")).get("lines")):
                if as_dict(line).get("currency") not in codes:
                    problems.append(f"examples/{code}/{as_dict(example).get('id')}: currency {as_dict(line).get('currency')!r} not ISO 4217")
    return problems


def reductions_reference_existing_fees(dataset) -> list[str]:
    """applies_to names fees of the same file; amount_versions match a fee version's currency in the same period."""
    problems = []
    for code, office_file in dataset["files"].items():
        fees_by_id = {as_dict(fee).get("id"): as_dict(fee) for fee in as_list(as_dict(office_file).get("fees"))}
        for reduction in as_list(as_dict(office_file).get("reductions")):
            reduction = as_dict(reduction)
            where = f"{code}/{reduction.get('id')}"
            applies_to = reduction.get("applies_to")
            if not isinstance(applies_to, list) or not applies_to:
                problems.append(f"{where}: applies_to empty")
                continue
            problems += [f"{where}: applies to unknown fee {fee_id!r}" for fee_id in applies_to if fee_id not in fees_by_id]
            # one reduced amount replaces one fee's amount: on two fees it would fit at most one of them
            if "amount_versions" in reduction and len(applies_to) != 1:
                problems.append(f"{where}: amount_versions reduction applies to {len(applies_to)} fees (one only)")
            for index, reduced in enumerate(map(as_dict, as_list(reduction.get("amount_versions")))):
                currency = reduced.get("currency")
                for fee_id in [fee_id for fee_id in applies_to if fee_id in fees_by_id]:
                    same_currency = [as_dict(v) for v in as_list(fees_by_id[fee_id].get("versions"))
                                     if as_dict(v).get("currency") == currency]
                    if not any(overlaps(version, reduced) for version in same_currency):
                        problems.append(f"{where}: amount version {index} in {currency}, but fee {fee_id} has no {currency} version in that period")
                        continue
                    # inside one fee version: a reduced amount running past a fee change would apply against the
                    # new fee (lowering it silently when the new fee is higher)
                    (reduced_from, reduced_to) = period(reduced)
                    if not any(period(version)[0] <= reduced_from and reduced_to <= period(version)[1]
                               for version in same_currency):
                        problems.append(f"{where}: amount version {index} ({currency}) is not inside one version of fee "
                                        f"{fee_id}: split it at the fee's version boundaries")
        # quantity fee: engine applies amount-type reductions per unit first, then pct/payable_fraction on the line
        # total; order must say the same so a quantity of 1 (data order) and more agree
        for fee_id, fee in fees_by_id.items():
            if "quantity" not in fee:
                continue
            applying = [as_dict(r) for r in as_list(as_dict(office_file).get("reductions"))
                        if fee_id in as_list(as_dict(r).get("applies_to"))]
            amount_type = [r for r in applying if "amount_versions" in r and is_number(r.get("order"))]
            for reduction in applying:
                if "amount_versions" in reduction or not is_number(reduction.get("order")):
                    continue
                for before in amount_type:
                    if reduction["order"] <= before["order"]:
                        problems.append(f"{code}/{reduction.get('id')}: order {reduction['order']} not above amount-type "
                                        f"reduction {before.get('id')} (order {before['order']}) on quantity fee {fee_id}")
    return problems


def held_records_have_reason(dataset) -> list[str]:
    return [f"{where}: held without a reason" for where, fee in fees(dataset)
            if "held" in fee and not is_text(as_dict(fee["held"]).get("reason"))]


def source_amount_mismatch_requires_held(dataset) -> list[str]:
    """Per version: source amounts naming it (valid_from; omitted = the only version) in its currency (omitted = same)
    must equal each other and the version amount, else the record is held. Other-currency sources are not compared.
    A source amount naming no version fails."""
    problems = []
    for where, fee in fees(dataset):
        versions = [as_dict(version) for version in as_list(fee.get("versions"))]
        stating = [source for source in map(as_dict, as_list(fee.get("sources"))) if "amount" in source]
        starts = [version.get("valid_from") for version in versions]
        for source in stating:
            # unmatched amount = compared with nothing: fails even when held
            named = source.get("valid_from", starts[0] if len(starts) == 1 else None)
            if named not in starts:
                problems.append(f"{where}: source {source.get('part')!r} amount matches no version "
                                "(several versions need valid_from equal to one of them)")
        if "held" in fee:
            continue
        for version in versions:
            amounts = {version.get("amount")} | {
                source["amount"] for source in stating
                if source.get("valid_from", version.get("valid_from") if len(versions) == 1 else None) == version.get("valid_from")
                and source.get("currency", version.get("currency")) == version.get("currency")
            }
            if len(amounts) > 1:
                problems.append(f"{where}: amounts differ for version {version.get('valid_from')} {version.get('currency')}: "
                                f"{sorted(amounts, key=str)}; record not held")
    return problems


def rounding_defined_for_every_currency_used(dataset) -> list[str]:
    problems = []
    for where, rule in rounding_rules(dataset):
        if not (is_number(rule.get("step")) and rule["step"] > 0) or rule.get("mode") not in ROUNDING_MODES:
            problems.append(f"{where}: needs step > 0 and mode in {sorted(ROUNDING_MODES)}")
    for where, versions in versioned(dataset):
        rounding = as_dict(as_dict(dataset["files"][where.split("/")[0]]).get("rounding"))
        for currency in sorted({as_dict(version).get("currency") for version in versions} - rounding.keys(), key=str):
            problems.append(f"{where}: currency {currency!r} has no rounding rule in its file")
    return problems


def examples_exist_for_every_approved_office(dataset) -> list[str]:
    return [f"offices/{office.get('code')}: approved but data/examples/{office.get('code')}.json missing or empty"
            for office in map(as_dict, as_list(dataset["offices"]))
            if as_dict(office.get("gate")).get("approved_on") and not as_list(dataset["examples"].get(office.get("code")))]


def codes_in_role(dataset, role: str) -> set:
    """Codes that name an office in `role` within a competence list: <CODE> of <ROLE>-<CODE>, or an office's own code when it has that role (IB)."""
    codes = set()
    for office in as_list(dataset["offices"]):
        code, roles = str(as_dict(office).get("code")), as_list(as_dict(office).get("roles"))
        if code.startswith(f"{role}-"):
            codes.add(code[len(role) + 1:])
        elif role in roles:
            codes.add(code)
    return codes


def office_competence_valid(dataset) -> list[str]:
    """competence: only on ISA/IPEA/SISA entries; keys ro (isa, isa_excluded optional); lists non-empty; codes known."""
    problems = []
    known = {"ro": (codes_in_role(dataset, "RO"), "receiving Office"),
             "isa": (codes_in_role(dataset, "ISA"), "searching Authority"),
             "isa_excluded": (codes_in_role(dataset, "ISA"), "searching Authority")}
    for index, office in enumerate(as_list(dataset["offices"])):
        office = as_dict(office)
        if "competence" not in office:
            continue
        where = f"offices/{office.get('code', index)}/competence"
        if not COMPETENCE_ROLES & set(as_list(office.get("roles"))):
            problems.append(f"{where}: competence only on ISA, IPEA and SISA entries")
        competence = office["competence"]
        problems += keys_problems(where, competence, COMPETENCE_KEYS, COMPETENCE_OPTIONAL)
        if "sources" in as_dict(competence) and not as_list(competence["sources"]):
            problems.append(f"{where}: sources must be a non-empty list")
        for key, (codes, what) in known.items():
            if key not in as_dict(competence):
                continue
            values = competence[key]
            if not (isinstance(values, list) and values and all(is_text(value) for value in values)):
                problems.append(f"{where}: {key} must be a non-empty list of codes")
                continue
            problems += [f"{where}: {key} names unknown {what} {value!r}" for value in values if value not in codes]
        if "isa_by_ro" in as_dict(competence):
            by_ro, offices_served = as_dict(competence["isa_by_ro"]), as_list(competence.get("ro"))
            if not by_ro:
                problems.append(f"{where}: isa_by_ro must be a non-empty object")
            for ro, values in by_ro.items():
                if ro not in offices_served:
                    problems.append(f"{where}: isa_by_ro names {ro!r}, not in ro")
                unknown = [value for value in as_list(values) if value not in known["isa"][0]]
                if not isinstance(values, list) or unknown:
                    problems.append(f"{where}: isa_by_ro {ro}: a list of searching Authorities, unknown {unknown}")
    return problems


def keys_problems(where: str, record, required: set, optional: set = frozenset()) -> list[str]:
    if not isinstance(record, dict):
        return [f"{where}: not an object"]
    problems = [f"{where}: missing {key}" for key in sorted(required - record.keys())]
    return problems + [f"{where}: unknown key {key}" for key in sorted(record.keys() - required - optional)]


def due_problems(where: str, due) -> list[str]:
    due = as_dict(due)
    if "renewal_year" in due:
        problems = keys_problems(f"{where}/due", due, {"renewal_year", "base", "catch_up"}, {"day"})
        if not is_number(due.get("renewal_year")) or due.get("catch_up") not in CATCH_UP:
            problems.append(f"{where}/due: renewal_year a number, catch_up in {sorted(CATCH_UP)}")
        elif not is_whole(due["renewal_year"], 1):
            problems.append(f"{where}/due: renewal_year must be a whole number, 1 or more")
    else:
        problems = keys_problems(f"{where}/due", due, {"base", "months"}, {"day"})
        if not is_number(due.get("months")):
            problems.append(f"{where}/due: months not a number")
        elif not is_whole(due["months"]):  # the calendar truncates a fraction silently
            problems.append(f"{where}/due: months must be a whole number, 0 or more")
    if due.get("base") not in BASES:
        problems.append(f"{where}/due: base {due.get('base')!r} not in {sorted(BASES)}")
    if "day" in due and due["day"] not in DUE_DAYS:
        problems.append(f"{where}/due: day {due['day']!r} not in {sorted(DUE_DAYS)}")
    return problems


def fee_problems(where: str, fee: dict) -> list[str]:
    problems = keys_problems(where, fee, FEE_REQUIRED, FEE_OPTIONAL)
    if fee.get("stage") not in STAGES:
        problems.append(f"{where}: stage {fee.get('stage')!r} not in {sorted(STAGES)}")
    problems += due_problems(where, fee.get("due"))
    if "quantity" in fee:
        quantity = as_dict(fee["quantity"])
        problems += keys_problems(f"{where}/quantity", quantity, {"measure", "over"}, {"upto", "block", "whole_blocks"})
        measure = quantity.get("measure")
        measures = measure if isinstance(measure, list) else [measure]  # a list: counts summed
        if isinstance(measure, list) and not measure:
            problems.append(f"{where}/quantity: measure list empty")
        problems += [f"{where}/quantity: measure {name!r} not in {sorted(MEASURES)}"
                     for name in measures if not isinstance(name, str) or name not in MEASURES]
        names_valid = all(isinstance(name, str) and name in MEASURES for name in measures)
        if names_valid and len(set(measures)) != len(measures):  # invalid names reported above, not as repeats
            problems.append(f"{where}/quantity: measure list repeats a count")
        problems += [f"{where}/quantity: {key} not a number"
                     for key in ("over", "upto", "block") if key in quantity and not is_number(quantity[key])]
        problems += [f"{where}/quantity: {key} must be 0 or more"
                     for key in ("over", "upto") if is_number(quantity.get(key)) and quantity[key] < 0]
        if "whole_blocks" in quantity and not (quantity["whole_blocks"] is True and "block" in quantity):
            problems.append(f"{where}/quantity: whole_blocks only true, with block")
        if is_number(quantity.get("block")) and quantity["block"] <= 0:  # 0 -> infinite quantity
            problems.append(f"{where}/quantity: block must be above 0")
    if "payable" in fee and fee["payable"] not in PAYABLE:
        problems.append(f"{where}: payable {fee['payable']!r} not in {sorted(PAYABLE)}")
    if fee.get("payable") in ("grant_year_and_after", "grant_calendar_year_and_after") and "renewal_year" not in as_dict(fee.get("due")):
        problems.append(f"{where}: payable {fee['payable']} only on renewal_year dues")
    if "credit" in fee and not isinstance(fee["credit"], bool):
        problems.append(f"{where}: credit not true/false")
    if "credit_eligibility" in fee:
        problems += credit_eligibility_problems(where, fee)
    if "priced_on" in fee and fee["priced_on"] not in PRICED_ON:
        problems.append(f"{where}: priced_on {fee['priced_on']!r} not in {sorted(PRICED_ON)}")
    if "held" in fee:
        problems += keys_problems(f"{where}/held", fee["held"], {"reason"})
    for index, version in enumerate(as_list(fee.get("versions"))):
        problems += keys_problems(f"{where}/versions[{index}]", version, VERSION_REQUIRED, VERSION_OPTIONAL)
    return problems


def credit_eligibility_problems(where: str, fee: dict) -> list[str]:
    """credit_eligibility: a credit gated on applicant facts; shaped like a reduction's eligibility, join, facts_needed, explain."""
    problems = []
    if fee.get("credit") is not True:
        problems.append(f"{where}: credit_eligibility only with credit true")
    if "credit_if" in fee or "credit_unless" in fee:
        problems.append(f"{where}: credit_eligibility not with credit_if or credit_unless")
    gate = fee["credit_eligibility"]
    problems += keys_problems(f"{where}/credit_eligibility", gate, CREDIT_ELIGIBILITY_KEYS)
    gate = as_dict(gate)
    if "join" in gate and gate["join"] not in JOINS:
        problems.append(f"{where}/credit_eligibility: join {gate['join']!r} not in {sorted(JOINS)}")
    needed = gate.get("facts_needed")
    if "facts_needed" in gate and not (isinstance(needed, list) and needed and all(is_text(fact) for fact in needed)):
        problems.append(f"{where}/credit_eligibility: facts_needed not a non-empty list of fact names")
    if "explain" in gate and not is_text(gate["explain"]):
        problems.append(f"{where}/credit_eligibility: explain empty")
    return problems


def reduction_problems(where: str, reduction: dict) -> list[str]:
    problems = keys_problems(where, reduction, REDUCTION_REQUIRED, REDUCTION_AMOUNT_KEYS | REDUCTION_OPTIONAL)
    if "name" in reduction and not is_text(reduction["name"]):
        problems.append(f"{where}: name not a non-empty text")
    if len(REDUCTION_AMOUNT_KEYS & reduction.keys()) != 1:
        problems.append(f"{where}: needs exactly one of {sorted(REDUCTION_AMOUNT_KEYS)}")
    if "pct" in reduction and not is_number(reduction["pct"]):
        problems.append(f"{where}: pct not a number")
    elif "pct" in reduction and not PERCENT_RANGE[0] <= reduction["pct"] <= PERCENT_RANGE[-1]:
        problems.append(f"{where}: pct must be from 0 to 100 (above raises a negative fee, below raises the fee)")
    if "payable_fraction" in reduction:
        fraction = reduction["payable_fraction"]
        if not (isinstance(fraction, list) and len(fraction) == len(("numerator", "denominator"))
                and all(isinstance(part, int) and not isinstance(part, bool) for part in fraction)
                and 0 <= fraction[0] <= fraction[-1] and fraction[-1] > 0):
            problems.append(f"{where}: payable_fraction must be [numerator, denominator], integers, 0 <= num <= den, den > 0")
    for index, version in enumerate(as_list(reduction.get("amount_versions"))):
        problems += keys_problems(f"{where}/amount_versions[{index}]", version, VERSION_REQUIRED, VERSION_OPTIONAL)
    if reduction.get("join") not in JOINS:
        problems.append(f"{where}: join {reduction.get('join')!r} not in {sorted(JOINS)}")
    if not is_number(reduction.get("order")) or not isinstance(reduction.get("stacks"), bool):
        problems.append(f"{where}: order a number, stacks true/false")
    if not is_text(reduction.get("explain")):
        problems.append(f"{where}: explain empty")
    return problems


def office_file_problems(code: str, office_file, office_codes: set) -> list[str]:
    if not isinstance(office_file, dict):
        return [f"{code}: not an object"]
    problems = keys_problems(code, office_file, FILE_REQUIRED, {"timing"})
    if code not in office_codes or office_file.get("office") != code:
        problems.append(f"{code}: file name, 'office' and an offices.json code must match")
    if "timing" in office_file:
        timing = as_dict(office_file["timing"])
        problems += keys_problems(f"{code}/timing", timing, TIMING_REQUIRED, TIMING_OPTIONAL)
        month_keys = sorted((TIMING_REQUIRED | TIMING_OPTIONAL) - TIMING_TEXT_KEYS)
        problems += [f"{code}/timing: {key} not a number" for key in month_keys if key in timing and not is_number(timing[key])]
        problems += [f"{code}/timing: {key} must be a whole number, 0 or more (the calendar truncates a fraction)"
                     for key in month_keys if is_number(timing.get(key)) and not is_whole(timing[key])]
        if "examination_request_base" in timing and "examination_request_months" not in timing:
            problems.append(f"{code}/timing: examination_request_base without examination_request_months")
        if "examination_request_base" in timing and timing["examination_request_base"] not in EXAMINATION_REQUEST_BASES:
            problems.append(f"{code}/timing: examination_request_base {timing['examination_request_base']!r} "
                            f"not in {sorted(EXAMINATION_REQUEST_BASES)}")
        if "grant_base" in timing and timing["grant_base"] not in GRANT_BASES:
            problems.append(f"{code}/timing: grant_base {timing['grant_base']!r} not in {sorted(GRANT_BASES)}")
    fee_ids = [as_dict(fee).get("id") for fee in as_list(office_file.get("fees"))]
    reduction_ids = {as_dict(reduction).get("id") for reduction in as_list(office_file.get("reductions"))}
    for fee in map(as_dict, as_list(office_file.get("fees"))):
        if "credit_if" not in fee:
            continue
        if fee.get("credit") is not True:
            problems.append(f"{code}/{fee.get('id')}: credit_if only with credit true")
        if fee["credit_if"] not in reduction_ids:
            problems.append(f"{code}/{fee.get('id')}: credit_if {fee['credit_if']!r} not a reduction id of this file")
    for fee in map(as_dict, as_list(office_file.get("fees"))):
        if "credit_cap" not in fee:
            continue
        where = f"{code}/{fee.get('id')}"
        if fee.get("credit") is not True:
            problems.append(f"{where}: credit_cap only with credit true")
        cap = fee["credit_cap"]
        if not isinstance(cap, list) or not cap or not all(isinstance(fee_id, str) for fee_id in cap):
            problems.append(f"{where}: credit_cap not a non-empty list of fee ids")
            continue
        problems += [f"{where}: credit_cap {fee_id!r} not a fee id of this file"
                     for fee_id in cap if fee_id not in fee_ids or fee_id == fee.get("id")]
        credits = {as_dict(other).get("id") for other in as_list(office_file.get("fees")) if as_dict(other).get("credit") is True}
        problems += [f"{where}: credit_cap {fee_id!r} is itself a credit (a cap sums fees paid)"
                     for fee_id in cap if fee_id in credits and fee_id != fee.get("id")]
    problems += [f"{code}: fee id {fee_id!r} repeated" for fee_id in sorted({i for i in fee_ids if fee_ids.count(i) > 1}, key=str)]
    reduction_id_list = [as_dict(reduction).get("id") for reduction in as_list(office_file.get("reductions"))]
    problems += [f"{code}: reduction id {reduction_id!r} repeated (the engine finds reductions by id)"
                 for reduction_id in sorted({i for i in reduction_id_list if reduction_id_list.count(i) > 1}, key=str)]
    if not all(is_text(item) for item in as_list(office_file.get("assumptions"))):
        problems.append(f"{code}: assumptions must be non-empty strings")
    return problems


def credit_unless_problems(files: dict) -> list[str]:
    """credit_unless: on a credit only; {office, reduction} names a reduction of a loaded file."""
    problems = []
    for code, office_file in files.items():
        for fee in map(as_dict, as_list(as_dict(office_file).get("fees"))):
            if "credit_unless" not in fee:
                continue
            where = f"{code}/{fee.get('id')}"
            if fee.get("credit") is not True:
                problems.append(f"{where}: credit_unless only with credit true")
            ref = as_dict(fee["credit_unless"])
            problems += keys_problems(f"{where}/credit_unless", fee["credit_unless"], {"office", "reduction"})
            target = as_dict(files.get(ref.get("office")))
            if ref.get("reduction") not in {as_dict(r).get("id") for r in as_list(target.get("reductions"))}:
                problems.append(f"{where}: credit_unless '{ref.get('office')}/{ref.get('reduction')}' not a reduction of a file")
    return problems


def translation_problems(where: str, office: dict) -> list[str]:
    """translation: required on validation_state entries, absent elsewhere; requirement in vocabulary; text non-empty."""
    if office.get("kind") != "validation_state":
        return [f"{where}: translation only on validation_state entries"] if "translation" in office else []
    if "translation" not in office:
        return [f"{where}: validation_state needs translation (requirement, text, sources)"]
    translation = office["translation"]
    problems = keys_problems(f"{where}/translation", translation, TRANSLATION_KEYS)
    translation = as_dict(translation)
    if translation.get("requirement") not in TRANSLATION_REQUIREMENTS:
        problems.append(f"{where}/translation: translation requirement {translation.get('requirement')!r} "
                        f"not in {sorted(TRANSLATION_REQUIREMENTS)}")
    if not is_text(translation.get("text")):
        problems.append(f"{where}/translation: translation text empty (visitors see it)")
    return problems


def up_participant_problems(where: str, office: dict) -> list[str]:
    """up_participant: optional boolean, validation_state entries only (state taking part in the Unitary Patent)."""
    if "up_participant" not in office:
        return []
    if office.get("kind") != "validation_state":
        return [f"{where}: up_participant only on validation_state entries"]
    if not isinstance(office["up_participant"], bool):
        return [f"{where}: up_participant must be true or false"]
    return []


def direct_only_problems(where: str, office: dict, office_file: dict) -> list[str]:
    """direct_only: true on a national or regional office outside the PCT; exactly its file has no entry_months."""
    problems = []
    direct_only = office.get("direct_only")
    if "direct_only" in office and (direct_only is not True or office.get("kind") not in {"national", "regional"}):
        problems.append(f"{where}: direct_only only true, on national or regional entries")
    note = office.get("pct_note")
    if "pct_note" in office and (direct_only is not True or not isinstance(note, str) or not note.strip()):
        problems.append(f"{where}: pct_note only as text, on a direct_only entry")
    timing = office_file.get("timing")
    if isinstance(timing, dict) and ("entry_months" in timing) == (direct_only is True):
        problems.append(f"{where}: timing needs entry_months, except on a direct_only office, which has none")
    return problems


def records_match_schema(dataset) -> list[str]:
    """Shape and vocabulary of every file (data/schema.md)."""
    problems = keys_problems("settings", dataset["settings"], SETTINGS_KEYS, SETTINGS_OPTIONAL)
    if not isinstance(as_dict(dataset["settings"]).get("applicant_discounts", False), bool):
        problems.append("settings/applicant_discounts: not true or false")
    settings_sources = as_dict(as_dict(dataset["settings"]).get("settings_sources"))
    problems += [f"settings_sources: {key} not a setting" for key in sorted(settings_sources.keys() - SETTINGS_KEYS)]
    problems += [f"settings/{key}: no source" for key in sorted(SOURCED_SETTINGS) if not as_list(settings_sources.get(key))]
    settings = as_dict(dataset["settings"])
    for key, least in WHOLE_SETTINGS.items():
        if key in settings and not is_whole(settings[key], least):
            problems.append(f"settings/{key}: must be a whole number, {least} or more")
    if is_whole(settings.get("default_years"), 1) and is_whole(settings.get("patent_term_years"), 1) \
            and settings["default_years"] > settings["patent_term_years"]:
        problems.append("settings/default_years: above patent_term_years (no fee falls due after the term)")
    compare_max = as_dict(dataset["settings"]).get("compare_max")  # product rule, no legal source
    if compare_max is not None and not (is_number(compare_max) and compare_max == int(compare_max) and compare_max >= 1):
        problems.append("settings/compare_max: must be a positive whole number")
    for where, index, source in setting_sources(dataset):
        problems += keys_problems(f"{where}[{index}]", source, SETTING_SOURCE_KEYS)
        problems += [f"{where}[{index}]: {key} empty" for key in sorted(SETTING_SOURCE_KEYS) if not is_text(source.get(key))]
    problems += keys_problems("currencies", dataset["currencies"], CURRENCIES_REQUIRED, CURRENCIES_OPTIONAL)
    for name, fact in as_dict(dataset["facts"]).items():
        problems += keys_problems(f"facts/{name}", fact, FACT_KEYS, {"values", "hint"})
        fact = as_dict(fact)
        if "hint" in fact and not is_text(fact.get("hint")):
            problems.append(f"facts/{name}: hint empty")
        if not is_text(fact.get("label")):
            problems.append(f"facts/{name}: label empty (gate sheets print it)")
        if fact.get("scope") not in FACT_SCOPES or fact.get("type") not in FACT_TYPES:
            problems.append(f"facts/{name}: scope in {sorted(FACT_SCOPES)}, type in {sorted(FACT_TYPES)}")
        if (fact.get("type") == "enum") != bool(as_list(fact.get("values"))):
            problems.append(f"facts/{name}: values list exactly when type is enum")
    problems += [f"currencies: {code!r} not three capital letters"
                 for code in sorted(currency_codes(dataset), key=str) if not re.fullmatch(r"[A-Z]{3}", str(code))]
    office_codes = set()
    for index, office in enumerate(as_list(dataset["offices"])):
        where = f"offices/{as_dict(office).get('code', index)}"
        problems += keys_problems(where, office, OFFICE_KEYS, {"competence", "translation", "up_participant", "direct_only", "pct_note", "member_states", "fee_note"})
        office = as_dict(office)
        problems += translation_problems(where, office)
        problems += up_participant_problems(where, office)
        if "fee_note" in office and (office.get("kind") != "regional" or not is_text(office["fee_note"])):
            problems.append(f"{where}: fee_note only as text, on regional entries")
        if "member_states" in office:
            members = as_list(office["member_states"])
            if office.get("kind") != "regional" or not members or not all(re.fullmatch(r"[A-Z]{2}", str(code)) for code in members):
                problems.append(f"{where}: member_states only on regional entries, a non-empty list of country codes")
        problems += direct_only_problems(where, office, as_dict(dataset["files"].get(office.get("code"))))
        if office.get("code") in office_codes:
            problems.append(f"{where}: code repeated")
        office_codes.add(office.get("code"))
        if office.get("kind") not in OFFICE_KINDS:
            problems.append(f"{where}: kind {office.get('kind')!r} not in {sorted(OFFICE_KINDS)}")
        if not as_list(office.get("roles")) or not set(as_list(office.get("roles"))) <= ROLES:
            problems.append(f"{where}: roles must be a non-empty subset of {sorted(ROLES)}")
        problems += keys_problems(f"{where}/gate", office.get("gate"), GATE_KEYS)
        gate = as_dict(office.get("gate"))
        if office.get("kind") == "extension_state" and any(value is not None for value in gate.values()):
            problems.append(f"{where}/gate: extension_state gate must stay null (covered when EP is approved)")
        if gate.get("approved_on") is not None and not is_date(gate.get("approved_on")):
            problems.append(f"{where}/gate: approved_on must be null or a date")
        if gate.get("approved_on") is not None and gate.get("approved_by") != APPROVER:
            problems.append(f"{where}/gate: approved_by must be {APPROVER!r} when approved_on is set")
        if gate.get("approved_on") is not None and not is_text(gate.get("sheet")):  # audit trail
            problems.append(f"{where}/gate: sheet required when approved_on is set (the gate sheet approved)")
    european_dates = {as_dict(office).get("code"): as_dict(office).get("kind") for office in as_list(dataset["offices"])
                      if as_dict(office).get("kind") in EUROPEAN_DATES_KINDS}
    for code, office_file in dataset["files"].items():
        problems += office_file_problems(code, office_file, office_codes)
        if code in european_dates and "timing" in as_dict(office_file):
            problems.append(f"{code}: {european_dates[code]} file sets its own timing (its dates come from the European patent, EP)")
    ep_file = dataset["files"].get(EUROPEAN_PATENT_OFFICE)
    if european_dates and ep_file is not None and "timing" not in as_dict(ep_file):
        problems.append(f"{EUROPEAN_PATENT_OFFICE}: no timing, but validation states and the Unitary Patent take their dates "
                        "from EP: without a grant date every one of their lines would be dropped")
    problems += credit_unless_problems(dataset["files"])
    for where, fee in fees(dataset):
        problems += fee_problems(where, fee)
        if "payer_office" in fee and fee["payer_office"] not in office_codes | {CHOSEN_RO}:
            problems.append(f"{where}: payer_office {fee['payer_office']!r} not an offices.json code")
    for where, sources in source_lists(dataset):
        for index, source in enumerate(as_list(sources)):
            problems += keys_problems(f"{where}/sources[{index}]", source, SOURCE_REQUIRED, SOURCE_OPTIONAL)
    for where, rule in rounding_rules(dataset):
        problems += keys_problems(where, rule, ROUNDING_KEYS)
    for where, reduction in reductions(dataset):
        problems += reduction_problems(where, reduction)
    for code, examples in dataset["examples"].items():
        if code not in office_codes:
            problems.append(f"examples/{code}: no such office")
        for index, example in enumerate(as_list(examples)):
            where = f"examples/{code}/{as_dict(example).get('id', index)}"
            problems += keys_problems(where, example, EXAMPLE_KEYS)
            if as_dict(example).get("author") != "independent":
                problems.append(f"{where}: author must be 'independent'")
            expected = as_dict(example).get("expected")
            problems += keys_problems(f"{where}/expected", expected, {"lines", "total_by_currency"})
            for line_index, line in enumerate(as_list(as_dict(expected).get("lines"))):
                problems += keys_problems(f"{where}/lines[{line_index}]", line, {"fee_id", "amount", "currency"})
            scenario = as_dict(example).get("scenario")
            problems += keys_problems(f"{where}/scenario", scenario, SCENARIO_REQUIRED, SCENARIO_OPTIONAL)
            scenario = as_dict(scenario)
            if "intl_filing_date" in scenario and scenario.get("route") != "pct":
                problems.append(f"{where}/scenario: intl_filing_date only on the pct route")
            elif "intl_filing_date" in scenario and not (
                is_date(scenario["intl_filing_date"]) and is_date(scenario.get("priority_date"))
                and scenario["intl_filing_date"] >= scenario["priority_date"]
            ):
                problems.append(f"{where}/scenario: intl_filing_date {scenario['intl_filing_date']!r} "
                                "not a date on or after priority_date")
            if "include_renewals" in scenario and not isinstance(scenario["include_renewals"], bool):
                problems.append(f"{where}/scenario: include_renewals true or false")
            if "iper_favourable" in scenario and not (isinstance(scenario["iper_favourable"], bool) and scenario.get("chapter2") is True):
                problems.append(f"{where}/scenario: iper_favourable only with chapter2, true or false")
            problems += keys_problems(f"{where}/scenario/counts", scenario.get("counts"), COUNTS_KEYS, COUNTS_OPTIONAL)
            for applicant_index, applicant in enumerate(as_list(scenario.get("applicants"))):
                problems += keys_problems(f"{where}/applicants[{applicant_index}]", applicant, APPLICANT_REQUIRED, APPLICANT_OPTIONAL)
            for office_code, override in as_dict(scenario.get("overrides")).items():
                problems += keys_problems(f"{where}/overrides/{office_code}", override, set(), OVERRIDE_KEYS)
    return problems


def recheck_file_valid(dataset) -> list[str]:
    """recheck.json: reminders [{month?: 1-12, text}], watch [{url on an allowed host, why}] (data/schema.md)."""
    recheck = dataset.get("recheck")
    if recheck is None:
        return ["recheck.json: missing"]
    problems = keys_problems("recheck", recheck, RECHECK_KEYS)
    recheck = as_dict(recheck)
    for key in sorted(RECHECK_KEYS):
        if key in recheck and not isinstance(recheck[key], list):
            problems.append(f"recheck/{key}: not a list")
    for index, reminder in enumerate(as_list(recheck.get("reminders"))):
        where = f"recheck/reminders[{index}]"
        problems += keys_problems(where, reminder, REMINDER_KEYS, REMINDER_OPTIONAL)
        reminder = as_dict(reminder)
        if "text" in reminder and not is_text(reminder["text"]):
            problems.append(f"{where}: text empty")
        month = reminder.get("month")
        if "month" in reminder and not (isinstance(month, int) and not isinstance(month, bool)
                                        and MONTHS_IN_YEAR[0] <= month <= MONTHS_IN_YEAR[-1]):
            problems.append(f"{where}: month must be a whole number 1-12 (absent = every month)")
    seen = set()
    for index, watch in enumerate(as_list(recheck.get("watch"))):
        where = f"recheck/watch[{index}]"
        problems += keys_problems(where, watch, WATCH_KEYS)
        watch = as_dict(watch)
        if "url" in watch and not host_allowed(watch["url"], dataset["hosts"]):
            problems.append(f"{where}: url {watch['url']!r} not https on an allowed host")
        if "why" in watch and not is_text(watch["why"]):
            problems.append(f"{where}: why empty")
        if watch.get("url") in seen:
            problems.append(f"{where}: url listed twice")
        seen.add(watch.get("url"))
    return problems


ATTORNEY_FIGURE_REQUIRED = {"service", "unit", "low", "high", "currency", "excludes_official_fees", "basis", "source"}
ATTORNEY_FIGURE_OPTIONAL = {"country_of_firm"}
ATTORNEY_SERVICES = {"drafting", "entry", "prosecution", "grant", "renewal"}
ATTORNEY_UNITS = {"case", "office_action", "annuity", "hour", "claim"}
ATTORNEY_SOURCE_KEYS = {"publisher", "kind", "url", "published", "checked_on", "quote"}
ATTORNEY_SOURCE_KINDS = {"office", "university", "law_firm"}
ATTORNEY_OLDEST_YEAR = 2018  # an older published price is not used


def is_price(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0


def attorney_prices_valid(dataset) -> list[str]:
    """data/attorney: estimates, so outside hosts.json; each price quoted from its page, official fees excluded."""
    problems = []
    offices = {office["code"] for office in dataset["offices"] if office.get("kind") in ("national", "regional")}
    codes = currency_codes(dataset)
    for code, record in dataset["attorney"].items():
        problems += keys_problems(f"attorney/{code}", record, {"office", "figures"})
        if as_dict(record).get("office") != code or code not in offices:
            problems.append(f"attorney/{code}: office not a national or regional office named like the file")
        for index, figure in enumerate(as_list(as_dict(record).get("figures"))):
            where = f"attorney/{code}/{index}"
            found = keys_problems(where, figure, ATTORNEY_FIGURE_REQUIRED, ATTORNEY_FIGURE_OPTIONAL)
            found += keys_problems(f"{where}/source", as_dict(figure).get("source"), ATTORNEY_SOURCE_KEYS)
            if found:
                problems += found
                continue
            source, low, high = figure["source"], figure["low"], figure["high"]
            if figure["service"] not in ATTORNEY_SERVICES or figure["unit"] not in ATTORNEY_UNITS:
                problems.append(f"{where}: unknown service or unit")
            if not is_price(low) or not (high is None or (is_price(high) and high >= low)):
                problems.append(f"{where}: low and high not a price range")
                continue
            if figure["currency"] not in codes:
                problems.append(f"{where}: currency {figure['currency']!r} unknown")
            if figure["excludes_official_fees"] is not True:
                problems.append(f"{where}: price not free of official fees")
            if source["kind"] not in ATTORNEY_SOURCE_KINDS or not str(source["url"]).startswith("https://"):
                problems.append(f"{where}: source kind unknown or url not https")
            if source["published"] is not None and int(str(source["published"])[:4]) < ATTORNEY_OLDEST_YEAR:
                problems.append(f"{where}: source older than {ATTORNEY_OLDEST_YEAR}")
            text = re.sub(r"(?<=\d)[,.' \u00a0\u202f](?=\d{3}(?!\d))", "", f"{source['quote']} {figure['basis']}")
            for price in {low, high} - {None, 0}:  # 0: the page says it in words
                if not re.search(rf"(?<![\d.]){re.escape(f'{price:g}' if price < 1e5 else str(int(price)))}(?:\.0+)?(?!\d)", text):
                    problems.append(f"{where}: price {price} not in the quote or basis")
    return problems


def fee_currencies_have_a_rate(dataset) -> list[str]:
    """rates.json present -> every fee currency converts (first source or `other`): else a total shows as partial."""
    rates = dataset.get("rates")
    if rates is None:
        return []
    known = {"EUR", *as_dict(rates.get("per_eur")), *as_dict(as_dict(rates.get("other")).get("per_eur"))}
    return [
        f"{code}: no exchange rate for {currency}"
        for code, office_file in dataset["files"].items()
        for currency in sorted({
            str(as_dict(version).get("currency"))
            for fee in map(as_dict, as_list(as_dict(office_file).get("fees"))) for version in as_list(fee.get("versions"))
        } - known)
    ]


def entry_fees_name_their_route(dataset) -> list[str]:
    """A fee due from national-phase entry says when it applies by route: without that, a direct filing (which has no
    entry date) would lose it silently. Renewal years may catch up at entry."""
    return [
        f"{code}/{fee.get('id')}: due from entry but no route in when: split it into a pct and a direct fee"
        for code, office_file in dataset["files"].items()
        for fee in map(as_dict, as_list(as_dict(office_file).get("fees")))
        if as_dict(fee.get("due")).get("base") == "entry" and '"route"' not in json.dumps(fee.get("when"))
    ]


def reduction_guide_matches_fees(dataset) -> list[str]:
    """reduction-guide.json: one list per approved national or regional office; a counted rule names reductions of the
    fee file and quotes their percentage and limits, and together they cover every applicant reduction there."""
    guide = dataset.get("reduction_guide")
    if guide is None:
        return []
    problems = []
    approved = {
        office["code"] for office in dataset["offices"]
        if office.get("kind") in ("national", "regional") and as_dict(office.get("gate")).get("approved_on")
    }
    if set(guide) != approved:
        problems.append(f"reduction-guide: offices differ from the approved ones: {sorted(set(guide) ^ approved)}")
    for code in sorted(set(guide) & set(dataset["files"])):
        reductions = {r["id"]: r for r in dataset["files"][code]["reductions"] if "applicant." in json.dumps(r["eligibility"])}
        counted = set()
        for index, rule in enumerate(guide[code]):
            where = f"reduction-guide/{code}/{index}"
            found = keys_problems(where, rule, {"saving", "who"}, {"counts", "source"})
            if found or ("counts" in rule) == ("source" in rule):
                problems += found or [f"{where}: needs either counts or source"]
                continue
            if "source" in rule:
                problems += keys_problems(f"{where}/source", rule["source"], {"url", "part", "checked_on"})
                continue
            unknown = set(rule["counts"]) - set(reductions)
            if unknown:
                problems.append(f"{where}: not an applicant reduction of the office: {sorted(unknown)}")
            counted |= set(rule["counts"])
            rules = [reductions[name] for name in rule["counts"] if name in reductions]
            for percent in {r["pct"] for r in rules if r.get("pct") is not None}:
                if f"{percent:g}%" not in rule["saving"]:
                    problems.append(f"{where}: {percent:g}% not in the saving text")
            facts = json.dumps([r["eligibility"] for r in rules])
            for number in re.findall(r"\d{1,3}(?:,\d{3})+", rule["who"]):
                if number.replace(",", "") not in facts:
                    problems.append(f"{where}: limit {number} not in the fee file")
        if set(reductions) - counted:
            problems.append(f"reduction-guide/{code}: not explained: {sorted(set(reductions) - counted)}")
    return problems


def searching_authorities_valid(dataset) -> list[str]:
    """searching-authorities.json: one record per ISA- entry; plain texts; limits name receiving Offices it serves."""
    records = dataset.get("searching_authorities")
    if records is None:
        return []
    entries = {office["code"][4:]: office for office in dataset["offices"] if str(office.get("code")).startswith("ISA-")}
    problems = []
    if set(records) != set(entries):
        problems.append(f"searching-authorities: differ from the ISA entries: {sorted(set(records) ^ set(entries))}")
    for code, record in records.items():
        where = f"searching-authorities/{code}"
        problems += keys_problems(where, record, {"languages", "sources", "checked_on"}, SEARCHING_TEXTS | {"limits"})
        record = as_dict(record)
        texts = [record.get(key) for key in SEARCHING_TEXTS | {"languages"} if key in record]
        texts += list(as_dict(record.get("limits")).values())
        if not all(is_text(text) for text in texts):
            problems.append(f"{where}: every text non-empty")
        if not as_list(record.get("sources")):
            problems.append(f"{where}: sources must be a non-empty list")
        served = as_list(as_dict(as_dict(entries.get(code)).get("competence")).get("ro"))
        problems += [f"{where}: limits names {ro!r}, not served" for ro in as_dict(record.get("limits")) if ro not in [*served, "*"]]
    return problems


UTILITY_STAGES = {"filing", "search", "examination", "grant", "renewal"}


def utility_schedules_valid(dataset) -> list[str]:
    """utility-schedules.json: offices with a fee file; known words, currencies and hosts; renewal years within the term."""
    schedules = dataset.get("utility_schedules")
    if schedules is None:
        return []
    problems = keys_problems("utility-schedules", schedules, {"checked", "from", "countries"})
    for code, country in as_dict(as_dict(schedules).get("countries")).items():
        where = f"utility-schedules/{code}"
        problems += keys_problems(where, country, {"approved_on", "currency", "termYears", "grantMonths", "catchUp", "sources", "fees", "notes"},
                                  {"day", "patentTiming"})
        country = as_dict(country)
        rounding = as_dict(as_dict(dataset["files"].get(code)).get("rounding"))
        if code not in dataset["files"]:
            problems.append(f"{where}: no fee file")
        if country.get("approved_on") is not None and not is_date(country["approved_on"]):
            problems.append(f"{where}: approved_on a date or null")
        if country.get("catchUp") not in {"grant", "start", "filing", "none"} or country.get("day", "month_end") != "month_end":
            problems.append(f"{where}: catchUp or day not known")
        if not as_list(country.get("sources")):
            problems.append(f"{where}: sources must be a non-empty list")
        for source in map(as_dict, as_list(country.get("sources"))):
            if not host_allowed(source.get("url"), dataset["hosts"]) or not is_text(source.get("part")):
                problems.append(f"{where}: source {source.get('url')!r} not https on an allowed host, or no part")
        ids = [as_dict(fee).get("id") for fee in as_list(country.get("fees"))]
        if not ids or len(ids) != len(set(ids)):
            problems.append(f"{where}: fees missing or an id used twice")
        for fee in map(as_dict, as_list(country.get("fees"))):
            at = f"{where}/{fee.get('id')}"
            problems += keys_problems(at, fee, {"id", "stage", "name", "amount"}, {"currency", "route", "per", "year", "base", "catch", "payable", "due"})
            amounts = fee.get("amount") if isinstance(fee.get("amount"), list) else [{"amount": fee.get("amount")}]
            if not amounts or not all(is_number(as_dict(row).get("amount")) and row["amount"] > 0 for row in amounts):
                problems.append(f"{at}: amount missing or not above 0")
            if fee.get("stage") not in UTILITY_STAGES or fee.get("route", "pct") not in {"pct", "direct"} or fee.get("payable", "always") not in PAYABLE:
                problems.append(f"{at}: stage, route or payable not known")
            if fee.get("currency", country.get("currency")) not in rounding:
                problems.append(f"{at}: currency not in the fee file's rounding")
            if "per" in fee and as_dict(fee["per"]).get("measure") not in MEASURES:
                problems.append(f"{at}: measure not known")
            if fee.get("stage") == "renewal" and "due" not in fee and not (
                is_whole(fee.get("year"), 1) and is_whole(country.get("termYears"), 1) and fee["year"] <= country["termYears"]
            ):
                problems.append(f"{at}: renewal year not within the term")
            if "due" in fee:
                problems += due_problems(at, fee["due"])
    return problems


DATA_CHECKS = {
    check.__name__: check
    for check in (
        attorney_prices_valid,
        entry_fees_name_their_route,
        fee_currencies_have_a_rate,
        reduction_guide_matches_fees,
        searching_authorities_valid,
        utility_schedules_valid,
        every_amount_has_source_and_checked_on,
        sources_on_allowed_hosts,
        conditions_use_known_facts,
        versions_ordered_and_non_overlapping,
        currency_is_iso4217,
        reductions_reference_existing_fees,
        held_records_have_reason,
        source_amount_mismatch_requires_held,
        rounding_defined_for_every_currency_used,
        examples_exist_for_every_approved_office,
        records_match_schema,
        office_competence_valid,
        recheck_file_valid,
    )
}


def strip_comments(text: str) -> str:
    """TypeScript text with // and /* */ comments removed; strings and regex literals kept; line count kept.

    A mis-read can only keep a comment (false alarm), never drop code past the line: ' and " strings end at a line end;
    a / after an operator, bracket or keyword starts a regex literal (its quotes do not open a string).
    """
    out, index, quote = [], 0, None
    while index < len(text):
        char = text[index]
        if quote:
            if char == "\n" and quote != "`":
                quote = None
                continue
            out.append(char)
            if char == "\\":
                out.append(text[index + 1:index + 2])
                index += 2
                continue
            if char == quote:
                quote = None
            index += 1
        elif char in "'\"`":
            quote = char
            out.append(char)
            index += 1
        elif text.startswith("//", index):
            end = text.find("\n", index)
            index = len(text) if end < 0 else end
        elif text.startswith("/*", index):
            end = text.find("*/", index + 2)
            end = len(text) if end < 0 else end + 2
            out.append("\n" * text.count("\n", index, end))
            index = end
        elif char == "/" and starts_regex("".join(out)):
            end = regex_end(text, index)
            out.append(text[index:end])
            index = end
        else:
            out.append(char)
            index += 1
    return "".join(out)


REGEX_AFTER_KEYWORDS = {"return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"}


def starts_regex(code_before: str) -> bool:
    stripped = code_before.rstrip()
    if not stripped or stripped[-1] in "(,=:[!&|?{};+-*%<>~^":
        return True
    word = re.search(r"[A-Za-z_$]+$", stripped)
    return bool(word) and word.group() in REGEX_AFTER_KEYWORDS


def regex_end(text: str, start: int) -> int:
    """Index after the regex literal starting at text[start] == '/' (flags excluded); stops at a line end."""
    index, in_class = start + 1, False
    while index < len(text) and text[index] != "\n":
        char = text[index]
        if char == "\\":
            index += 2
            continue
        if char == "[":
            in_class = True
        elif char == "]":
            in_class = False
        elif char == "/" and not in_class:
            return index + 1
        index += 1
    return index


def no_number_literals_in_engine(source_dir: Path = SOURCE_DIR) -> list[str]:
    """Numbers belong in data/: any number token but 0 and 1 in any .ts under source_dir fails, comments ignored,
    `// format` and `// unit` lines exempt."""
    problems = []
    for path in sorted(source_dir.rglob("*.ts")):
        raw_lines = path.read_text(encoding="utf-8").splitlines()
        code_lines = strip_comments("\n".join(raw_lines)).split("\n")
        for number, (raw, code) in enumerate(zip(raw_lines, code_lines), start=1):
            if any(marker in raw for marker in EXEMPT_MARKERS):
                continue
            tokens = [token for token in NUMBER_TOKEN.findall(code) if token not in ALLOWED_NUMBER_TOKENS]
            if tokens:
                problems.append(f"{path.relative_to(source_dir).as_posix()}:{number}: number literal {', '.join(tokens)} (put it in data/)")
    return problems


def validate(data_dir: Path = DATA_DIR, source_dir: Path = SOURCE_DIR) -> dict[str, list[str]]:
    """Every check by name -> its problems."""
    dataset = load_dataset(data_dir)
    report = {name: check(dataset) for name, check in DATA_CHECKS.items()}
    report["no_number_literals_in_engine"] = no_number_literals_in_engine(source_dir)
    return report
