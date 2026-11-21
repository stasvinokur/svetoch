"""Package an existing Vite build for the contest hosting."""

import hashlib
import json
import re
import shutil
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from subprocess import run
from tempfile import TemporaryDirectory
from typing import Mapping
from zipfile import ZIP_DEFLATED, ZipFile


PROJECT = Path(__file__).resolve().parents[1]
if not __package__:
    sys.path.insert(0, str(PROJECT))

from tools.serve_like_host import DEFAULT_PROFILE


STARTUP_WARNING = 3 * 1024**2
STARTUP_LIMIT = 10 * 1024**2
LAZY_PREFIXES = ("py/", "assets/python/")
PYODIDE_DIRECTORY = re.compile(r"py/[0-9]+\.[0-9]+\.[0-9]+")
PYODIDE_FILES = {
    "pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm",
    "python_stdlib.data", "pyodide-lock.json", "pyodide-license.html",
}
ROOT_FILES = {"index.html", "version.json"}
VITE_MANIFEST = ".vite/manifest.json"
NAME = re.compile(r"[a-z0-9_-][a-z0-9._-]*")
HASHED_NAME = re.compile(r".+[-.][a-f0-9]{8,}(?:\.[a-z0-9]+)+")
VITE_ASSET = re.compile(r"([a-z0-9_-][a-z0-9._-]*-)([a-zA-Z0-9_-]{8})((?:\.[a-z0-9]+)+)")
SEMVER = re.compile(
    r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}"
    r"(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?"
)
COMMIT = re.compile(r"[a-f0-9]{4,64}(?:-dirty)?")
REWRITABLE_EXTENSIONS = {".js", ".mjs", ".css", ".map", ".svg", ".json", ".html"}


@dataclass(frozen=True)
class ArchivePlan:
    files: Mapping[str, int]
    startup_bytes: int
    total_bytes: int

    @property
    def startup_warning(self) -> bool:
        return self.startup_bytes > STARTUP_WARNING


def check_name(path: str) -> None:
    if not all(NAME.fullmatch(part) for part in path.split("/")):
        raise ValueError(f"Недопустимое имя файла или папки: {path}")


def asset_paths(paths: Mapping[str, int]) -> dict[str, str]:
    """Keep the full case-sensitive Vite hash in a host-safe hexadecimal spelling."""
    renamed = {}
    for path in paths:
        folder, _, name = path.rpartition("/")
        match = VITE_ASSET.fullmatch(name) if folder == "assets" or folder.startswith("assets/") else None
        if match:
            prefix, digest, extensions = match.groups()
            renamed[path] = f"{folder}/{prefix}{digest.encode('ascii').hex()}{extensions}"
        else:
            renamed[path] = path
    if len(set(renamed.values())) != len(renamed):
        raise ValueError("Совпали имена файлов после перекодирования хешей Vite")
    return renamed


def entry_assets(manifest: object, paths: Mapping[str, str]) -> tuple[str, list[str]]:
    entry = manifest.get("index.html") if isinstance(manifest, dict) else None
    if not isinstance(entry, dict) or entry.get("isEntry") is not True:
        raise ValueError("В манифесте Vite нет точки входа index.html")

    def resolve(source: object, extension: str) -> str:
        if not isinstance(source, str) or source not in paths or not source.endswith(extension):
            raise ValueError(f"В манифесте Vite указан отсутствующий или неверный файл {extension}: {source}")
        return paths[source]

    seen = set()
    styles = {}

    def add_styles(key: str) -> None:
        if key in seen:
            return
        seen.add(key)
        chunk = manifest.get(key)
        if not isinstance(chunk, dict):
            raise ValueError(f"В манифесте Vite отсутствует чанк: {key}")
        imports = chunk.get("imports", [])
        css = chunk.get("css", [])
        if not isinstance(imports, list) or not all(isinstance(path, str) for path in imports):
            raise ValueError(f"В манифесте Vite imports должен быть списком путей: {key}")
        if not isinstance(css, list):
            raise ValueError(f"В манифесте Vite css должен быть списком: {key}")
        for imported in imports:
            add_styles(imported)
        for path in css:
            styles[resolve(path, ".css")] = None

    add_styles("index.html")
    return resolve(entry.get("file"), ".js"), list(styles)


def plan_archive(files: Mapping[str, int], allowed_extensions: frozenset[str]) -> ArchivePlan:
    """Validate archive paths and compute the uncompressed byte budget."""
    if "index.html" not in files:
        raise ValueError("Нет index.html в корне dist/")
    for path in sorted(files):
        check_name(path)
        name = PurePosixPath(path)
        if name.suffix not in allowed_extensions:
            raise ValueError(f"Расширение вне белого списка хостинга: {path}")
        pinned_pyodide = name.name in PYODIDE_FILES and PYODIDE_DIRECTORY.fullmatch(name.parent.as_posix())
        if path not in ROOT_FILES and not pinned_pyodide and not HASHED_NAME.fullmatch(name.name):
            raise ValueError(f"В имени файла нет хеша: {path}")

    startup = sum(size for path, size in files.items() if not path.startswith(LAZY_PREFIXES))
    if startup > STARTUP_LIMIT:
        raise ValueError(f"Стартовая загрузка {startup} Б превышает 10 МБ")
    return ArchivePlan(dict(sorted(files.items())), startup, sum(files.values()))


def current_commit(project: Path) -> str:
    def git(*args: str) -> str:
        result = run(["git", "--no-optional-locks", *args], cwd=project, capture_output=True, text=True)
        if result.returncode:
            raise ValueError(f"Не удалось прочитать состояние Git: {result.stderr.strip()}")
        return result.stdout.strip()

    commit = git("rev-parse", "--short", "HEAD")
    dirty = git("status", "--porcelain", "--untracked-files=normal")
    return f"{commit}-dirty" if dirty else commit


def read_json(path: Path) -> object:
    try:
        return json.loads(path.read_bytes())
    except (OSError, ValueError) as error:
        raise ValueError(f"Не удалось прочитать {path.name}: {error}") from error


def dist_files(dist: Path) -> dict[str, int]:
    index = dist / "index.html"
    if not index.is_file():
        raise ValueError("Нет index.html в корне dist/. Выполните pnpm build.")
    if dist.is_symlink() or index.is_symlink():
        raise ValueError("Символические ссылки в dist/ недопустимы")

    def on_walk_error(error: OSError) -> None:
        raise error

    files = {}
    for directory, folders, names in dist.walk(on_error=on_walk_error):
        for name in folders:
            path = directory / name
            relative = path.relative_to(dist).as_posix()
            if relative != ".vite":
                check_name(relative)
        for name in names:
            path = directory / name
            relative = path.relative_to(dist).as_posix()
            if path.is_symlink():
                raise ValueError(f"Символические ссылки в dist/ недопустимы: {relative}")
            if not path.is_file():
                raise ValueError(f"Ожидался обычный файл: {relative}")
            if relative != VITE_MANIFEST:
                files[relative] = path.stat().st_size
    return files


def write_dist(
    dist: Path,
    destination: Path,
    paths: Mapping[str, str],
    generated: Mapping[str, bytes],
) -> dict[str, int]:
    replacements = {
        PurePosixPath(source).name.encode("ascii"): PurePosixPath(target).name.encode("ascii")
        for source, target in paths.items() if source != target
    }
    references = None
    if replacements:
        alternatives = b"|".join(re.escape(name) for name in replacements)
        references = re.compile(rb"(?<![a-zA-Z0-9._-])(?:" + alternatives + rb")(?![a-zA-Z0-9._-])")

    for source, target in paths.items():
        if target in generated:
            continue
        destination_file = destination / target
        destination_file.parent.mkdir(parents=True, exist_ok=True)
        if references and PurePosixPath(source).suffix in REWRITABLE_EXTENSIONS:
            content = references.sub(lambda match: replacements[match[0]], (dist / source).read_bytes())
            destination_file.write_bytes(content)
        else:
            shutil.copyfile(dist / source, destination_file)

    for target, content in generated.items():
        path = destination / target
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    return dist_files(destination)


def normalize_manifest(manifest: dict, paths: Mapping[str, str]) -> bytes:
    for record in manifest.values():
        if not isinstance(record, dict):
            raise ValueError("В манифесте Vite ожидалась запись об ассете")
        if isinstance(record.get("file"), str):
            record["file"] = paths.get(record["file"], record["file"])
        for field in ("css", "assets"):
            if isinstance(record.get(field), list) and all(isinstance(path, str) for path in record[field]):
                record[field] = [paths.get(path, path) for path in record[field]]
    return json_bytes(manifest)


def json_bytes(data: object) -> bytes:
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def write_artifacts(staging: Path, dist: Path, name: str, plan: ArchivePlan) -> list[Path]:
    archive = staging / f"{name}.zip"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as zipped:
        for filename in plan.files:
            zipped.write(dist / filename, filename)

    checksum = archive.with_suffix(".sha256")
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    checksum.write_text(f"{digest}  {archive.name}\n", encoding="utf-8")

    manifest = archive.with_suffix(".manifest.txt")
    lines = [f"{size:>10} Б  {filename}" for filename, size in plan.files.items()]
    lines.append(f"Стартовая загрузка / всего: {plan.startup_bytes} / {plan.total_bytes} Б")
    manifest.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return [checksum, manifest, archive]


def package_build(project: Path, commit: str, build_date: datetime) -> tuple[Path, ArchivePlan]:
    dist = project / "dist"
    files = dist_files(dist)
    paths = asset_paths(files)
    config = read_json(project / "package.json")
    version = config.get("version") if isinstance(config, dict) else None
    if not isinstance(version, str) or not SEMVER.fullmatch(version):
        raise ValueError("В package.json нужна версия в формате SemVer")
    if not COMMIT.fullmatch(commit):
        raise ValueError("Некорректный хеш коммита")

    manifest = read_json(dist / VITE_MANIFEST)
    entry, css = entry_assets(manifest, paths)
    build = {
        "version": version,
        "commit": commit,
        "date": build_date.astimezone(timezone.utc).isoformat(timespec="seconds"),
        "entry": entry,
        "css": css,
    }
    generated = {
        "index.html": (project / "bootstrap" / "index.html").read_bytes(),
        "version.json": json_bytes(build),
        VITE_MANIFEST: normalize_manifest(manifest, paths),
    }
    extensions = DEFAULT_PROFILE.allowed_extensions
    sizes = {paths[path]: size for path, size in files.items() if paths[path] not in generated}
    sizes.update({path: len(content) for path, content in generated.items() if path != VITE_MANIFEST})
    plan_archive(sizes, extensions)

    release = project / "release"
    release.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix=".package-", dir=release) as temporary:
        staging = Path(temporary)
        staged_dist = staging / "dist"
        staged_files = write_dist(dist, staged_dist, paths, generated)
        plan = plan_archive(staged_files, extensions)
        artifacts = write_artifacts(staging, staged_dist, f"svetoch-v{version}-{commit}", plan)
        previous_dist = staging / "previous-dist"
        dist.rename(previous_dist)
        try:
            staged_dist.rename(dist)
        except OSError:
            previous_dist.rename(dist)
            raise
        for artifact in artifacts:
            artifact.replace(release / artifact.name)
    return release / artifacts[-1].name, plan


def main() -> int:
    try:
        archive, plan = package_build(PROJECT, current_commit(PROJECT), datetime.now(timezone.utc))
    except (OSError, ValueError) as error:
        print(f"Не удалось упаковать релиз: {error}", file=sys.stderr)
        return 1
    if plan.startup_warning:
        print(f"Предупреждение: стартовая загрузка {plan.startup_bytes} Б превышает 3 МБ", file=sys.stderr)
    print(archive.relative_to(PROJECT))
    print(archive.with_suffix(".sha256").relative_to(PROJECT))
    print(archive.with_suffix(".manifest.txt").relative_to(PROJECT))
    print(f"Стартовая загрузка / всего: {plan.startup_bytes} / {plan.total_bytes} Б")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
