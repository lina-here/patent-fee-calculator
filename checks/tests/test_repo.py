"""Repository hygiene and the data copy step of `npm run build`."""

import json
import re
import subprocess
from pathlib import Path

import pytest

from scripts.copy_data import INDEX_NAME, copy_data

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


def tree(root: Path) -> dict[str, bytes]:
    return {path.relative_to(root).as_posix(): path.read_bytes() for path in sorted(root.rglob("*")) if path.is_file()}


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


def test_copy_data_output_equals_data_folder(tmp_path):
    destination = tmp_path / "out"
    copied = copy_data(REPO / "data", destination)
    expected = tree(REPO / "data")
    output = tree(destination)
    index = json.loads(output.pop(INDEX_NAME))
    assert output == expected
    assert copied == index == sorted(expected)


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
    assert sorted(tree(destination)) == [INDEX_NAME, "offices.json", "offices/ep.json"]
    assert not (destination / "old").exists()
    assert json.loads((destination / INDEX_NAME).read_text()) == copied


def test_copy_data_refuses_a_source_file_named_like_the_index(tmp_path):
    source = tmp_path / "data"
    source.mkdir()
    (source / INDEX_NAME).write_text("[]\n")
    with pytest.raises(ValueError):
        copy_data(source, tmp_path / "out")


@pytest.mark.parametrize("workflow", sorted((REPO / ".github" / "workflows").glob("*.yml")), ids=lambda path: path.name)
def test_workflow_pins_actions_and_grants_nothing_at_top(workflow):
    text = workflow.read_text()
    uses_lines = [line for line in text.splitlines() if re.match(r"^\s*(?:-\s*)?uses:", line)]
    assert uses_lines
    assert [line for line in uses_lines if not SHA_PIN.match(line)] == []
    assert re.search(r"^permissions: \{\}\s*$", text, re.MULTILINE)
