"""Copy data/ to site/data/ exactly (stale files removed) and write site/data/index.json.

index.json = sorted list of the copied files' paths relative to site/data, forward slashes. Run by `npm run build`.
"""

import json
import shutil
import sys
from pathlib import Path

INDEX_NAME = "index.json"
REPO = Path(__file__).resolve().parents[1]


def copy_data(source: Path, destination: Path) -> list[str]:
    files = sorted(path.relative_to(source).as_posix() for path in source.rglob("*") if path.is_file())
    if INDEX_NAME in files:
        # the generated index would overwrite it
        raise ValueError(f"{source / INDEX_NAME}: name reserved for the generated index")
    if destination.exists():
        shutil.rmtree(destination)
    shutil.copytree(source, destination)
    (destination / INDEX_NAME).write_text(json.dumps(files, indent=2) + "\n", encoding="utf-8")
    return files


def main() -> int:
    copied = copy_data(REPO / "data", REPO / "site" / "data")
    print(f"copied {len(copied)} data file(s) to site/data")
    return 0


if __name__ == "__main__":
    sys.exit(main())
