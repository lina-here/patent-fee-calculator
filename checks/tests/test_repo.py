"""Repository hygiene and the data copy step of `npm run build`."""

import json
import re
import subprocess
from pathlib import Path

import pytest

from scripts.copy_data import BUNDLE_NAME, INDEX_NAME, copy_data

REPO = Path(__file__).resolve().parents[2]
SHA_PIN = re.compile(r"^\s*(?:-\s*)?uses:\s*[^@\s]+@[0-9a-f]{40}(?:\s|$)")


def git(*arguments: str) -> str:
    return subprocess.run(["git", *arguments], cwd=REPO, check=True, capture_output=True, text=True).stdout


def git_path(name: str) -> Path:
    # worktree-safe location inside the git directory
    return (REPO / git("rev-parse", "--git-path", name).strip()).resolve()


def publishable_files() -> list[Path]:
    # tracked + untracked-not-ignored: everything a commit could carry, so a new file is checked before its first commit
    names = git("ls-files", "--cached", "--others", "--exclude-standard", "-z").split("\0")
    return [REPO / name for name in names if name and (REPO / name).is_file()]


def tree(root: Path, pattern: str = "*") -> dict[str, bytes]:
    return {path.relative_to(root).as_posix(): path.read_bytes() for path in sorted(root.rglob(pattern)) if path.is_file()}


def test_no_publishable_file_contains_a_forbidden_string():
    forbidden_list = git_path("info/forbidden.txt")
    if not forbidden_list.exists():
        pytest.skip("no local forbidden-strings list")
    needles = [line.strip() for line in forbidden_list.read_text().splitlines() if line.strip()]
    hits = [
        f"{path.relative_to(REPO).as_posix()} (line {index + 1} of the list)"
        for path in publishable_files()
        for index, needle in enumerate(needles)
        if needle.encode() in path.read_bytes()
    ]
    assert hits == []


PLAN_STEP = re.compile(rb"\btask \d+", re.IGNORECASE)  # plan step numbers: private planning, not product text


def test_no_publishable_file_names_a_plan_step():
    hits = [path.relative_to(REPO).as_posix() for path in publishable_files() if PLAN_STEP.search(path.read_bytes())]
    assert hits == []


def test_gitignore_names_no_internal_tooling():
    gitignore = (REPO / ".gitignore").read_text().lower()
    exclude = git_path("info/exclude")
    local_only = [".internal", "claude"]
    if exclude.exists():
        local_only += [
            line.strip().strip("/").lower()
            for line in exclude.read_text().splitlines()
            if line.strip() and not line.startswith("#")
        ]
    assert [name for name in local_only if name in gitignore] == []


def test_copy_data_output_equals_data_folder_json(tmp_path):
    destination = tmp_path / "out"
    copied = copy_data(REPO / "data", destination)
    expected = tree(REPO / "data", "*.json")
    output = tree(destination)
    index = json.loads(output.pop(INDEX_NAME))
    bundle = json.loads(output.pop(BUNDLE_NAME))
    assert output == expected
    assert copied == sorted(expected)
    assert index == sorted([*expected, BUNDLE_NAME])
    assert bundle == {name: json.loads(text) for name, text in expected.items() if name.startswith(("fees/", "attorney/"))}


def test_committed_site_data_matches_a_fresh_copy(tmp_path):
    copy_data(REPO / "data", tmp_path / "out")
    assert tree(REPO / "site" / "data") == tree(tmp_path / "out")


def test_copy_data_removes_stale_files(tmp_path):
    source = tmp_path / "data"
    (source / "offices").mkdir(parents=True)
    (source / "offices.json").write_text("[]\n")
    (source / "offices" / "ep.json").write_text("{}\n")
    destination = tmp_path / "site_data"
    (destination / "old").mkdir(parents=True)
    (destination / "old" / "gone.json").write_text("stale\n")
    (destination / "stale.json").write_text("stale\n")

    copied = copy_data(source, destination)

    assert copied == ["offices.json", "offices/ep.json"]
    assert sorted(tree(destination)) == [BUNDLE_NAME, INDEX_NAME, "offices.json", "offices/ep.json"]
    assert not (destination / "old").exists()
    assert json.loads((destination / INDEX_NAME).read_text()) == [BUNDLE_NAME, *copied]


def test_copy_data_copies_only_json(tmp_path):
    source = tmp_path / "data"
    (source / "fees").mkdir(parents=True)
    (source / "offices.json").write_text("[]\n")
    (source / "schema.md").write_text("# notes\n")
    (source / "fees" / "README.txt").write_text("notes\n")
    destination = tmp_path / "out"
    assert copy_data(source, destination) == ["offices.json"]
    assert sorted(tree(destination)) == [BUNDLE_NAME, INDEX_NAME, "offices.json"]


@pytest.mark.parametrize("name", [INDEX_NAME, BUNDLE_NAME])
def test_copy_data_refuses_a_source_file_named_like_a_generated_one(tmp_path, name):
    source = tmp_path / "data"
    source.mkdir()
    (source / name).write_text("[]\n")
    with pytest.raises(ValueError):
        copy_data(source, tmp_path / "out")


@pytest.mark.parametrize("workflow", sorted((REPO / ".github" / "workflows").glob("*.yml")), ids=lambda path: path.name)
def test_workflow_pins_actions_and_grants_nothing_at_top(workflow):
    text = workflow.read_text()
    uses_lines = [line for line in text.splitlines() if re.match(r"^\s*(?:-\s*)?uses:", line)]
    assert uses_lines
    assert [line for line in uses_lines if not SHA_PIN.match(line)] == []
    assert re.search(r"^permissions: \{\}\s*$", text, re.MULTILINE)


WORKFLOWS = sorted((REPO / ".github" / "workflows").glob("*.yml"))


def workflow_jobs(text: str) -> dict[str, str]:
    """Job name -> its block of text (lines under `jobs:` indented two spaces start a job)."""
    lines = text.splitlines()
    start = next(index for index, line in enumerate(lines) if line.rstrip() == "jobs:")
    jobs: dict[str, list[str]] = {}
    current = None
    for line in lines[start + 1:]:
        if line and not line.startswith(" ") and not line.startswith("#"):
            break  # next top-level key
        match = re.match(r"^  ([A-Za-z0-9_-]+):\s*$", line)
        if match:
            current = match.group(1)
            jobs[current] = []
        elif current:
            jobs[current].append(line)
    return {name: "\n".join(block) for name, block in jobs.items()}


def run_scripts(text: str) -> list[str]:
    """Text of every `run:` step: the inline value, or the indented block under `run: |`."""
    lines = text.splitlines()
    scripts = []
    for index, line in enumerate(lines):
        match = re.match(r"^(\s*)(?:-\s*)?run:\s*(.*)$", line)
        if not match:
            continue
        if match.group(2) not in ("|", ">", "|-", ">-"):
            scripts.append(match.group(2))
            continue
        indent = len(match.group(1))
        block = []
        for following in lines[index + 1:]:
            if following.strip() and len(following) - len(following.lstrip()) <= indent:
                break
            block.append(following)
        scripts.append("\n".join(block))
    return scripts


@pytest.mark.parametrize("workflow", WORKFLOWS, ids=lambda path: path.name)
def test_workflow_every_job_declares_its_permissions(workflow):
    jobs = workflow_jobs(workflow.read_text())
    assert jobs
    assert [name for name, block in jobs.items() if not re.search(r"^    permissions:", block, re.MULTILINE)] == []


@pytest.mark.parametrize("workflow", WORKFLOWS, ids=lambda path: path.name)
def test_workflow_avoids_pull_request_target_and_secrets_beyond_the_job_token(workflow):
    text = workflow.read_text()
    assert "pull_request_target" not in text
    assert [name for name in re.findall(r"secrets\.([A-Za-z0-9_]+)", text) if name != "GITHUB_TOKEN"] == []


@pytest.mark.parametrize("workflow", WORKFLOWS, ids=lambda path: path.name)
def test_workflow_run_steps_interpolate_no_expressions(workflow):
    # values reach shell through env:, never pasted into the script text
    assert [script for script in run_scripts(workflow.read_text()) if "${{" in script] == []


@pytest.mark.parametrize("workflow", WORKFLOWS, ids=lambda path: path.name)
def test_workflow_checkouts_keep_no_credentials(workflow):
    lines = workflow.read_text().splitlines()
    checkouts = [index for index, line in enumerate(lines) if re.search(r"uses:\s*actions/checkout@", line)]
    assert [index for index in checkouts
            if not any("persist-credentials: false" in line for line in lines[index + 1:index + 4])] == []


def test_recheck_and_rates_workflows_exist_with_their_triggers():
    recheck = (REPO / ".github" / "workflows" / "recheck.yml").read_text()
    assert re.search(r'cron:\s*"0 6 1 \* \*"', recheck) and "workflow_dispatch:" in recheck
    assert "Monthly source recheck" in recheck and "scripts/recheck.py" in recheck
    recheck_jobs = workflow_jobs(recheck)
    assert any("issues: write" in block and "contents: read" in block for block in recheck_jobs.values())
    rates = (REPO / ".github" / "workflows" / "rates.yml").read_text()
    assert "workflow_dispatch:" in rates and "scripts/fetch_rates.py" in rates and "rates/" in rates
    assert any("contents: write" in block and "pull-requests: write" in block for block in workflow_jobs(rates).values())


def test_workflow_parsers_on_a_sample():
    sample = (
        "on: push\npermissions: {}\njobs:\n  first:\n    permissions:\n      contents: read\n    steps:\n"
        "      - run: echo one\n      - run: |\n          echo two\n          echo three\n  second:\n"
        "    steps:\n      - run: echo four\n"
    )
    assert sorted(workflow_jobs(sample)) == ["first", "second"]
    assert "permissions:" in workflow_jobs(sample)["first"]
    assert [script.strip() for script in run_scripts(sample)] == ["echo one", "echo two\n          echo three",
                                                                  "echo four"]


@pytest.mark.parametrize("name", ["recheck.yml", "rates.yml"])
def test_scheduled_workflows_bound_their_time_and_runs(name):
    text = (REPO / ".github" / "workflows" / name).read_text()
    assert re.search(r"^concurrency:", text, re.MULTILINE)
    jobs = workflow_jobs(text)
    assert [job for job, block in jobs.items() if not re.search(r"^    timeout-minutes: \d+", block, re.MULTILINE)] == []


def test_recheck_issue_is_found_by_its_author_not_by_title_alone():
    text = (REPO / ".github" / "workflows" / "recheck.yml").read_text()
    assert '--author "app/github-actions"' in text


def test_rates_workflow_creates_the_pull_request_when_the_branch_exists_without_one():
    text = (REPO / ".github" / "workflows" / "rates.yml").read_text()
    assert 'gh pr list --head "$branch" --state all' in text
    assert "its pull request was opened by an earlier run" not in text
