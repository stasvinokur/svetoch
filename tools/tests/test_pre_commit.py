import os
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

import pytest


@pytest.fixture
def hook_repo(tmp_path):
    subprocess.run(["git", "init", "-q"], cwd=tmp_path, check=True)
    tools = tmp_path / "svetoch" / "tools"
    (tools / "hooks").mkdir(parents=True)
    source = Path(__file__).resolve().parents[1]
    for file in ("privacy_check.py", "check_boundaries.py", "hooks/pre-commit"):
        shutil.copyfile(source / file, tools / file)

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    # Run the real Python checks with the test interpreter and skip project typecheck in the fixture.
    uv = bin_dir / "uv"
    uv.write_text(f'#!/bin/sh\n[ "$1 $2" = "run --frozen" ] || exit 2\nshift 2\nexec {shlex.quote(sys.executable)} "$@"\n')
    uv.chmod(0o755)
    pnpm = bin_dir / "pnpm"
    pnpm.write_text('#!/bin/sh\n[ "$1" = typecheck ]\n')
    pnpm.chmod(0o755)
    return tmp_path, {**os.environ, "PATH": str(bin_dir) + os.pathsep + os.environ["PATH"]}


@pytest.mark.parametrize("private_in_index", [True, False])
def test_hook_checks_staged_content_only(hook_repo, private_in_index):
    root, env = hook_repo
    path = root / "svetoch" / "staged notes.txt"
    private = "contact: fixture" + "@" + "example.com\n"
    clean = "Public notes\n"
    path.write_text(private if private_in_index else clean, encoding="utf-8")
    subprocess.run(["git", "add", "--", path.relative_to(root)], cwd=root, check=True)
    path.write_text(clean if private_in_index else private, encoding="utf-8")

    result = subprocess.run(
        ["sh", "svetoch/tools/hooks/pre-commit"], cwd=root, env=env, capture_output=True, text=True, check=False,
    )

    if private_in_index:
        assert result.returncode == 1
        assert result.stdout == "staged notes.txt:1: email\n"
        assert "privacy-check failed" in result.stderr
    else:
        assert result.returncode == 0, result.stderr
        assert result.stdout == ""
