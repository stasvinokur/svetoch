"""Package an existing Vite build for the contest hosting."""

import hashlib
import json
import re
import shutil
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from html import escape
from pathlib import Path, PurePosixPath
from subprocess import run
from tempfile import TemporaryDirectory
from typing import AbstractSet, Mapping
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


PROJECT = Path(__file__).resolve().parents[1]
if not __package__:
    sys.path.insert(0, str(PROJECT))

from tools.serve_like_host import DEFAULT_PROFILE, HOST_ZIP_TIMEZONE


STARTUP_WARNING = 3 * 1024**2
STARTUP_LIMIT = 10 * 1024**2
PYODIDE_DIRECTORY = re.compile(r"py/[0-9]+\.[0-9]+\.[0-9]+")
BOOTSTRAP_FILES = {"index.html", "version.json"}
VIDEO = "svetoch-video.mp4"
ROOT_FILES = BOOTSTRAP_FILES | {"license.html", "credits.html", VIDEO}
REQUIRED_FONT_LICENSES = {"OFL-cormorant-garamond.txt", "OFL-inter.txt", "OFL-jetbrains-mono.txt"}
MARKDOWN_LINK = re.compile(r"\[([^\]\n]+)\]\((https?://[^\s()]+)\)")
HTML_COMMENT = re.compile(r"<!--.*?-->\n?", re.DOTALL)
VITE_MANIFEST = ".vite/manifest.json"
NAME = re.compile(r"[a-z0-9_-][a-z0-9._-]*")
HASHED_NAME = re.compile(r".+[-.][a-f0-9]{8,}(?:\.[a-z0-9]+)+")
VITE_ASSET = re.compile(r"([a-z0-9_-][a-z0-9._-]*-)([a-zA-Z0-9_-]{8})((?:\.[a-z0-9]+)+)")
CONTENT_ASSET = re.compile(r"(.+)-[a-f0-9]{64}((?:\.[a-z0-9]+)+)")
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
    lazy_bytes: int
    pyodide_bytes: int
    total_bytes: int

    @property
    def startup_warning(self) -> bool:
        return self.startup_bytes > STARTUP_WARNING

    def budget_lines(self) -> list[str]:
        return [
            f"Стартовая загрузка: {self.startup_bytes} Б",
            f"Отложенные файлы Vite: {self.lazy_bytes} Б",
            f"Дистрибутив py/: {self.pyodide_bytes} Б",
            f"Всего: {self.total_bytes} Б",
        ]


def check_name(path: str) -> None:
    if not all(NAME.fullmatch(part) for part in path.split("/")):
        raise ValueError(f"Недопустимое имя файла или папки: {path}")


@dataclass(frozen=True)
class ViteGraph:
    entry: str
    css: list[str]
    files: set[str]
    startup: set[str]
    lazy: set[str]


def vite_graph(manifest: object, files: Mapping[str, int]) -> ViteGraph:
    entry = manifest.get("index.html") if isinstance(manifest, dict) else None
    if not isinstance(entry, dict) or entry.get("isEntry") is not True:
        raise ValueError("В манифесте Vite нет точки входа index.html")
    if not isinstance(entry.get("file"), str) or not entry["file"].endswith(".js"):
        raise ValueError("Точка входа в манифесте Vite должна ссылаться на .js")

    chunk_files = {}
    for key, chunk in manifest.items():
        if not isinstance(chunk, dict):
            raise ValueError(f"Некорректная запись манифеста Vite: {key}")
        for field in ("css", "assets", "imports", "dynamicImports"):
            value = chunk.get(field, [])
            if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
                raise ValueError(f"В манифесте Vite {key}.{field} должен быть списком строк")
        outputs = set()
        for field, sources in (("file", [chunk.get("file")]), ("css", chunk.get("css", [])),
                               ("assets", chunk.get("assets", []))):
            for source in sources:
                if not isinstance(source, str) or source not in files or (field == "css" and not source.endswith(".css")):
                    raise ValueError(f"Несуществующий или неверный файл Vite в {key}.{field}: {source}")
                outputs.add(source)
        for field in ("imports", "dynamicImports"):
            for imported in chunk.get(field, []):
                if imported not in manifest:
                    raise ValueError(f"Отсутствующий чанк Vite в {key}.{field}: {imported}")
        chunk_files[key] = outputs

    def walk(include_dynamic: bool) -> list[str]:
        seen = set()
        ordered = []

        def visit(key: str) -> None:
            if key in seen:
                return
            seen.add(key)
            chunk = manifest[key]
            for imported in chunk.get("imports", []):
                visit(imported)
            if include_dynamic:
                for imported in chunk.get("dynamicImports", []):
                    visit(imported)
            ordered.append(key)

        visit("index.html")
        return ordered

    static_chunks = walk(include_dynamic=False)
    startup = set().union(*(chunk_files[key] for key in static_chunks))
    reachable = set().union(*(chunk_files[key] for key in walk(include_dynamic=True)))
    css = list(dict.fromkeys(path for key in static_chunks for path in manifest[key].get("css", [])))
    return ViteGraph(entry["file"], css, set().union(*chunk_files.values()), startup, reachable - startup)


def pinned_pyodide(path: PurePosixPath) -> bool:
    return len(path.parts) >= 3 and bool(PYODIDE_DIRECTORY.fullmatch("/".join(path.parts[:2])))


def plan_archive(
    files: Mapping[str, int], allowed_extensions: frozenset[str],
    startup_files: AbstractSet[str], lazy_files: AbstractSet[str],
) -> ArchivePlan:
    """Validate archive paths and compute the uncompressed byte budget."""
    if "index.html" not in files:
        raise ValueError("Нет index.html в корне dist/")
    for path in sorted(files):
        check_name(path)
        name = PurePosixPath(path)
        if name.suffix not in allowed_extensions:
            raise ValueError(f"Расширение вне белого списка хостинга: {path}")
        if path not in ROOT_FILES and not pinned_pyodide(name) and not HASHED_NAME.fullmatch(name.name):
            raise ValueError(f"В имени файла нет хеша: {path}")

    startup = sum(files[path] for path in startup_files)
    if startup > STARTUP_LIMIT:
        raise ValueError(f"Стартовая загрузка {startup} Б превышает 10 МБ")
    pyodide = {path for path in files if path.startswith("py/")} - startup_files
    lazy = lazy_files - pyodide
    return ArchivePlan(dict(sorted(files.items())), startup, sum(files[path] for path in lazy),
                       sum(files[path] for path in pyodide), sum(files.values()))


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
    files: Mapping[str, int],
    vite_files: AbstractSet[str],
) -> dict[str, str]:
    paths = {path: path for path in files if path in ROOT_FILES}
    originals = {}
    changed_names = set()
    for source in files.keys() - ROOT_FILES:
        path = PurePosixPath(source)
        vite_name = VITE_ASSET.fullmatch(path.name)
        if pinned_pyodide(path):
            check_name(source)
            paths[source] = source
        elif source in vite_files and vite_name:
            prefix, digest, suffix = vite_name.groups()
            paths[source] = str(path.with_name(f"{prefix}{digest.encode('ascii').hex()}{suffix}"))
        elif source in vite_files and HASHED_NAME.fullmatch(path.name):
            check_name(source)
            paths[source] = source
        elif not vite_name:
            check_name(source)
        if path.suffix not in DEFAULT_PROFILE.allowed_extensions:
            raise ValueError(f"Расширение вне белого списка хостинга: {source}")
        basename = path.name.encode("ascii")
        originals.setdefault(basename, []).append(source)
        if paths.get(source) != source:
            changed_names.add(basename)

    references = None
    if changed_names:
        alternatives = b"|".join(re.escape(name) for name in sorted(changed_names))
        references = re.compile(rb"(?<![a-zA-Z0-9._-])(?:" + alternatives + rb")(?![a-zA-Z0-9._-])")

    active = set()
    staged = set()
    written = set(ROOT_FILES)

    def replace(match: re.Match[bytes]) -> bytes:
        sources = originals[match[0]]
        if len(sources) != 1:
            raise ValueError(f"Неоднозначная ссылка на файл сборки: {match[0].decode('ascii')}")
        source = sources[0]
        if source not in paths:
            stage(source)
        return PurePosixPath(paths[source]).name.encode("ascii")

    def stage(source: str) -> None:
        if source in active:
            raise ValueError(f"Циклическая ссылка при хешировании файла: {source}")
        path = PurePosixPath(source)
        target = paths.get(source)
        if target is not None and target in written:
            raise ValueError(f"Совпали имена файлов в архиве: {target}")

        active.add(source)
        content = None
        if references and path.suffix in REWRITABLE_EXTENSIONS and not pinned_pyodide(path):
            content = references.sub(replace, (dist / source).read_bytes())
        active.remove(source)

        if target is None:
            if content is None:
                with (dist / source).open("rb") as stream:
                    digest = hashlib.file_digest(stream, "sha256").hexdigest()
            else:
                digest = hashlib.sha256(content).hexdigest()
            stem, _, suffix = path.name.rpartition(".")
            if previous := CONTENT_ASSET.fullmatch(path.name):
                stem = previous[1]
                suffix = previous[2][1:]
            elif not NAME.fullmatch(path.name) and (vite_name := VITE_ASSET.fullmatch(path.name)):
                stem = vite_name[1].removesuffix("-")
                suffix = vite_name[3][1:]
            target = str(path.with_name(f"{stem}-{digest}.{suffix}"))
            if target in written:
                raise ValueError(f"Совпали имена файлов в архиве: {target}")
            paths[source] = target

        destination_file = destination / target
        destination_file.parent.mkdir(parents=True, exist_ok=True)
        if content is None:
            shutil.copyfile(dist / source, destination_file)
        else:
            destination_file.write_bytes(content)
        staged.add(source)
        written.add(target)

    for source in sorted(files.keys() - ROOT_FILES):
        if source not in staged:
            stage(source)
    return paths


def normalize_manifest(manifest: dict, paths: Mapping[str, str]) -> bytes:
    for record in manifest.values():
        record["file"] = paths[record["file"]]
        for field in ("css", "assets"):
            if field in record:
                record[field] = [paths[path] for path in record[field]]
    return json_bytes(manifest)


def json_bytes(data: object) -> bytes:
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def read_font_licenses(directory: Path) -> dict[str, str]:
    licenses = {path.name: path.read_text(encoding="utf-8") for path in sorted(directory.glob("OFL-*.txt"))}
    for name in REQUIRED_FONT_LICENSES | licenses.keys():
        if not licenses.get(name, "").strip():
            raise ValueError(f"Нет текста лицензии шрифта: {name}")
    return licenses


def credits_html(markdown: str, licenses: Mapping[str, str] | None = None) -> str:
    # HTML comments in CREDITS.md are notes for maintainers, not text for players.
    markdown = HTML_COMMENT.sub("", markdown)
    parts = ['<!doctype html><html lang="ru"><meta charset="utf-8"><title>Атрибуция</title>',
             '<pre style="white-space: pre-wrap">']
    offset = 0
    for match in MARKDOWN_LINK.finditer(markdown):
        label, url = match.groups()
        parts.append(escape(markdown[offset:match.start()]))
        parts.append(f'<a href="{escape(url)}">{escape(label)}</a>')
        offset = match.end()
    parts.append(escape(markdown[offset:]))
    if licenses:
        parts.append("\n\n## Полные тексты лицензий шрифтов")
        for name, text in licenses.items():
            parts.append(f"\n\n{escape(name)}\n\n{escape(text)}")
    parts.append("</pre></html>\n")
    return "".join(parts)


def verify_font_licenses(archive: Path, licenses: Mapping[str, str]) -> None:
    with ZipFile(archive) as zipped:
        if "credits.html" not in zipped.namelist():
            raise ValueError("В ZIP нет credits.html")
        credits = zipped.read("credits.html").decode("utf-8")
    for name, text in licenses.items():
        if escape(text) not in credits:
            raise ValueError(f"В ZIP нет полного текста лицензии шрифта: {name}")


def write_artifacts(staging: Path, dist: Path, name: str, plan: ArchivePlan, build_date: datetime) -> list[Path]:
    archive = staging / f"{name}.zip"
    timestamp = build_date.astimezone(HOST_ZIP_TIMEZONE).timetuple()[:6]
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as zipped:
        for filename in plan.files:
            info = ZipInfo(filename, timestamp)
            info.compress_type = ZIP_DEFLATED
            info.file_size = plan.files[filename]
            with (dist / filename).open("rb") as source, zipped.open(info, "w") as member:
                shutil.copyfileobj(source, member)

    checksum = archive.with_suffix(".sha256")
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    checksum.write_text(f"{digest}  {archive.name}\n", encoding="utf-8")

    manifest = archive.with_suffix(".manifest.txt")
    lines = [f"{size:>10} Б  {filename}" for filename, size in plan.files.items()]
    lines.extend(plan.budget_lines())
    manifest.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return [checksum, manifest, archive]


def package_build(project: Path, commit: str, build_date: datetime) -> tuple[Path, ArchivePlan]:
    dist = project / "dist"
    files = dist_files(dist)
    config = read_json(project / "package.json")
    version = config.get("version") if isinstance(config, dict) else None
    if not isinstance(version, str) or not SEMVER.fullmatch(version):
        raise ValueError("В package.json нужна версия в формате SemVer")
    if not COMMIT.fullmatch(commit):
        raise ValueError("Некорректный хеш коммита")

    manifest = read_json(dist / VITE_MANIFEST)
    graph = vite_graph(manifest, files)
    bootstrap = (project / "bootstrap" / "index.html").read_bytes()
    license_text = escape((project / "LICENSE").read_text(encoding="utf-8"))
    # The attribution also applies when packaging a copy of the game's build.
    licenses = read_font_licenses(PROJECT / "assets" / "fonts")
    credits = credits_html((PROJECT / "CREDITS.md").read_text(encoding="utf-8"), licenses)
    video = project / VIDEO

    release = project / "release"
    with TemporaryDirectory(prefix=".package-", dir=project) as temporary:
        staging = Path(temporary)
        staged_dist = staging / "dist"
        paths = write_dist(dist, staged_dist, files, graph.files)
        if video.is_file():
            shutil.copyfile(video, staged_dist / VIDEO)
        build = {
            "version": version,
            "commit": commit,
            "date": build_date.astimezone(timezone.utc).isoformat(timespec="seconds"),
            "entry": paths[graph.entry],
            "css": [paths[path] for path in graph.css],
            "hasVideo": (staged_dist / VIDEO).is_file(),
        }
        (staged_dist / "index.html").write_bytes(bootstrap)
        (staged_dist / "version.json").write_bytes(json_bytes(build))
        (staged_dist / "license.html").write_text(
            f'<!doctype html><meta charset="utf-8"><title>MIT License</title><pre>{license_text}</pre>\n',
            encoding="utf-8",
        )
        (staged_dist / "credits.html").write_text(credits, encoding="utf-8")
        normalized = normalize_manifest(manifest, paths)
        (staged_dist / ".vite").mkdir()
        (staged_dist / VITE_MANIFEST).write_bytes(normalized)
        staged_files = dist_files(staged_dist)
        graph = vite_graph(json.loads(normalized), staged_files)
        plan = plan_archive(staged_files, DEFAULT_PROFILE.allowed_extensions, graph.startup | BOOTSTRAP_FILES, graph.lazy)
        artifacts = write_artifacts(staging, staged_dist, f"svetoch-v{version}-{commit}", plan, build_date)
        verify_font_licenses(artifacts[-1], licenses)
        previous_dist = staging / "previous-dist"
        release.mkdir(exist_ok=True)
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
    for line in plan.budget_lines():
        print(line)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
