"""Fetch the ECB euro foreign exchange reference rates (daily XML) and write data/rates.json.

Shape: {source, date, per_eur: {<CUR>: units per euro}} (site/src/engine/types.ts Dataset.rates). Rates convert
totals for display only. Run monthly by .github/workflows/rates.yml (opens a pull request), or by hand:
`python3 scripts/fetch_rates.py [downloaded.xml]`, then `npm run build`.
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


def write_rates(rates: dict, path: Path = RATES_PATH) -> None:
    path.write_text(json.dumps(rates, indent=2) + "\n", encoding="utf-8")


def main(argv: list[str]) -> int:
    """No argument: download the XML. One argument: a downloaded copy of it (a Python without CA certificates)."""
    if argv:
        rates = parse_ecb(Path(argv[0]).read_text(encoding="utf-8"))
    else:
        with urllib.request.urlopen(ECB_DAILY_URL, timeout=TIMEOUT_SECONDS) as response:
            rates = parse_ecb(response.read().decode("utf-8"))
    write_rates(rates, RATES_PATH)
    print(f"wrote {len(rates['per_eur'])} rates dated {rates['date']} to {RATES_PATH.relative_to(REPO)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
