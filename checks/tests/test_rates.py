"""fetch_rates: ECB daily reference rates XML -> data/rates.json shape. Hand-made fixture only; no network."""

import json
from pathlib import Path

import pytest

from scripts.fetch_rates import ECB_DAILY_URL, main, parse_ecb, parse_inforeuro, write_rates

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "rates" / "eurofxref-daily.xml"
MONTHLY = FIXTURE.with_name("inforeuro.json")


def test_parses_date_and_rates_per_euro():
    rates = parse_ecb(FIXTURE.read_text(encoding="utf-8"))
    assert rates == {
        "source": ECB_DAILY_URL,
        "date": "2026-12-09",
        "per_eur": {"CHF": 0.9375, "JPY": 160.25, "USD": 1.05},
    }


def test_no_dated_cube_fails():
    with pytest.raises(ValueError, match="no dated rates"):
        parse_ecb('<Envelope xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><Cube/></Envelope>')


def test_writes_sorted_json(tmp_path):
    target = tmp_path / "rates.json"
    write_rates(parse_ecb(FIXTURE.read_text(encoding="utf-8")), target)
    text = target.read_text(encoding="utf-8")
    assert json.loads(text)["per_eur"]["USD"] == 1.05
    assert text.endswith("\n")
    assert list(json.loads(text)["per_eur"]) == ["CHF", "JPY", "USD"]


@pytest.mark.parametrize("time_attribute", ["x/../.. @user", "2026-13-01", "2026-12-9", ""])
def test_rate_date_must_be_a_calendar_date(time_attribute):
    xml = FIXTURE.read_text(encoding="utf-8").replace("time='2026-12-09'", f"time='{time_attribute}'")
    assert xml != FIXTURE.read_text(encoding="utf-8")
    with pytest.raises(ValueError, match="date"):
        parse_ecb(xml)


@pytest.mark.parametrize("rate", ["nan", "inf", "0", "-1.05"])
def test_every_rate_must_be_finite_and_positive(rate):
    xml = FIXTURE.read_text(encoding="utf-8").replace("rate='1.0500'", f"rate='{rate}'")
    assert xml != FIXTURE.read_text(encoding="utf-8")
    with pytest.raises(ValueError, match="rate"):
        parse_ecb(xml)


def test_main_writes_nothing_when_the_xml_is_bad(tmp_path, monkeypatch):
    bad = tmp_path / "bad.xml"
    bad.write_text(FIXTURE.read_text(encoding="utf-8").replace("rate='1.0500'", "rate='nan'"), encoding="utf-8")
    target = tmp_path / "rates.json"
    monkeypatch.setattr("scripts.fetch_rates.RATES_PATH", target)
    with pytest.raises(ValueError):
        main([str(bad), str(MONTHLY)])
    assert not target.exists()


@pytest.mark.parametrize("code", ["usd", "US", "USDX", "U$D", "<b>"])
def test_currency_code_must_be_three_capital_letters(code):
    xml = FIXTURE.read_text(encoding="utf-8").replace("currency='USD'", f"currency='{code.replace('<', '&lt;').replace('>', '&gt;')}'")
    assert xml != FIXTURE.read_text(encoding="utf-8")
    with pytest.raises(ValueError, match="currency"):
        parse_ecb(xml)


def test_main_adds_only_the_currencies_the_ecb_lacks(tmp_path, monkeypatch):
    target = tmp_path / "rates.json"
    monkeypatch.setattr("scripts.fetch_rates.RATES_PATH", target)
    monkeypatch.setattr("scripts.fetch_rates.REPO", tmp_path)
    assert main([str(FIXTURE), str(MONTHLY)]) == 0
    written = json.loads(target.read_text(encoding="utf-8"))
    assert written["per_eur"]["USD"] == 1.05
    assert written["other"]["per_eur"] == {"CLP": 1140.25, "XAF": 655.957}
    assert (written["other"]["name"], written["other"]["date"]) == ("European Commission", "2026-12-01")


@pytest.mark.parametrize("row", [
    {"isoA3Code": "CLP", "value": 0}, {"isoA3Code": "CLP", "value": None}, {"isoA3Code": "CLP", "value": True},
    {"isoA3Code": "../x", "value": 2}, {"isoA3Code": "XAF", "value": 600},
])
def test_bad_monthly_rates_fail(row):
    rows = [*json.loads(MONTHLY.read_text(encoding="utf-8")), row]
    with pytest.raises(ValueError, match="InforEuro"):
        parse_inforeuro(json.dumps(rows), 2026, 12, {"USD"})
