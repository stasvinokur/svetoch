import subprocess
import sys
from pathlib import Path

import pytest

from tools import privacy_check


@pytest.mark.parametrize("relative", [
    "hackathon.md", "docs/deep-research-report-notes.md", "docs/PLAN.md",
    "community-log.md", "hosting-probe.md", "logs/perf-log.md", "playtest-log.md", "test-matrix.md",
])
def test_internal_file(tmp_path, relative):
    path = tmp_path / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("Internal notes", encoding="utf-8")
    assert privacy_check.check_project(tmp_path) == [privacy_check.Violation(relative, 1, "internal-path")]


@pytest.mark.parametrize("relative", ["backlog", "docs/source", "docs/posts", "notes/agent-runs", "audits"])
def test_internal_directory(tmp_path, relative):
    (tmp_path / relative).mkdir(parents=True)
    assert privacy_check.check_project(tmp_path) == [privacy_check.Violation(relative, 1, "internal-path")]


@pytest.mark.parametrize(("fragments", "rule"), [
    (("fixture+test", "@", "mail.invalid"), "email"),
    (("/", "Users", "/", "fixture-user", "/file"), "home-path"),
    (("/", "home", "/", "fixture-user", "/file"), "home-path"),
    (("C:", "\\", "Users", "\\", "Fixture User", "\\file"), "home-path"),
    (("D:", "\\\\", "Users", "\\\\", "fixture-user"), "home-path"),
    (("E:", "/", "Documents and Settings", "/", "fixture-user"), "home-path"),
    (("ghp", "_", "fixture012345"), "token"),
    (("github_pat", "_", "fixture012345"), "token"),
    (("sk", "-", "fixture012345"), "token"),
    (("-----", "BEGIN ", "PRIVATE KEY", "-----"), "private-key"),
    (("-----", "BEGIN ", "OPENSSH PRIVATE KEY", "-----"), "private-key"),
])
def test_private_data(tmp_path, fragments, rule):
    (tmp_path / "notes.txt").write_text("first line\n" + "".join(fragments) + "\n", encoding="utf-8")
    assert privacy_check.check_project(tmp_path) == [privacy_check.Violation("notes.txt", 2, rule)]


@pytest.mark.parametrize("domain", ["users.noreply.github.com", "example.com", "example.org", "example.net"])
def test_allowed_email(tmp_path, domain):
    (tmp_path / "metadata.txt").write_text("contact: fixture@" + domain.upper(), encoding="utf-8")
    assert privacy_check.check_project(tmp_path) == []


@pytest.mark.parametrize("directory", [
    "node_modules", ".venv", "dist", "release", ".git", "__pycache__", ".pytest_cache",
])
def test_excluded_directory(tmp_path, directory):
    path = tmp_path / "nested" / directory
    path.mkdir(parents=True)
    (path / "PLAN.md").write_text("fixture@" + "mail.invalid", encoding="utf-8")
    assert privacy_check.check_project(tmp_path) == []


def test_clean_project(tmp_path):
    (tmp_path / "README.md").write_text("Светоч\nSee docs/design-notes.md.\n", encoding="utf-8")
    (tmp_path / ".gitignore").write_text("__pycache__/\n", encoding="utf-8")
    (tmp_path / "config.json").write_text('{"asset": "data/home/example.png"}', encoding="utf-8")
    assert privacy_check.check_project(tmp_path) == []


def test_patterns_do_not_match_own_source():
    source = Path(privacy_check.__file__).read_text(encoding="utf-8")
    assert privacy_check.check_text("tools/privacy_check.py", source) == []


def test_cli_report(tmp_path):
    command = [sys.executable, privacy_check.__file__, str(tmp_path)]
    clean = subprocess.run(command, capture_output=True, text=True, check=True)
    assert clean.stdout == ""
    (tmp_path / "notes.txt").write_text("\nfixture@" + "mail.invalid", encoding="utf-8")
    invalid = subprocess.run(command, capture_output=True, text=True, check=False)
    assert invalid.returncode == 1
    assert invalid.stdout == "notes.txt:2: email\n"
