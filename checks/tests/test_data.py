"""Data checks: each passes on data/ and on the pass fixture, and fails on its own hand-made failing fixtures.

Fixtures (checks/tests/fixtures/): pass.json = a small data/ tree + engine folder as {"files": {path: content},
"engine": {name: text}}; fail/<check>.json or fail/<check>--<case>.json = patches on that tree ("set"/"remove" at a
dotted path, or "remove"/"set" a whole file) and/or replacement engine files; "expect" = fragment of the check's problem.
"""

import copy
import json
import re
from pathlib import Path

import pytest

from checks.load import (
    DATA_CHECKS,
    DATA_DIR,
    SOURCE_DIR,
    language_guard_problems,
    load_dataset,
    no_number_literals_in_engine,
    strip_comments,
    records_match_schema as validate_records_schema,
    validate,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures"
FAIL_FIXTURES = sorted((FIXTURES / "fail").glob("*.json"))
ALL_CHECKS = sorted([*DATA_CHECKS, "no_number_literals_in_engine"])


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def apply_patch(files: dict, patch: dict) -> None:
    if "path" not in patch:  # whole file: remove it, or set (add) it
        if patch["op"] == "set":
            files[patch["file"]] = patch["value"]
        else:
            assert patch["op"] == "remove"
            del files[patch["file"]]
        return
    *parents, last = patch["path"].split(".")
    target = files[patch["file"]]
    for key in parents:
        target = target[int(key)] if isinstance(target, list) else target[key]
    key = int(last) if isinstance(target, list) else last
    if patch["op"] == "set":
        target[key] = patch["value"]
    else:
        assert patch["op"] == "remove"
        del target[key]


def materialise(root: Path, fail_fixture: dict | None = None) -> tuple[Path, Path]:
    base = read(FIXTURES / "pass.json")
    files, engine = copy.deepcopy(base["files"]), dict(base["engine"])
    if fail_fixture:
        for patch in fail_fixture.get("patch", []):
            apply_patch(files, patch)
        engine.update(fail_fixture.get("engine", {}))
    data_dir, engine_dir = root / "data", root / "engine"
    for name, content in files.items():
        (data_dir / name).parent.mkdir(parents=True, exist_ok=True)
        (data_dir / name).write_text(json.dumps(content, indent=2) + "\n", encoding="utf-8")
    engine_dir.mkdir(parents=True)
    for name, text in engine.items():
        (engine_dir / name).parent.mkdir(parents=True, exist_ok=True)
        (engine_dir / name).write_text(text, encoding="utf-8")
    return data_dir, engine_dir


def run_check(name: str, data_dir: Path, engine_dir: Path) -> list[str]:
    if name == "no_number_literals_in_engine":
        return no_number_literals_in_engine(engine_dir)
    return DATA_CHECKS[name](load_dataset(data_dir))


def check_of(path: Path) -> str:
    return path.stem.split("--")[0]


def test_every_check_has_a_failing_fixture():
    assert sorted({check_of(path) for path in FAIL_FIXTURES}) == ALL_CHECKS


@pytest.mark.parametrize("path", [FIXTURES / "pass.json", *FAIL_FIXTURES], ids=lambda path: path.stem)
def test_fixtures_are_marked_hand_made(path):
    assert read(path)["_fixture"] == "hand-made"


@pytest.mark.parametrize("name", ALL_CHECKS)
def test_check_passes_on_real_data(name):
    assert run_check(name, DATA_DIR, SOURCE_DIR) == []


@pytest.mark.parametrize("name", ALL_CHECKS)
def test_check_passes_on_pass_fixture(name, tmp_path):
    assert run_check(name, *materialise(tmp_path)) == []


@pytest.mark.parametrize("path", FAIL_FIXTURES, ids=lambda path: path.stem)
def test_check_fails_on_its_fixture(path, tmp_path):
    fixture = read(path)
    report = validate(*materialise(tmp_path, fixture))
    assert [problem for problem in report[check_of(path)] if fixture["expect"] in problem] != [], report


def test_validate_reports_every_check_and_nothing_on_real_data():
    report = validate(DATA_DIR, SOURCE_DIR)
    assert sorted(report) == ALL_CHECKS
    assert {name: problems for name, problems in report.items() if problems} == {}


def test_load_dataset_keys_fee_files_by_office_code(tmp_path):
    data_dir, _ = materialise(tmp_path)
    dataset = load_dataset(data_dir)
    assert sorted(dataset["files"]) == ["ISA-XA", "XA"]
    assert sorted(dataset["examples"]) == ["XA"]
    assert dataset["settings"]["stale_days"] == read(FIXTURES / "pass.json")["files"]["settings.json"]["stale_days"]


def test_applicant_discounts_setting_is_optional(tmp_path):
    base = read(FIXTURES / "pass.json")
    assert "applicant_discounts" not in base["files"]["settings.json"]
    data_dir, _ = materialise(tmp_path)
    assert validate_records_schema(load_dataset(data_dir)) == []


def test_real_settings_and_facts_vocabulary():
    settings = read(DATA_DIR / "settings.json")
    assert sorted(settings) == [
        "applicant_discounts", "compare_max", "default_years", "patent_term_years", "priority_months", "priority_restoration_months",
        "rates_source", "settings_sources", "stale_days", "within_bucket_months",
    ]
    assert sorted(settings["settings_sources"]) == ["patent_term_years", "priority_months", "priority_restoration_months"]
    facts = read(DATA_DIR / "facts.json")
    scenario = "route ro isa ipea sis chapter2 iper_favourable filing_format language entry_office entry_extended"
    scenario += " ep_states ext_states up_requested years_budgeted priority_claims first_filing"
    applicant = "kind nationality residence employees turnover_eur balance_sheet_eur gross_income_usd"
    applicant += " prior_filings_ep_5y prior_us_applications licensed_to_large owned_by_larger stake_in_same_field_company is_inventor is_student"
    expected = {*scenario.split(), *(f"applicant.{name}" for name in applicant.split())}
    assert set(facts) == expected
    assert {name for name, fact in facts.items() if fact["scope"] == "applicant"} == {
        name for name in expected if name.startswith("applicant.")
    }


def test_strip_comments_keeps_code_after_a_regex_literal_holding_a_quote():
    text = "const quote = /'/; // 7\nconst home = 'https://example.org'; const limit = 45; /* 9 */\n"
    assert strip_comments(text) == "const quote = /'/; \nconst home = 'https://example.org'; const limit = 45; \n"


def test_strip_comments_ends_a_quoted_string_at_the_line_end():
    assert strip_comments("const broken = 'x\nconst limit = 45; // note\n") == "const broken = 'x\nconst limit = 45; \n"


def test_valid_credit_eligibility_passes_every_check(tmp_path):
    fixture = read(FIXTURES / "fail" / "records_match_schema--credit_eligibility_unknown_key.json")
    fixture["patch"] = [patch for patch in fixture["patch"] if not patch.get("path", "").endswith(".stray")]
    report = validate(*materialise(tmp_path, fixture))
    assert {name: problems for name, problems in report.items() if problems} == {}


@pytest.mark.parametrize("value", [float("inf"), float("-inf"), float("nan")])
def test_non_finite_number_is_not_whole(value):
    from checks.load import is_whole
    assert is_whole(value) is False


VISITOR_TEXT_BANNED = ("years_budgeted", "budget window", "engine", "shown date", "date shown", "due date shown")


def visitor_text_problems(data_dir: Path) -> list[str]:
    """Assumption lines (shown to visitors) naming a banned phrase or any snake_case key."""
    problems = []
    for path in sorted([*(data_dir / "fees").rglob("*.json"), data_dir / "offices.json"]):
        stack = [(path.name, read(path))]
        while stack:
            where, value = stack.pop()
            if isinstance(value, dict):
                stack += [(f"{where}.{key}", item) for key, item in value.items() if key != "id"]
            elif isinstance(value, list):
                stack += [(f"{where}[{index}]", item) for index, item in enumerate(value)]
            elif isinstance(value, str) and ".assumptions[" in where:
                banned = [word for word in VISITOR_TEXT_BANNED if word in value.lower()]
                banned += re.findall(r"\b[a-z0-9]+_[a-z0-9_]+\b", value)
                if banned:
                    problems.append(f"{where}: {banned}")
    return problems


def test_visitor_visible_data_text_names_no_engine_term_or_fact_key():
    assert visitor_text_problems(DATA_DIR) == []


def test_language_guard_matches_the_languages_it_guards():
    dataset = load_dataset(DATA_DIR)
    assert language_guard_problems(dataset) == []
    broken = copy.deepcopy(dataset)
    reduction = next(r for r in broken["files"]["EP"]["reductions"] if r["id"] == "language_reduction")
    guard = reduction["eligibility"]["all"][0]
    assert guard["fact"] == "language"
    guard["in"] = [code for code in guard["in"] if code != "it"]
    assert language_guard_problems(broken) == ["EP/language_reduction: language guard lacks ['it']"]
