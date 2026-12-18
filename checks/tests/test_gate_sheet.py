"""Gate sheet: plain-language page per office, generated from data/ and the engine's result on the office's examples.

Runs the generator on a temp copy of the hand-made fixture data (checks/tests/fixtures/pass.json).
"""

import copy
import json
from pathlib import Path

import pytest

from checks.gate_sheet import condition_in_words, main, quantity_in_words, source_text
from checks.tests.test_data import materialise

FACTS = {
    "route": {"scope": "scenario", "type": "enum", "label": "filing route", "values": ["pct", "direct"]},
    "chapter2": {"scope": "scenario", "type": "boolean", "label": "Chapter II demand"},
    "ep_states": {"scope": "scenario", "type": "string[]", "label": "European states chosen"},
    "applicant.kind": {"scope": "applicant", "type": "enum", "label": "kind of applicant",
                       "values": ["natural_person", "company"]},
    "applicant.employees": {"scope": "applicant", "type": "number", "label": "number of employees"},
}


def sheet_for(tmp_path: Path, code: str = "XA", *extra: str, edit=None) -> tuple[int, str]:
    data_dir, _ = materialise(tmp_path)
    if edit:
        edit(data_dir)
    out_dir = tmp_path / "gates"
    status = main([code, "--data-dir", str(data_dir), "--out-dir", str(out_dir), *extra])
    path = out_dir / f"{code}.md"
    return status, path.read_text(encoding="utf-8") if path.exists() else ""


def edit_json(data_dir: Path, name: str, change) -> None:
    path = data_dir / name
    content = json.loads(path.read_text(encoding="utf-8"))
    change(content)
    path.write_text(json.dumps(content, indent=2) + "\n", encoding="utf-8")


def second_example(content: list) -> None:
    other = copy.deepcopy(content[0])
    other["id"] = "XA-2"
    other["title"] = "Direct filing, two applicants"
    other["scenario"]["applicants"].append({"kind": "company", "nationality": "FR", "residence": "FR", "employees": 900})
    other["expected"] = {
        "lines": [{"fee_id": "XA-filing", "amount": 110, "currency": "EUR"},
                  {"fee_id": "XA-renewal-3", "amount": 50, "currency": "EUR"}],
        "total_by_currency": {"EUR": 160},
    }
    content.append(other)


def test_sheet_lists_every_example_with_lines_totals_and_match(tmp_path):
    status, sheet = sheet_for(tmp_path, edit=lambda d: edit_json(d, "examples/XA.json", second_example))
    assert status == 0
    for title in ("Direct filing, one applicant", "Direct filing, two applicants"):
        assert title in sheet
    assert sheet.count("Engine result matches the independent example: yes") == 2
    assert "Engine result matches the independent example: no" not in sheet
    assert "Filing fee (one source per version)" in sheet  # fee name as the source prints it
    assert "55 EUR" in sheet and "110 EUR" in sheet
    assert "Item 1" in sheet  # source part
    assert "Small applicants pay half." in sheet  # reduction and why
    assert "Total EUR: 105" in sheet and "Total EUR: 160" in sheet
    assert sheet.rstrip().endswith("Approved by: ____ Date: ____")
    assert "{" not in sheet and "fee_id" not in sheet  # no JSON, no code names


def test_sheet_describes_scenario_in_words(tmp_path):
    _, sheet = sheet_for(tmp_path)
    assert "filing route: direct" in sheet
    assert "number of employees: 5" in sheet
    assert "claims" in sheet.lower()
    assert "2026-01-15" in sheet  # priority date


def test_sheet_explains_who_gets_which_reduction_in_words(tmp_path):
    _, sheet = sheet_for(tmp_path)
    assert "Every applicant must meet this" in sheet
    assert "their number of employees is less than 10" in sheet
    assert "Natural persons pay a fixed reduced renewal fee." in sheet
    assert "1/3 of the amount is payable" in sheet


def test_mismatch_is_a_bold_blocker_at_the_top(tmp_path):
    def break_expected(data_dir):
        def change(content):
            content[0]["expected"]["lines"][0]["amount"] = 56
            content[0]["expected"]["total_by_currency"]["EUR"] = 106
        edit_json(data_dir, "examples/XA.json", change)

    status, sheet = sheet_for(tmp_path, edit=break_expected)
    assert status == 0
    assert "Engine result matches the independent example: no" in sheet
    head = sheet.split("\n## ")[0]
    assert "**BLOCKER" in head and "XA-1" in head
    assert "56 EUR" in sheet  # what the independent example expected is shown


def test_sheet_lists_held_stale_timing_rounding_assumptions(tmp_path):
    _, sheet = sheet_for(tmp_path, "XA", "--today", "2027-03-01")
    assert "Grant fee (sources disagree)" in sheet and "Guide and schedule disagree; asked the office." in sheet
    assert "may be out of date" in sheet and "Filing fee (one source per version)" in sheet.split("may be out of date")[1]
    assert "Grant 36 months after filing." in sheet
    assert "Entry: 30 months from priority" in sheet
    assert "Rounding" in sheet and "half up" in sheet
    assert "Item 1" in sheet


def test_no_stale_section_content_when_fresh(tmp_path):
    _, sheet = sheet_for(tmp_path, "XA", "--today", "2026-12-02")
    assert "No stale records." in sheet


def test_no_examples_means_no_sheet_and_nonzero_exit(tmp_path):
    status, sheet = sheet_for(tmp_path, "ISA-XA")
    assert status != 0 and sheet == ""


def test_problems_in_the_offices_file_stop_the_sheet(tmp_path):
    def break_currency(data_dir):
        edit_json(data_dir, "fees/XA.json", lambda c: c["fees"][0]["versions"][0].update(currency="ZZZ"))

    status, sheet = sheet_for(tmp_path, edit=break_currency)
    assert status != 0 and sheet == ""


def test_unknown_office_code_fails(tmp_path):
    status, sheet = sheet_for(tmp_path, "QQ")
    assert status != 0 and sheet == ""


def test_condition_words():
    assert condition_in_words({"fact": "applicant.employees", "lt": 10}, FACTS, "all") == (
        "Every applicant must meet this: their number of employees is less than 10."
    )
    assert condition_in_words({"fact": "route", "eq": "pct"}, FACTS, "all") == "The filing route is pct."
    assert condition_in_words(
        {"any": [{"fact": "applicant.employees", "lte": 50}, {"fact": "applicant.kind", "in": ["natural_person"]}]},
        FACTS, "any",
    ) == (
        "At least one applicant must meet this: their number of employees is at most 50, "
        "or their kind of applicant is natural person."
    )
    assert condition_in_words(
        {"all": [{"fact": "route", "eq": "pct"}, {"not": {"fact": "chapter2", "eq": True}},
                 {"fact": "ep_states", "contains": "DE"}]},
        FACTS, "first",
    ) == (
        "The filing route is pct, and it is not the case that the Chapter II demand is yes, "
        "and the European states chosen includes DE."
    )
    assert condition_in_words({"fact": "applicant.kind", "in": ["company", "natural_person"]}, FACTS, "first") == (
        "The first-named applicant must meet this: their kind of applicant is one of company, natural person."
    )
    assert condition_in_words(
        {"all": [{"fact": "route", "eq": "direct"},
                 {"any": [{"fact": "chapter2", "eq": False}, {"fact": "applicant.employees", "gte": 20}]}]},
        FACTS, "all",
    ) == (
        "Every applicant must meet this: the filing route is direct, "
        "and (the Chapter II demand is no, or their number of employees is at least 20)."
    )


def test_source_text_lists_each_source_once():
    # A line merges sources of every currency version: the same page must show once.
    page = {"url": "https://www.wipo.int/a", "part": "Annex C"}
    other = {"url": "https://www.wipo.int/b", "part": "Fee Tables"}
    assert source_text([page, other, dict(page), dict(other)]) == "[Annex C](https://www.wipo.int/a); [Fee Tables](https://www.wipo.int/b)"


def test_sheet_says_grant_counts_from_the_examination_request(tmp_path):
    def change(content):
        content["timing"]["grant_base"] = "examination_request"
    _, sheet = sheet_for(tmp_path, edit=lambda data_dir: edit_json(data_dir, "fees/XA.json", change))
    assert "- Grant: 36 months after the request for examination" in sheet


def test_sheet_names_the_reduction_a_gated_credit_needs(tmp_path):
    def change(content):
        content["fees"][1]["credit"] = True
        content["fees"][1]["credit_if"] = "XA-small"
    _, sheet = sheet_for(tmp_path, edit=lambda data_dir: edit_json(data_dir, "fees/XA.json", change))
    assert "credited back only when reduction XA-small applies" in sheet


def test_withheld_credit_reads_not_applied(tmp_path):
    def change(content):
        content["fees"][2]["credit"] = True  # XA-renewal-3; the example's company does not qualify: withheld, 0
        content["fees"][2]["credit_if"] = "XA-renewal-micro"
    _, sheet = sheet_for(tmp_path, edit=lambda data_dir: edit_json(data_dir, "fees/XA.json", change))
    assert "credit, not applied" in sheet
    assert "credit, deducted" not in sheet


def test_sheet_words_a_credit_gated_on_applicant_facts(tmp_path):
    def change(content):
        content["fees"][1]["credit"] = True
        content["fees"][1]["credit_eligibility"] = {
            "eligibility": {"fact": "applicant.employees", "lt": 10},
            "join": "any",
            "facts_needed": ["applicant.employees"],
            "explain": "an applicant is a micro business",
        }
    _, sheet = sheet_for(tmp_path, edit=lambda data_dir: edit_json(data_dir, "fees/XA.json", change))
    assert ("- This amount is credited back only when: an applicant is a micro business "
            "(at least one applicant must qualify).") in sheet
    assert "- Who qualifies for this credit: At least one applicant must meet this: their number of employees is less than 10." in sheet
    assert "This amount is credited back (deducted from totals)." not in sheet


def test_sheet_names_credit_unless_and_priced_on(tmp_path):
    def change(content):
        content["fees"][1]["credit"] = True
        content["fees"][1]["credit_unless"] = {"office": "ISA-XA", "reduction": "XA-cut"}
        content["fees"][1]["priced_on"] = "intl_filing"

    def edit(data_dir):
        small = json.loads((data_dir / "fees/XA.json").read_text(encoding="utf-8"))["reductions"][0]
        edit_json(data_dir, "fees/XA.json", change)
        edit_json(data_dir, "fees/intl/ISA-XA.json",
                  lambda content: content.update(reductions=[{**small, "id": "XA-cut", "applies_to": ["ISA-XA-search"]}]))
    _, sheet = sheet_for(tmp_path, edit=edit)
    assert "not credited while reduction XA-cut of ISA-XA may apply" in sheet
    assert "amount in force on the international filing date" in sheet


def test_sheet_names_credit_cap(tmp_path):
    def change(content):
        content["fees"][1]["credit"] = True
        content["fees"][1]["credit_cap"] = ["XA-filing"]

    _, sheet = sheet_for(tmp_path, edit=lambda data_dir: edit_json(data_dir, "fees/XA.json", change))
    assert "credit is at most what is left of XA-filing" in sheet


def test_sheet_notes_a_capped_credit(tmp_path):
    def change(content):
        content["fees"][0]["credit"] = True  # XA-filing 55 after the small reduction, capped at XA-renewal-3 (50)
        content["fees"][0]["credit_cap"] = ["XA-renewal-3"]

    _, sheet = sheet_for(tmp_path, edit=lambda data_dir: edit_json(data_dir, "fees/XA.json", change))
    assert "credit, deducted; capped at what is left of the fees it is set against" in sheet
    assert "-50 EUR" in sheet


def test_sheet_shows_iper_favourable(tmp_path):
    def change(content):
        content[0]["scenario"].update(chapter2=True, iper_favourable=True)

    _, sheet = sheet_for(tmp_path, edit=lambda data_dir: edit_json(data_dir, "examples/XA.json", change))
    assert "- iper_favourable: yes" in sheet


def test_quantity_words_sum_a_measure_list():
    assert quantity_in_words({"measure": ["pages_description", "drawings_sheets"], "over": 30}) == (
        "charged on the number of pages of description plus sheets of drawings above 30"
    )
    assert quantity_in_words({"measure": "priority_claims", "over": 0}) == "charged on the number of priority claims above 0"


EUROPEAN_DATES_TEXT = ("Its dates come from the European patent: filing, priority, entry, examination request and grant, "
                       "with any change made for the European patent in the form. Its lines show only once the "
                       "European Patent Office (EP) is approved.")


def validation_state_files(data_dir: Path) -> None:
    """Fee file (no timing) and one example for the fixture's validation state XC; no EP in the data: no lines."""
    xa = json.loads((data_dir / "fees/XA.json").read_text(encoding="utf-8"))
    state = {"office": "XC", "rounding": xa["rounding"], "fees": [], "reductions": [], "assumptions": []}
    (data_dir / "fees/XC.json").write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
    example = copy.deepcopy(json.loads((data_dir / "examples/XA.json").read_text(encoding="utf-8"))[0])
    example.update(id="XC-1", title="Validation without the European patent")
    example["scenario"].update(offices=[], ep_states=["XC"])
    example["expected"] = {"lines": [], "total_by_currency": {}}
    (data_dir / "examples/XC.json").write_text(json.dumps([example], indent=2) + "\n", encoding="utf-8")


def test_validation_state_sheet_shows_translation_and_takes_dates_from_the_epo(tmp_path):
    status, sheet = sheet_for(tmp_path, "XC", edit=validation_state_files)
    assert status == 0
    assert "- Translation required: the claims. The claims in the state's language." in sheet
    assert "Translation source: [Translation rule](https://www.example.org/translation/xc)" in sheet
    assert EUROPEAN_DATES_TEXT in sheet
    assert "the EP file" not in sheet
    assert "This file sets no timing defaults." not in sheet


def unitary_files(data_dir: Path) -> None:
    """Unitary Patent office XU with a fee file (no timing) and one example; no EP in the data: no lines."""
    def add_office(offices: list) -> None:
        unitary = copy.deepcopy(offices[0])
        unitary.update(code="XU", name="Example Unitary Patent", kind="unitary", roles=["DO"],
                       guide_url="https://www.example.org/guide/xu", schedule_url="https://fees.example.org/xu")
        unitary["gate"] = {"approved_on": None, "approved_by": None, "sheet": None}
        offices.append(unitary)
    edit_json(data_dir, "offices.json", add_office)
    xa = json.loads((data_dir / "fees/XA.json").read_text(encoding="utf-8"))
    unitary_file = {"office": "XU", "rounding": xa["rounding"], "fees": [], "reductions": [], "assumptions": []}
    (data_dir / "fees/XU.json").write_text(json.dumps(unitary_file, indent=2) + "\n", encoding="utf-8")
    example = copy.deepcopy(json.loads((data_dir / "examples/XA.json").read_text(encoding="utf-8"))[0])
    example.update(id="XU-1", title="Unitary effect without the European patent")
    example["scenario"].update(offices=[], up_requested=True)
    example["expected"] = {"lines": [], "total_by_currency": {}}
    (data_dir / "examples/XU.json").write_text(json.dumps([example], indent=2) + "\n", encoding="utf-8")


def test_unitary_sheet_takes_dates_from_the_epo(tmp_path):
    status, sheet = sheet_for(tmp_path, "XU", edit=unitary_files)
    assert status == 0
    assert EUROPEAN_DATES_TEXT in sheet
    assert "the EP file" not in sheet
    assert "This file sets no timing defaults." not in sheet


def test_every_scenario_flag_has_words():
    from checks.gate_sheet import note_in_words
    for flag in ("priority_lost", "priority_restored"):
        assert note_in_words({}, {"flag": flag})


def test_quantity_in_words_says_whole_blocks_only():
    words = quantity_in_words({"measure": "pages_total", "over": 100, "block": 50, "whole_blocks": True})
    assert words.endswith("in whole blocks of 50 (a part block is not charged)")
    assert quantity_in_words({"measure": "pages_total", "over": 100, "block": 50}).endswith("in blocks of 50 (a part block counts as a block)")
