"""The path guard blocks real-data paths and lets ordinary source through."""

from __future__ import annotations

import importlib.util
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("guard_paths", ROOT / "scripts" / "guard_paths.py")
assert _spec is not None and _spec.loader is not None
guard = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(guard)

PATTERNS = guard.load_patterns()


@pytest.mark.parametrize(
    "path",
    [
        "private/denylist.txt",
        "docs/private/notes.txt",
        "data/orbit.sqlite",
        "server/x.db",
        "docs/order.pdf",
        "docs/Order Confirmation.EML",
        "web/public/receipt-june.png",
        "docs/PXL_20260101_101010.jpg",
        "docs\\IMG_1234.JPG",
        "secrets/vapid.txt",
        "deploy/target.local.env",
        ".env",
        ".env.local",
        "backups/db.restic",
    ],
)
def test_blocks(path: str) -> None:
    assert guard.is_blocked(path, PATTERNS)


@pytest.mark.parametrize(
    "path",
    [
        ".env.example",
        "README.md",
        "server/src/db/schema.ts",
        "server/src/data/x.ts",
        "web/public/icon-192.png",
        "web/src/receipt-form.tsx",
    ],
)
def test_allows(path: str) -> None:
    assert not guard.is_blocked(path, PATTERNS)


def test_todays_tracked_tree_passes() -> None:
    listing = subprocess.run(
        ["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", check=True
    )
    tracked = [name for name in listing.stdout.splitlines() if name]
    assert tracked
    assert [name for name in tracked if guard.is_blocked(name, PATTERNS)] == []


def test_main_reports_offenders(capsys: pytest.CaptureFixture[str]) -> None:
    assert guard.main(["README.md"]) == 0
    assert guard.main(["README.md", "private/a.md"]) == 1
    assert "private/a.md" in capsys.readouterr().out
