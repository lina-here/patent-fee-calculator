"""recheck: source pages collected from data, each page's own date classified, Markdown report. No network: fake
fetchers return hand-made responses."""

import http.client
import json
import urllib.error
from datetime import date
from pathlib import Path

import pytest

from checks.load import DATA_DIR, load_dataset
from checks.tests.test_data import materialise
from scripts.recheck import (
    CHALLENGE,
    Fetched,
    Finding,
    collect_pages,
    check_page,
    main,
    render_report,
    reminders_for,
    run,
    truncate_report,
)

TODAY = date(2026, 12, 12)
HTML = "text/html; charset=utf-8"


def page(body: str = "", status: int = 200, content_type: str = HTML, final_url: str | None = None,
         **headers: str) -> Fetched:
    headers = {key.replace("_", "-").lower(): value for key, value in headers.items()}
    return Fetched(status=status, headers={"content-type": content_type, **headers}, body=body.encode("utf-8"),
                   url=final_url)


def fetcher(response):
    def fetch(url):
        if isinstance(response, Exception):
            raise response
        return response
    return fetch


def check(response, page_updated=("2026-01-15",), url="https://www.example.org/fees"):
    records = [(f"XA/fee_{index}", updated) for index, updated in enumerate(page_updated)]
    return check_page(url, records, fetcher(response), TODAY)


# ---------- collection ----------

def test_collects_each_page_once_with_every_record_citing_it(tmp_path):
    pages = collect_pages(load_dataset(materialise(tmp_path)[0]))
    assert all("#" not in url for url in pages)  # fragments share one page: one request
    citations = sum(len(records) for records in pages.values())
    assert citations >= len(pages) > 0
    for records in pages.values():
        assert records == sorted(records)
        assert all(isinstance(updated, str) for _, updated in records)


def test_collection_includes_offices_translation_timing_and_rounding_sources():
    pages = collect_pages(load_dataset(DATA_DIR))
    wheres = {where for records in pages.values() for where, _ in records}
    assert any(where.startswith("offices/") and where.endswith("/translation") for where in wheres)
    assert any(where.endswith("/timing") for where in wheres)
    assert any("/rounding/" in where for where in wheres)


def test_collection_includes_guide_urls_settings_and_competence_sources():
    pages = collect_pages(load_dataset(DATA_DIR))
    cited = {(where, updated) for records in pages.values() for where, updated in records}
    assert ("offices/IPEA-KR/guide_url", "") in cited  # no recorded page date
    assert ("settings_sources/priority_months", "") in cited
    kr_annex = pages["https://pctlegal.wipo.int/eGuide/view-doc.xhtml?doc-code=KR&doc-lang=en"]
    assert ("offices/IPEA-KR/competence", "2026-12-01") in kr_annex
    assert ("offices/IPEA-KR/guide_url", "") in kr_annex  # guide_url fragment dropped: same page


def test_page_cited_without_a_recorded_date_is_unknown_with_its_date():
    finding = check(page(last_modified="Tue, 03 Mar 2026 10:00:00 GMT"), page_updated=("",))
    assert (finding.kind, finding.found) == ("unknown", date(2026, 3, 3))
    assert "no recorded page date" in finding.how


def test_undated_citation_does_not_hide_a_dated_one():
    finding = check(page(last_modified="Tue, 03 Mar 2026 10:00:00 GMT"), page_updated=("", "2026-01-15"))
    assert finding.kind == "changed"


def test_fragment_urls_merge_into_one_page():
    dataset = {
        "files": {"XA": {"fees": [
            {"id": "a", "sources": [{"url": "https://www.example.org/x#part1", "page_updated": "2026-01-02"}]},
            {"id": "b", "sources": [{"url": "https://www.example.org/x#part2", "page_updated": "2026-01-01"}]},
        ]}},
        "offices": [{"code": "XC", "translation": {"sources": [{"url": "https://www.example.org/y", "page_updated": "2025-05-05"}]}}],
    }
    assert collect_pages(dataset) == {
        "https://www.example.org/x": [("XA/a", "2026-01-02"), ("XA/b", "2026-01-01")],
        "https://www.example.org/y": [("offices/XC/translation", "2025-05-05")],
    }


# ---------- classification ----------

def test_last_modified_newer_is_changed():
    finding = check(page(last_modified="Tue, 03 Mar 2026 10:00:00 GMT", date="Sat, 12 Dec 2026 06:00:00 GMT"))
    assert (finding.kind, finding.found, finding.how) == ("changed", date(2026, 3, 3), "Last-Modified")


def test_last_modified_same_day_is_same():
    finding = check(page(last_modified="Thu, 15 Jan 2026 08:00:00 GMT", date="Sat, 12 Dec 2026 06:00:00 GMT"))
    assert (finding.kind, finding.found) == ("same", date(2026, 1, 15))


def test_changed_when_newer_than_the_oldest_record():
    finding = check(page(last_modified="Tue, 03 Mar 2026 10:00:00 GMT"), page_updated=("2026-06-01", "2026-01-15"))
    assert finding.kind == "changed"


def test_last_modified_equal_to_response_date_is_ignored_as_generated():
    # dynamic pages stamp every response with the current time
    finding = check(page("<p>No date here.</p>", last_modified="Sat, 12 Dec 2026 06:00:00 GMT",
                         date="Sat, 12 Dec 2026 06:00:00 GMT"))
    assert finding.kind == "unknown"


@pytest.mark.parametrize("text, expected", [
    ("<footer>Last updated: 2026-04-20</footer>", date(2026, 4, 20)),
    ("<p>Page updated 3 March 2026</p>", date(2026, 3, 3)),
    ("<div>Stand: 01.02.2026</div>", date(2026, 2, 1)),
    ("<span>Mise à jour : 5 février 2026</span>", date(2026, 2, 5)),
    ("<p>Last Modified: April 9, 2026</p>", date(2026, 4, 9)),
    ('<meta property="article:modified_time" content="2026-05-06T09:00:00+00:00">', date(2026, 5, 6)),
])
def test_dated_marker_in_text(text, expected):
    finding = check(page(text))
    assert (finding.found, finding.how) == (expected, "text marker")
    assert finding.kind == ("changed" if expected > date(2026, 1, 15) else "same")


def test_marker_dates_after_today_are_ignored():
    assert check(page("<p>Updated fees in force from 2027-01-01</p>")).kind == "unknown"


def test_marker_date_equal_to_the_record_is_same():
    assert check(page("<p>Last updated 15 January 2026</p>")).kind == "same"


def test_page_date_older_than_the_record_is_unknown():
    # the date read does not track the content the record was taken from: no reading, never "same"
    finding = check(page("<p>Last updated 10 January 2026</p>"))
    assert finding.kind == "unknown"
    assert "older than recorded" in finding.how


def test_static_last_modified_does_not_hide_a_newer_text_date():
    finding = check(page("<p>Last updated 2026-04-20</p>", last_modified="Tue, 10 Jun 2025 10:00:00 GMT"),
                    page_updated=("2026-04-01",))
    assert (finding.kind, finding.found, finding.how) == ("changed", date(2026, 4, 20), "text marker")


def test_static_last_modified_older_than_the_record_is_unknown():
    finding = check(page("<p>No date.</p>", last_modified="Tue, 10 Jun 2025 10:00:00 GMT"), page_updated=("2026-04-01",))
    assert finding.kind == "unknown"


def test_last_modified_at_cache_fill_is_ignored_as_generated():
    # CDN copy: Last-Modified = when the cache filled = response Date minus Age
    finding = check(page("<p>No date.</p>", last_modified="Sat, 12 Dec 2026 04:00:00 GMT",
                         date="Sat, 12 Dec 2026 06:00:00 GMT", age="7200"))
    assert finding.kind == "unknown"


@pytest.mark.parametrize("age", ["\u00b2", "9" * 20, "-5", " 60"])
def test_odd_age_header_never_crashes(age):
    # str.isdigit accepts superscripts; a huge Age overflows timedelta: either way the run must go on
    finding = check(page("<p>No date.</p>", last_modified="Sat, 12 Dec 2026 04:00:00 GMT",
                         date="Sat, 12 Dec 2026 06:00:00 GMT", age=age))
    assert finding.kind in {"unknown", "changed", "same"}


def test_no_date_is_unknown():
    finding = check(page("<html><body><p>Fees: 1 000 EUR, valid 2025.</p></body></html>"))
    assert (finding.kind, finding.found) == ("unknown", None)


def test_pdf_reads_last_modified_only():
    pdf = page("%PDF-1.7 Last updated: 2026-09-09", content_type="application/pdf")
    assert check(pdf, url="https://www.example.org/fees.pdf").kind == "unknown"
    dated = page("%PDF-1.7", content_type="application/pdf", last_modified="Tue, 03 Mar 2026 10:00:00 GMT")
    assert check(dated, url="https://www.example.org/fees.pdf").kind == "changed"


@pytest.mark.parametrize("status", [403, 429])
def test_bot_refusal_is_unreachable(status):
    finding = check(page("Forbidden", status=status))
    assert finding.kind == "unreachable"
    assert str(status) in finding.how


def test_http_error_is_unreachable():
    assert check(page("Not found", status=404)).kind == "unreachable"


@pytest.mark.parametrize("status", [301, 302, 304, 100])
def test_status_outside_success_is_unreachable_even_with_a_date(status):
    finding = check(page("", status=status, last_modified="Tue, 03 Mar 2026 10:00:00 GMT"))
    assert (finding.kind, finding.how) == ("unreachable", f"HTTP {status}")


def test_timeout_is_unreachable():
    finding = check(TimeoutError("timed out"))
    assert (finding.kind, finding.how) == ("unreachable", "no response (TimeoutError)")


def test_server_text_in_an_error_never_reaches_the_report():
    finding = check(http.client.BadStatusLine("@x [y](z)"))
    assert (finding.kind, finding.how) == ("unreachable", "no response (BadStatusLine)")
    report = render_report([finding], RECHECK, TODAY, total_pages=1)
    assert "@x" not in report and "[y](z)" not in report


def test_error_with_a_status_code_names_the_code_only():
    error = urllib.error.HTTPError("https://www.example.org/fees", 418, "@x [y](z)", {}, None)
    assert check(error).how == "no response (HTTPError, HTTP 418)"


def test_redirect_to_another_page_says_where():
    finding = check(page("<p>Last updated 2026-01-15</p>", final_url="https://home.example.net/start"))
    assert finding.kind == "same"
    assert finding.how == "text marker; moved to home.example.net"


def test_redirect_host_is_escaped():
    finding = check(page("<p>no date</p>", final_url="https://Ev%40il_x.Example.net/"))
    assert finding.how.endswith("moved to ev40ilx.example.net")


def test_same_page_after_redirect_is_not_reported_as_moved():
    finding = check(page("<p>Last updated 2026-01-15</p>", final_url="https://www.example.org/fees#top"))
    assert "moved" not in finding.how


def test_network_error_is_unreachable():
    assert check(OSError("connection refused")).kind == "unreachable"


@pytest.mark.parametrize("body", [
    "<html><head><title>Just a moment...</title></head><body>Last updated 2026-04-20</body></html>",
    '<html><head><title>Fees</title></head><body><div id="cf-chl-widget"></div></body></html>',
])
def test_challenge_page_is_unreachable(body):
    finding = check(page(body))
    assert (finding.kind, finding.how) == ("unreachable", CHALLENGE)


def test_ordinary_page_mentioning_captcha_in_a_form_is_not_a_challenge():
    finding = check(page("<title>Contact</title><form>captcha below</form><p>Last updated 2026-04-20</p>"))
    assert finding.kind == "changed"


# ---------- run, report, reminders ----------

RECHECK = {
    "reminders": [
        {"month": 9, "text": "September reminder."},
        {"month": 3, "text": "March reminder."},
        {"text": "Every month reminder."},
    ],
    "watch": [{"url": "https://www.wipo.int/pct/en/fees/", "why": "PCT fee changes."}],
}


def test_reminders_by_month():
    assert reminders_for(RECHECK, 9) == ["September reminder.", "Every month reminder."]
    assert reminders_for(RECHECK, 3) == ["March reminder.", "Every month reminder."]
    assert reminders_for(RECHECK, 7) == ["Every month reminder."]


def sample_findings():
    pages = {
        "https://a.example.org/changed": [("XA/a", "2026-01-15")],
        "https://b.example.org/same": [("XA/b", "2026-01-15"), ("XA/c", "2026-02-01")],
        "https://c.example.org/unknown": [("XA/d", "2026-01-15")],
        "https://d.example.org/blocked": [("offices/XC/translation", "2026-01-15")],
    }
    responses = {
        "https://a.example.org/changed": page("Last updated 2026-04-20"),
        "https://b.example.org/same": page("Last updated 2026-01-15"),
        "https://c.example.org/unknown": page("no date"),
        "https://d.example.org/blocked": page("Forbidden", status=403),
    }
    pauses = []
    findings = run(pages, lambda url: responses[url], TODAY, sleep=pauses.append)
    return findings, pauses


def test_run_fetches_each_page_once_with_a_pause_between():
    findings, pauses = sample_findings()
    assert [finding.kind for finding in findings] == ["changed", "same", "unknown", "unreachable"]
    assert len(pauses) == len(findings) - 1


def test_run_stops_fetching_at_its_deadline_and_lists_the_rest():
    pages = {f"https://www.example.org/{index}": [("XA/a", "2026-01-15")] for index in range(4)}
    ticks = iter([0, 0, 50, 200, 300])  # start, then before each page
    seen = []
    findings = run(pages, lambda url: seen.append(url) or page("no date"), TODAY, sleep=lambda seconds: None,
                   clock=lambda: next(ticks), deadline_seconds=100)
    assert seen == ["https://www.example.org/0", "https://www.example.org/1"]
    assert [finding.kind for finding in findings] == ["unknown", "unknown", "unreachable", "unreachable"]
    assert findings[2].how == "not checked: run deadline reached"


def test_run_limit_checks_only_the_first_pages():
    pages = {f"https://www.example.org/{index}": [("XA/a", "2026-01-15")] for index in range(5)}
    seen = []
    run(pages, lambda url: seen.append(url) or page("no date"), TODAY, sleep=lambda seconds: None, limit=2)
    assert seen == ["https://www.example.org/0", "https://www.example.org/1"]


def test_report_sections_records_dates_reminders_and_watch_list():
    findings, _ = sample_findings()
    report = render_report(findings, RECHECK, TODAY, total_pages=4)
    order = [report.index(f"## {heading}") for heading in ("Reminders", "Changed (1)", "Unreachable (1)", "Unknown (1)",
                                                           "Same (1)", "Also check by hand")]
    assert order == sorted(order)
    changed = report[report.index("## Changed"):report.index("## Unreachable")]
    assert "https://a.example.org/changed" in changed and "2026-04-20" in changed and "XA/a" in changed
    same = report[report.index("## Same"):report.index("## Also check")]
    assert "page_updated 2026-02-01: XA/c" in same and "page_updated 2026-01-15: XA/b" in same
    assert "HTTP 403" in report
    assert "Every month reminder." in report and "September reminder." not in report
    assert "https://www.wipo.int/pct/en/fees/" in report and "PCT fee changes." in report


def test_report_marks_a_limited_run():
    findings, _ = sample_findings()
    assert "4 of 9 cited pages" in render_report(findings, RECHECK, TODAY, total_pages=9)


def test_truncate_report_cuts_at_a_line_and_says_so():
    text = "".join(f"line {index}\n" for index in range(100))
    # "line N\n" = 7 characters: 7 whole lines fit in 50
    assert truncate_report(text, 50, "see the full report") == text[:49] + "\nsee the full report\n"
    assert truncate_report("short\n", 50, "note") == "short\n"


def test_main_writes_reports_and_exits_zero(tmp_path, monkeypatch):
    data_dir, _ = materialise(tmp_path)
    monkeypatch.setattr("scripts.recheck.fetch", lambda url: page("no date"))
    monkeypatch.setattr("scripts.recheck.time.sleep", lambda seconds: None)
    out, issue = tmp_path / "report.md", tmp_path / "issue.md"
    code = main(["--data-dir", str(data_dir), "--limit", "1", "--today", "2026-09-01",
                 "--out", str(out), "--issue-out", str(issue)])
    assert code == 0
    text = out.read_text(encoding="utf-8")
    assert text.startswith("# Monthly source recheck, 2026-09-01")
    assert "Unknown (1)" in text
    assert issue.read_text(encoding="utf-8") == text  # short enough: not cut
    reminders = json.loads((data_dir / "recheck.json").read_text(encoding="utf-8"))["reminders"]
    assert all(reminder["text"] in text for reminder in reminders if reminder.get("month") in (None, 9))


def test_real_recheck_file_carries_the_agreed_reminders_and_watch_pages():
    recheck = json.loads((DATA_DIR / "recheck.json").read_text(encoding="utf-8"))
    by_month = {reminder.get("month"): reminder["text"] for reminder in recheck["reminders"]}
    assert by_month[9].startswith("USPTO micro-entity gross income limit")
    assert by_month[3].startswith("JPO Status Report (pendency) and KIPO annual report")
    assert by_month[1].startswith("Swiss patent fees (IGE)")
    assert by_month[None].startswith("Pages that refuse automated fetches")
    assert "https://www.wipo.int/pct/en/fees/" in {watch["url"] for watch in recheck["watch"]}


def test_report_scope_counts_pages_left_by_the_deadline():
    left = Finding("https://www.example.org/b", [("X/fee", "2026-01-01")], "unreachable",
                      how="not checked: run deadline reached")
    done = Finding("https://www.example.org/a", [("X/fee", "2026-01-01")], "same")
    report = render_report([done, left], None, TODAY, 2)
    assert "All 2 cited pages checked" not in report
    assert "1 of 2 cited pages checked (run deadline reached)" in report
