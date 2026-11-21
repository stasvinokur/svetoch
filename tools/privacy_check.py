"""Find private data and internal files before publishing the project."""

import argparse
import os
import re
import subprocess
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
SECRET_ASSIGNMENT = re.compile(
    r"""(?<![\w$-])(?P<key_quote>["']?)(?:token|secret|api_key|apikey|password|upload_token)
    (?P=key_quote)(?![\w$-])\s*(?::\s*(?:string|str)\s*=|[:=])\s*
    (?: (?P<value_quote>["'`])[A-Za-z0-9_-]{24,}(?P=value_quote)
      | [A-Za-z0-9_-]{24,}(?=[ \t]*(?:[,;}\]\#]|\r?$)) )""",
    re.VERBOSE | re.IGNORECASE | re.MULTILINE,
)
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
    parts = PurePosixPath(path).parts
    is_test = parts[:1] == ("tests",) or parts[:2] == ("tools", "tests")
    violations = []
    for number, line in enumerate(text.splitlines(), start=1):
        for match in EMAIL.finditer(line):
            domain = match["domain"].casefold()
            if domain == "users.noreply.github.com" or (is_test and re.fullmatch(r"example\.[a-z]{2,}", domain)):
                continue
            violations.append(Violation(path, number, "email"))
            break
        for rule, pattern in CONTENT_PATTERNS.items():
            if pattern.search(line):
                violations.append(Violation(path, number, rule))
    secret_lines = {text.count("\n", 0, match.start()) + 1 for match in SECRET_ASSIGNMENT.finditer(text)}
    violations.extend(Violation(path, line, "secret-assignment") for line in sorted(secret_lines))
    return sorted(violations, key=lambda violation: violation.line)


def decode_text(data: bytes) -> str:
    encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
    return data.decode(encoding, errors="replace")


def check_staged(root: Path) -> list[Violation]:
    paths = subprocess.run(
        ["git", "diff", "--cached", "--name-only", "--no-renames", "--diff-filter=ACMT",
         "--relative", "-z", "--", "."],
        cwd=root, check=True, stdout=subprocess.PIPE,
    ).stdout
    violations = []
    for raw_path in paths.split(b"\0"):
        if not raw_path:
            continue
        path = os.fsdecode(raw_path)
        if is_internal_path(path, directory=False):
            violations.append(Violation(path, 1, "internal-path"))
        try:
            data = subprocess.run(
                ["git", "show", f":./{path}"], cwd=root, check=True, capture_output=True,
            ).stdout
        except (OSError, subprocess.CalledProcessError):
            violations.append(Violation(path, 1, "read-error"))
            continue
        violations.extend(check_text(path, decode_text(data)))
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
                    content = decode_text(path.read_bytes())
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
    parser.add_argument("--staged", action="store_true", help="check changed files in the Git index")
    args = parser.parse_args()
    try:
        violations = check_staged(args.root) if args.staged else check_project(args.root)
    except (OSError, subprocess.CalledProcessError):
        parser.exit(1, "privacy-check: cannot read project files or Git index\n")
    for violation in violations:
        print(violation)
    return int(bool(violations))


if __name__ == "__main__":
    raise SystemExit(main())
