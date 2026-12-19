"""Fetch the ECB euro foreign exchange reference rates (daily XML) and, for the currencies the ECB leaves out, the
European Commission's monthly accounting rates (InforEuro); write data/rates.json.

Shape: {source, date, per_eur: {<CUR>: units per euro}, other: {source, name, date, per_eur}} (site/src/engine/types.ts
Dataset.rates). Rates convert
totals for display only. Run monthly by .github/workflows/rates.yml (opens a pull request), or by hand:
`python3 scripts/fetch_rates.py [downloaded.xml downloaded.json]`, then `npm run build`.
"""

import json
import math
import re
import sys
import urllib.request
import xml.etree.ElementTree as ElementTree
from datetime import date
from pathlib import Path

ECB_DAILY_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"
ECB_NAMESPACE = "{http://www.ecb.int/vocabulary/2002-08-01/eurofxref}"
INFOREURO_URL = "https://ec.europa.eu/budg/inforeuro/api/public/monthly-rates?lang=EN&year={year}&month={month}"
INFOREURO_NAME = "European Commission"
TIMEOUT_SECONDS = 30
REPO = Path(__file__).resolve().parents[1]
RATES_PATH = REPO / "data" / "rates.json"


def parse_ecb(xml_text: str) -> dict:
    """Rates from the daily XML: the Cube with a `time` attribute holds one Cube per currency."""
    root = ElementTree.fromstring(xml_text)
    dated = next((cube for cube in root.iter(f"{ECB_NAMESPACE}Cube") if cube.get("time")), None)
    if dated is None:
        raise ValueError("ECB XML: no dated rates")
    per_eur = {
        cube.get("currency"): float(cube.get("rate"))
        for cube in dated.findall(f"{ECB_NAMESPACE}Cube")
        if cube.get("currency") and cube.get("rate")
    }
    if not per_eur:
        raise ValueError("ECB XML: no dated rates")
    # the date names a branch, API paths and a pull request; a rate NaN/inf would write invalid JSON
    rate_date = dated.get("time", "")
    try:
        valid_date = bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", rate_date)) and bool(date.fromisoformat(rate_date))
    except ValueError:
        valid_date = False
    if not valid_date:
        raise ValueError(f"ECB XML: date {rate_date!r} not YYYY-MM-DD")
    # currency codes become keys of committed JSON: three capital letters only, never other text from the feed
    odd = sorted(currency for currency in per_eur if not re.fullmatch(r"[A-Z]{3}", currency))
    if odd:
        raise ValueError(f"ECB XML: currency code not three capital letters: {', '.join(map(repr, odd))}")
    bad = sorted(currency for currency, rate in per_eur.items() if not (math.isfinite(rate) and rate > 0))
    if bad:
        raise ValueError(f"ECB XML: rate not a positive finite number for {', '.join(bad)}")
    return {"source": ECB_DAILY_URL, "date": dated.get("time"), "per_eur": dict(sorted(per_eur.items()))}


def parse_inforeuro(json_text: str, year: int, month: int, leave_out: set[str]) -> dict:
    """Monthly rates without the currencies in leave_out (the ECB's, and the euro). One currency, two rates -> error."""
    per_eur: dict[str, float] = {}
    for row in json.loads(json_text):
        currency, rate = row.get("isoA3Code"), row.get("value")
        if currency == "EUR" or currency in leave_out:
            continue
        # codes become keys of committed JSON: three capital letters only, never other text from the feed
        if not isinstance(currency, str) or not re.fullmatch(r"[A-Z]{3}", currency):
            raise ValueError(f"InforEuro: currency code not three capital letters: {currency!r}")
        if isinstance(rate, bool) or not isinstance(rate, (int, float)) or not (math.isfinite(rate) and rate > 0):
            raise ValueError(f"InforEuro: rate not a positive finite number for {currency}")
        if per_eur.setdefault(currency, rate) != rate:
            raise ValueError(f"InforEuro: two rates for {currency}")
    if not per_eur:
        raise ValueError("InforEuro: no rates")
    return {
        "source": INFOREURO_URL.format(year=year, month=month), "name": INFOREURO_NAME,
        "date": date(year, month, 1).isoformat(), "per_eur": dict(sorted(per_eur.items())),
    }


def download(url: str) -> str:
    with urllib.request.urlopen(url, timeout=TIMEOUT_SECONDS) as response:
        return response.read().decode("utf-8")


def write_rates(rates: dict, path: Path = RATES_PATH) -> None:
    path.write_text(json.dumps(rates, indent=2) + "\n", encoding="utf-8")


def main(argv: list[str]) -> int:
    """No argument: download both. Two arguments: downloaded copies, the XML and the month's JSON (a Python without CA
    certificates). The Commission's month is the month of the ECB date."""
    rates = parse_ecb(Path(argv[0]).read_text(encoding="utf-8") if argv else download(ECB_DAILY_URL))
    day = date.fromisoformat(rates["date"])
    monthly = Path(argv[1]).read_text(encoding="utf-8") if argv else download(INFOREURO_URL.format(year=day.year, month=day.month))
    rates["other"] = parse_inforeuro(monthly, day.year, day.month, set(rates["per_eur"]))
    write_rates(rates, RATES_PATH)
    print(f"wrote {len(rates['per_eur'])} ECB rates dated {rates['date']} and {len(rates['other']['per_eur'])} Commission rates to {RATES_PATH.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
