"""Find private data and internal files before publishing the project."""

import argparse
import os
import re
from dataclasses import dataclass
from pathlib import Path, PurePosixPath


IGNORED_DIRECTORIES = {
    "node_modules", ".venv", "dist", "release", ".git", "__pycache__", ".pytest_cache",
}
INTERNAL_DIRECTORIES = {"backlog", "agent-runs", "audits"}
INTERNAL_DOC_DIRECTORIES = {"source", "posts"}
INTERNAL_FILES = {
    "hackathon.md", "plan.md", "community-log.md", "hosting-probe.md",
    "perf-log.md", "playtest-log.md", "test-matrix.md",
}
ALLOWED_EMAIL_DOMAINS = {
    "users.noreply.github.com", "example.com", "example.org", "example.net",
}

EMAIL_LOCAL = r"\w.!#$%&'*+/=?^`{|}~-"
EMAIL = re.compile(
    rf"(?<![{EMAIL_LOCAL}])[{EMAIL_LOCAL}]+@"
    r"(?P<domain>(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})(?![\w-])",
    re.IGNORECASE,
)
HOME_PATH = re.compile(
    r"(?<![\w./\\-])(?:/(?:Users|home)/[\w.-]+|/root/[\w.-]+"
    r"|[a-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+[\w.-]+)",
    re.IGNORECASE,
)
TOKEN = re.compile(r"(?<![\w-])(?:ghp_|github_pat_|sk-)[a-zA-Z0-9_-]+")
PEM_KEY = re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----")
CONTENT_PATTERNS = {
    "home-path": HOME_PATH,
    "token": TOKEN,
    "private-key": PEM_KEY,
}


@dataclass(frozen=True)
class Violation:
    path: str
    line: int
    rule: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}: {self.rule}"


def is_internal_path(path: str, *, directory: bool) -> bool:
    parts = PurePosixPath(path.casefold()).parts
    directories = parts if directory else parts[:-1]
    if INTERNAL_DIRECTORIES.intersection(directories):
        return True
    if any(parent == "docs" and child in INTERNAL_DOC_DIRECTORIES
           for parent, child in zip(directories, directories[1:])):
        return True
    return not directory and (parts[-1] in INTERNAL_FILES or parts[-1].startswith("deep-research-report"))


def check_text(path: str, text: str) -> list[Violation]:
    violations = []
    for number, line in enumerate(text.splitlines(), start=1):
        if any(match["domain"].casefold() not in ALLOWED_EMAIL_DOMAINS for match in EMAIL.finditer(line)):
            violations.append(Violation(path, number, "email"))
        for rule, pattern in CONTENT_PATTERNS.items():
            if pattern.search(line):
                violations.append(Violation(path, number, rule))
    return violations


def check_project(root: Path) -> list[Violation]:
    violations = []

    def report_read_error(error: OSError) -> None:
        location = Path(error.filename).relative_to(root).as_posix() if error.filename else "."
        violations.append(Violation(location, 1, "read-error"))

    for folder, directories, files in os.walk(root, onerror=report_read_error):
        current = Path(folder)
        allowed_directories = []
        for name in sorted(directories):
            if name.casefold() in IGNORED_DIRECTORIES:
                continue
            path = current / name
            relative = path.relative_to(root).as_posix()
            if is_internal_path(relative, directory=True):
                violations.append(Violation(relative, 1, "internal-path"))
            elif path.is_symlink():
                files.append(name)
            else:
                allowed_directories.append(name)
        directories[:] = allowed_directories

        for name in sorted(files):
            path = current / name
            relative = path.relative_to(root).as_posix()
            if is_internal_path(relative, directory=False):
                violations.append(Violation(relative, 1, "internal-path"))
            try:
                if path.is_symlink():
                    content = os.readlink(path)
                elif path.is_file():
                    data = path.read_bytes()
                    encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
                    content = data.decode(encoding, errors="replace")
                else:
                    continue
            except OSError:
                violations.append(Violation(relative, 1, "read-error"))
                continue
            violations.extend(check_text(relative, content))
    return violations


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", type=Path, default=Path(__file__).resolve().parents[1])
    violations = check_project(parser.parse_args().root)
    for violation in violations:
        print(violation)
    return int(bool(violations))


if __name__ == "__main__":
    raise SystemExit(main())
