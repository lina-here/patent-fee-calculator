"""Copy data/**/*.json to site/data/ (stale files removed; other files, e.g. schema.md, stay out) and write
site/data/index.json and bundle.json.

index.json = sorted list of the copied files' paths and bundle.json, relative to site/data, forward slashes.
bundle.json = {path: content} of every fee and attorney file, so the site loads them in one request. Run by `npm run build`.
"""

import json
import shutil
import sys
from pathlib import Path

INDEX_NAME = "index.json"
BUNDLE_NAME = "bundle.json"
BUNDLED = ("fees/", "attorney/")  # one request for the site; rates.json stays alone (updated by its own workflow)
REPO = Path(__file__).resolve().parents[1]


def copy_data(source: Path, destination: Path) -> list[str]:
    files = sorted(path.relative_to(source).as_posix() for path in source.rglob("*.json") if path.is_file())
    for reserved in (INDEX_NAME, BUNDLE_NAME):
        if reserved in files:  # the generated file would overwrite it
            raise ValueError(f"{source / reserved}: name reserved for a generated file")
    if destination.exists():
        shutil.rmtree(destination)
    for name in files:
        (destination / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / name, destination / name)
    bundle = {name: json.loads((source / name).read_text(encoding="utf-8")) for name in files if name.startswith(BUNDLED)}
    text = json.dumps(bundle, ensure_ascii=False, separators=(",", ":"))
    (destination / BUNDLE_NAME).write_text(text + "\n", encoding="utf-8")
    listed = sorted([*files, BUNDLE_NAME])
    (destination / INDEX_NAME).write_text(json.dumps(listed, indent=2) + "\n", encoding="utf-8")
    return files


def main() -> int:
    copied = copy_data(REPO / "data", REPO / "site" / "data")
    print(f"copied {len(copied)} data file(s) to site/data")
    return 0


if __name__ == "__main__":
    sys.exit(main())
