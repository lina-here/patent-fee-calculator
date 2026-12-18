"""fetch_rates: ECB daily reference rates XML -> data/rates.json shape. Hand-made fixture only; no network."""

import json
from pathlib import Path

import pytest

from scripts.fetch_rates import ECB_DAILY_URL, main, parse_ecb, write_rates

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "rates" / "eurofxref-daily.xml"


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
        main([str(bad)])
    assert not target.exists()


@pytest.mark.parametrize("code", ["usd", "US", "USDX", "U$D", "<b>"])
def test_currency_code_must_be_three_capital_letters(code):
    xml = FIXTURE.read_text(encoding="utf-8").replace("currency='USD'", f"currency='{code.replace('<', '&lt;').replace('>', '&gt;')}'")
    assert xml != FIXTURE.read_text(encoding="utf-8")
    with pytest.raises(ValueError, match="currency"):
        parse_ecb(xml)
