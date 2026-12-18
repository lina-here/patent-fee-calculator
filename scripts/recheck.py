"""Monthly source recheck: which cited pages show a date newer than the records citing them.

    python3 scripts/recheck.py [--data-dir DIR] [--limit N] [--today YYYY-MM-DD] [--out FILE] [--issue-out FILE]

Collects every distinct `sources[].url` (fees, reductions, timing, rounding, offices' translation and competence),
offices' `guide_url` and settings sources (no recorded page date: reported unknown with the date found; fragment
dropped: one page, one request), fetches each once (User-Agent below, timeout, pause between requests) and reads the page's
own date: HTTP Last-Modified (ignored when stamped at request time), else a dated marker in the text ("Last updated",
"Stand:", "Mise à jour"...; PDFs: Last-Modified only). Classes: changed (date after the oldest citing record's
`page_updated`), same, unknown (no date), unreachable (HTTP error, timeout, bot refusal or challenge page).
Markdown report to stdout or --out, with data/recheck.json reminders for the month and its watch pages;
--issue-out = the same report cut to fit an issue body. The script flags; people recheck the records. Exit 0.
Run monthly by .github/workflows/recheck.yml.
"""

import argparse
import email.utils
import html
import http.client
import os
import re
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urldefrag, urlsplit

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))

from checks.load import DATA_DIR, load_dataset, source_lists  # noqa: E402

USER_AGENT = "patent-fee-calculator recheck"
TIMEOUT_SECONDS = 30
PAUSE_SECONDS = 1  # between requests: polite to the offices' servers
BODY_LIMIT_BYTES = 2_000_000  # dates sit in the head or footer; enough for any fee page
AGE_CAP_SECONDS = 365 * 24 * 3600  # CDN Age beyond a year is nonsense; caps the subtraction
GENERATED_WINDOW = timedelta(minutes=5)  # Last-Modified this close to response Date (minus CDN Age) = generated
# Known gap: a cache that sends no Age still yields Last-Modified = cache fill -> "changed" (safe direction: noise).
DEADLINE_SECONDS = 1200  # ~130 pages x (1 s pause + fetch); whole run; pages after it are listed "not checked" (job timeout-minutes guards the rest)
MARKER_WINDOW_CHARS = 80  # a date must follow its marker within this many characters
ISSUE_MAX_CHARS = 60_000  # GitHub issue/comment body limit is 65 536 characters
UNDATED = ""  # page_updated of a citation without a recorded date (guide_url, settings sources)
KINDS = ("changed", "unreachable", "unknown", "same")  # report order: what needs a person first
REFUSAL_STATUSES = {403, 429}
SUCCESS_STATUSES = range(200, 300)  # anything else (redirect stub, error) is no reading of the page
CHALLENGE = "bot challenge page"
NOT_CHECKED = "not checked: run deadline reached"
CHALLENGE_TITLES = ("just a moment", "attention required", "access denied", "request rejected", "are you a robot",
                    "security check", "checking your browser", "captcha")
CHALLENGE_MARKUP = ("cf-chl", "challenge-platform", "/cdn-cgi/challenge", "_incapsula_")

MARKER = re.compile(
    r"updated|modified|stand\s*:|mise à jour|mis à jour|aggiornat|actualizad|actualización|uppdaterad|ändrad|"
    r"gewijzigd|bijgewerkt|letzte änderung|geändert|aktualisiert",
    re.IGNORECASE,
)
ISO_DATE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})")
NUMERIC_DATE = re.compile(r"\b(\d{1,2})([./])(\d{1,2})\2(\d{4})\b")
DAY_MONTH_YEAR = re.compile(r"\b(\d{1,2})\.?\s+([^\W\d_]+)\.?\s+(\d{4})\b")
MONTH_DAY_YEAR = re.compile(r"\b([^\W\d_]+)\.?\s+(\d{1,2}),?\s+(\d{4})\b")
MONTH_NAMES = {
    month: number
    for number, names in enumerate([
        "january jan janvier januar gennaio enero januari januar",
        "february feb février fevrier februar febbraio febrero februari",
        "march mar mars märz maerz marzo maart",
        "april apr avril aprile abril",
        "may mai maggio mayo mei maj",
        "june jun juin juni giugno junio",
        "july jul juillet juli luglio julio",
        "august aug août aout agosto augusti augustus",
        "september sep sept septembre settembre septiembre",
        "october oct octobre oktober ottobre octubre",
        "november nov novembre noviembre",
        "december dec décembre decembre dezember dicembre diciembre",
    ], start=1)
    for month in names.split()
}


@dataclass
class Fetched:
    status: int
    headers: dict  # lower-case names
    body: bytes
    url: str | None = None  # final URL after redirects; None = not known


@dataclass
class Finding:
    url: str
    records: list  # [(where, page_updated)]
    kind: str  # one of KINDS
    found: date | None = None
    how: str = ""  # where the date came from, or why the page could not be read


# ---------- collection ----------

def collect_pages(dataset) -> dict[str, list[tuple[str, str]]]:
    """Page URL (fragment dropped) -> sorted (where, page_updated) of every record citing it; pages sorted by URL."""
    pages: dict[str, set] = {}
    for where, sources in source_lists(dataset):
        for source in sources if isinstance(sources, list) else []:
            if isinstance(source, dict) and isinstance(source.get("url"), str):
                pages.setdefault(urldefrag(source["url"]).url, set()).add((where, str(source.get("page_updated"))))
    # cited without a page date (UNDATED): offices' guide_url (competence lists, Annexes C and E), settings sources
    undated = [(f"offices/{office.get('code')}/guide_url", office.get("guide_url"))
               for office in dataset.get("offices", []) if isinstance(office, dict)]
    for key, sources in (dataset.get("settings") or {}).get("settings_sources", {}).items():
        undated += [(f"settings_sources/{key}", source.get("url")) for source in sources if isinstance(source, dict)]
    for where, url in undated:
        if isinstance(url, str):
            pages.setdefault(urldefrag(url).url, set()).add((where, UNDATED))
    return {url: sorted(pages[url]) for url in sorted(pages)}


# ---------- fetching ----------

def fetch(url: str) -> Fetched:
    """One GET. HTTP errors come back as a Fetched with their status; network errors and timeouts raise."""
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html,application/pdf,*/*"})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            headers = {name.lower(): value for name, value in response.headers.items()}
            body = b"" if "pdf" in headers.get("content-type", "") else response.read(BODY_LIMIT_BYTES)
            return Fetched(response.status, headers, body, response.geturl())
    except urllib.error.HTTPError as error:
        headers = {name.lower(): value for name, value in (error.headers or {}).items()}
        return Fetched(error.code, headers, error.read(BODY_LIMIT_BYTES), error.geturl())


# ---------- reading a page's date ----------

def http_date(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = email.utils.parsedate_to_datetime(value)
    except (TypeError, ValueError, IndexError):
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def last_modified(fetched: Fetched) -> date | None:
    modified = http_date(fetched.headers.get("last-modified"))
    if modified is None:
        return None
    served = http_date(fetched.headers.get("date"))
    age = fetched.headers.get("age", "")
    # ASCII digits only (str.isdigit takes superscripts); capped so a huge value cannot overflow timedelta
    seconds = int(age) if age.isascii() and age.isdigit() else 0
    cached_for = timedelta(seconds=min(seconds, AGE_CAP_SECONDS))
    if served is not None and modified >= served - cached_for - GENERATED_WINDOW:
        return None  # dynamic page: stamped when generated (this request, or the CDN's cache fill)
    return modified.date()


def make_date(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def first_date(window: str, month_first: bool) -> date | None:
    """Earliest date written in `window`: ISO, d.m.yyyy, d/m/yyyy (m/d/yyyy first on US sites), named months."""
    candidates = []
    for match in ISO_DATE.finditer(window):
        candidates.append((match.start(), make_date(int(match[1]), int(match[2]), int(match[3]))))
    for match in NUMERIC_DATE.finditer(window):
        first, second, year = int(match[1]), int(match[3]), int(match[4])
        if match[2] == "/" and month_first:
            found = make_date(year, first, second) or make_date(year, second, first)
        else:
            found = make_date(year, second, first) or make_date(year, first, second)
        candidates.append((match.start(), found))
    for match in DAY_MONTH_YEAR.finditer(window):
        month = MONTH_NAMES.get(match[2].lower())
        if month:
            candidates.append((match.start(), make_date(int(match[3]), month, int(match[1]))))
    for match in MONTH_DAY_YEAR.finditer(window):
        month = MONTH_NAMES.get(match[1].lower())
        if month:
            candidates.append((match.start(), make_date(int(match[3]), month, int(match[2]))))
    dated = sorted((start, found) for start, found in candidates if found is not None)
    return dated[0][1] if dated else None


def visible_text(markup: str) -> str:
    text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", markup)
    text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    return re.sub(r"\s+", " ", text)


def marker_date(markup: str, today: date, month_first: bool) -> date | None:
    """Latest date following a last-updated marker, in the markup (meta tags, JSON-LD) or the visible text.
    Dates after today are announcements, not page dates."""
    found = []
    for text in (markup, visible_text(markup)):
        for match in MARKER.finditer(text):
            when = first_date(text[match.end():match.end() + MARKER_WINDOW_CHARS], month_first)
            if when is not None and when <= today:
                found.append(when)
    return max(found) if found else None


def decode(fetched: Fetched) -> str:
    charset = re.search(r"charset=([\w-]+)", fetched.headers.get("content-type", ""))
    try:
        return fetched.body.decode(charset[1] if charset else "utf-8", errors="replace")
    except LookupError:
        return fetched.body.decode("utf-8", errors="replace")


def is_challenge(markup: str) -> bool:
    title = re.search(r"(?is)<title[^>]*>(.*?)</title>", markup)
    if title and any(phrase in title[1].lower() for phrase in CHALLENGE_TITLES):
        return True
    lowered = markup.lower()
    return any(marker in lowered for marker in CHALLENGE_MARKUP)


def is_pdf(url: str, fetched: Fetched) -> bool:
    return ("pdf" in fetched.headers.get("content-type", "").lower() or urlsplit(url).path.lower().endswith(".pdf")
            or fetched.body.startswith(b"%PDF"))


# ---------- classification ----------

def safe_host(url: str) -> str:
    """Host of a fetched URL for the report: letters, digits, dots and hyphens only (no mention, link or markup)."""
    return re.sub(r"[^a-z0-9.-]", "", (urlsplit(url).hostname or "").lower())


def check_page(url: str, records: list, fetch_page, today: date) -> Finding:
    """Report text never carries fetched text: errors by class name and status code, a redirect by host only."""
    try:
        fetched = fetch_page(url)
    except (OSError, http.client.HTTPException, ValueError) as error:
        code = getattr(error, "code", None)
        status = f", HTTP {code}" if isinstance(code, int) and not isinstance(code, bool) else ""
        return Finding(url, records, "unreachable", how=f"no response ({type(error).__name__}{status})")
    if fetched.status in REFUSAL_STATUSES:
        return Finding(url, records, "unreachable", how=f"HTTP {fetched.status} (refused: bot protection or rate limit)")
    if not SUCCESS_STATUSES[0] <= fetched.status <= SUCCESS_STATUSES[-1]:
        return Finding(url, records, "unreachable", how=f"HTTP {fetched.status}")
    moved = ""
    if fetched.url and urldefrag(fetched.url).url != url:
        moved = f"; moved to {safe_host(fetched.url)}"
    pdf = is_pdf(url, fetched)
    markup = "" if pdf else decode(fetched)
    if markup and is_challenge(markup):
        return Finding(url, records, "unreachable", how=CHALLENGE + moved)
    # the later of both readings: a static Last-Modified (template, file mtime) must not hide a newer text date
    readings = [(last_modified(fetched), "Last-Modified")]
    if markup:
        host = (urlsplit(url).hostname or "").lower()
        readings.append((marker_date(markup, today, month_first=host.endswith(".gov")), "text marker"))
    readings = [(found, how) for found, how in readings if found is not None and found <= today]
    if not readings:
        return Finding(url, records, "unknown",
                       how="no date found" + (" (PDF: Last-Modified only)" if pdf else "") + moved)
    found, how = max(readings, key=lambda reading: reading[0])
    dated = [updated for _, updated in records if updated != UNDATED]
    if not dated:
        return Finding(url, records, "unknown", found=found,
                       how=f"page date {found.isoformat()} ({how}); no recorded page date: check by hand{moved}")
    oldest = min(dated)
    if found.isoformat() < oldest:
        # the date read does not follow the content the records came from: no reading
        return Finding(url, records, "unknown", how=f"page date {found.isoformat()} ({how}) older than recorded: "
                                                    f"check by hand{moved}")
    kind = "changed" if found.isoformat() > oldest else "same"
    return Finding(url, records, kind, found=found, how=how + moved)


def run(pages: dict, fetch_page, today: date, sleep=time.sleep, limit: int | None = None, clock=time.monotonic,
        deadline_seconds: float | None = None) -> list[Finding]:
    """Check pages in order (the first `limit` only), one request each, a pause between requests. Past
    `deadline_seconds` from the start, the remaining pages are listed unreachable, not fetched."""
    findings = []
    started = clock()
    for index, (url, records) in enumerate(list(pages.items())[:limit]):
        if deadline_seconds is not None and clock() - started > deadline_seconds:
            findings.append(Finding(url, records, "unreachable", how=NOT_CHECKED))
            continue
        if index:
            sleep(PAUSE_SECONDS)
        findings.append(check_page(url, records, fetch_page, today))
    return findings


# ---------- report ----------

def reminders_for(recheck: dict | None, month: int) -> list[str]:
    """Reminder texts for `month`, file order; a reminder without month applies every month."""
    return [reminder["text"] for reminder in (recheck or {}).get("reminders", [])
            if reminder.get("month") in (None, month)]


def record_lines(records: list) -> list[str]:
    by_date: dict[str, list[str]] = {}
    for where, updated in records:
        by_date.setdefault(updated, []).append(where)
    return [f"  - {f'page_updated {updated}' if updated != UNDATED else 'no recorded page date'}: {', '.join(sorted(wheres))}"
            for updated, wheres in sorted(by_date.items())]


def render_report(findings: list[Finding], recheck: dict | None, today: date, total_pages: int) -> str:
    counts = {kind: sum(finding.kind == kind for finding in findings) for kind in KINDS}
    tally = ", ".join(f"{counts[kind]} {kind}" for kind in KINDS)
    left = sum(finding.how == NOT_CHECKED for finding in findings)
    checked = len(findings) - left
    if left:
        scope = f"{checked} of {total_pages} cited pages checked (run deadline reached)"
    elif len(findings) < total_pages:
        scope = f"{len(findings)} of {total_pages} cited pages checked (--limit)"
    else:
        scope = f"All {total_pages} cited pages checked"
    lines = [
        f"# Monthly source recheck, {today.isoformat()}",
        "",
        f"{scope}: {tally}.",
        "",
        "Changed = the page shows a date after the oldest `page_updated` of the records citing it: recheck those "
        "records against the page, then update their `page_updated` and `checked_on` (the stale badge clears with "
        "`checked_on`). Unreachable or unknown = no date could be read: check by hand when the records near stale.",
        "",
        "## Reminders",
        "",
    ]
    reminders = reminders_for(recheck, today.month)
    lines += [f"- {text}" for text in reminders] or ["None this month."]
    for kind in KINDS:
        group = [finding for finding in findings if finding.kind == kind]
        lines += ["", f"## {kind.capitalize()} ({len(group)})", ""]
        if not group:
            lines.append("None.")
        for finding in group:
            detail = f"page dated {finding.found.isoformat()} ({finding.how})" if finding.found else finding.how
            lines.append(f"- {finding.url}: {detail}")
            lines += record_lines(finding.records)
    lines += ["", "## Also check by hand", ""]
    watch = (recheck or {}).get("watch", [])
    lines += [f"- {item['url']}: {item['why']}" for item in watch] or ["None."]
    return "\n".join(lines) + "\n"


def truncate_report(text: str, max_chars: int, note: str) -> str:
    """`text` when it fits; else its whole lines within `max_chars`, a blank line and `note`."""
    if len(text) <= max_chars:
        return text
    kept = text[:max_chars]
    return kept[:kept.rfind("\n") + 1] + "\n" + note + "\n"


def run_link() -> str:
    parts = [os.environ.get(name) for name in ("GITHUB_SERVER_URL", "GITHUB_REPOSITORY", "GITHUB_RUN_ID")]
    if all(parts):
        return f"the summary of workflow run {parts[0]}/{parts[1]}/actions/runs/{parts[2]}"
    return "the full report (--out)"


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--limit", type=int, default=None, help="check only the first N pages (by URL)")
    parser.add_argument("--today", type=date.fromisoformat, default=None, help="run date (default: today)")
    parser.add_argument("--out", type=Path, default=None, help="write the report here (default: stdout)")
    parser.add_argument("--issue-out", type=Path, default=None, help="also write the report cut to an issue body")
    args = parser.parse_args(argv)
    today = args.today or date.today()
    dataset = load_dataset(args.data_dir)
    pages = collect_pages(dataset)
    findings = run(pages, fetch, today, sleep=time.sleep, limit=args.limit, clock=time.monotonic,
                   deadline_seconds=DEADLINE_SECONDS)
    report = render_report(findings, dataset.get("recheck"), today, total_pages=len(pages))
    if args.out:
        args.out.write_text(report, encoding="utf-8")
    else:
        sys.stdout.write(report)
    if args.issue_out:
        note = f"(Report cut to fit an issue: the rest is in {run_link()}.)"
        args.issue_out.write_text(truncate_report(report, ISSUE_MAX_CHARS, note), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
