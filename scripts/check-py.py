#!/usr/bin/env python3
"""Parse all Python sources without importing them or needing runtime dependencies."""
from __future__ import annotations

import ast
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_PARTS = {"node_modules", ".next", ".git", "__pycache__", "out", "target"}


def iter_python_files():
    for path in ROOT.rglob("*.py"):
        if any(part in SKIP_PARTS or part.startswith(".tmp-") for part in path.parts):
            continue
        yield path


def main() -> int:
    files = sorted(iter_python_files())
    failed = 0
    for path in files:
        try:
            ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        except SyntaxError as exc:
            failed += 1
            print(f"[check:py] FAIL {path.relative_to(ROOT)}: {exc}", file=sys.stderr)
        else:
            print(f"[check:py] ok {path.relative_to(ROOT)}")
    if failed:
        print(f"[check:py] {failed} file(s) failed", file=sys.stderr)
        return 1
    print(f"[check:py] PASS: {len(files)} file(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
