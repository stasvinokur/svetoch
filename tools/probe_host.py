"""Build the hosting probe from local files and the pinned Pyodide distribution."""

import base64
import hashlib
import random
import shutil
import sys
from datetime import date, datetime
from pathlib import Path, PurePosixPath
from struct import pack
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


PROJECT = Path(__file__).resolve().parents[1]
if not __package__:
    sys.path.insert(0, str(PROJECT))

from tools.serve_like_host import DEFAULT_PROFILE, HOST_ZIP_TIMEZONE


PYODIDE_VERSION = "314.0.8"
BIG_FILE_SIZE = 10 * 1024 * 1024
BIG_FILE = "files/big-10mb.data"
SPIKE_FILE = "spike/rc.html"
SPIKE_MARKER = "<!-- rc-spike -->"
SPIKE_LINK = '<a href="./spike/rc.html">RC-спайк (замер освещения)</a>'


def plan_layout(include_spike: bool) -> dict[str, str]:
    """Map archive paths to project-relative source paths."""
    sources = {
        "index.html": "probe/index.html",
        "report.js": "probe/report.js",
        "pyodide-worker.js": "probe/pyodide-worker.js",
        "files/classic.js": "probe/files/classic.js",
        "files/module.js": "probe/files/module.js",
    }
    pyodide = "node_modules/pyodide"
    renamed = {
        "pyodide.mjs": "pyodide.js",
        "pyodide.asm.mjs": "pyodide.asm.js",
        "pyodide.asm.wasm": "pyodide.asm.wasm",
        "python_stdlib.zip": "python_stdlib.data",
        "pyodide-lock.json": "pyodide-lock.json",
    }
    for name, target in renamed.items():
        sources[f"py/{PYODIDE_VERSION}-renamed/{target}"] = f"{pyodide}/{name}"
    if include_spike:
        sources[SPIKE_FILE] = SPIKE_FILE
    return sources


def small_fixtures() -> dict[str, bytes]:
    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOY"
        "/+DgfwAHogNA+Q6FZwAAAABJRU5ErkJggg=="
    )
    webp = base64.b64decode("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAAAfQ//73v/+BiA==")
    html = b"<!doctype html><title>Svetoch probe</title>\n"
    jpeg = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"

    # The media and font signatures are samples for HTTP delivery, not playback.
    return {
        "files/sample.html": html,
        "files/sample.htm": html,
        "files/sample.css": b":root { --probe: 1; }\n",
        "files/sample.wasm": b"\x00asm\x01\x00\x00\x00",
        "files/sample.json": b'{"probe":true}\n',
        "files/sample.xml": b'<?xml version="1.0"?><probe/>\n',
        "files/sample.png": png,
        "files/sample.jpg": jpeg,
        "files/sample.jpeg": jpeg,
        "files/sample.webp": webp,
        "files/sample.ico": pack("<HHHBBBBHHII", 0, 1, 1, 1, 1, 0, 0, 1, 32, len(png), 22) + png,
        "files/sample.mp3": b"ID3\x04" + bytes(6),
        "files/sample.ogg": b"OggS" + bytes(23),
        "files/sample.wav": b"RIFF\x04\x00\x00\x00WAVE",
        "files/sample.m4a": b"\x00\x00\x00\x14ftypM4A \x00\x00\x00\x00M4A ",
        "files/sample.aac": b"\xff\xf1\x50\x80\x00\xff\xfc",
        "files/sample.mp4": b"\x00\x00\x00\x14ftypisom\x00\x00\x00\x00isom",
        "files/sample.webm": b"\x1a\x45\xdf\xa3\x87\x42\x82\x84webm",
        "files/sample.data": b"svetoch sample data\n",
        "files/sample.unityweb": b"svetoch sample data\n",
        "files/sample.woff": b"wOFF" + bytes(40),
        "files/sample.woff2": b"wOF2" + bytes(44),
        "files/sample.ttf": b"\x00\x01\x00\x00" + bytes(8),
        "files/sample.otf": b"OTTO" + bytes(8),
        "files/sample.map": b'{"version":3,"sources":[],"names":[],"mappings":""}\n',
    }


def write_file(root: Path, relative: str, content: bytes) -> None:
    target = root / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)


def build_probe(project: Path, build_date: date) -> Path:
    layout = plan_layout((project / SPIKE_FILE).is_file())
    fixtures = small_fixtures()
    for target in (*layout, *fixtures, BIG_FILE):
        if PurePosixPath(target).suffix not in DEFAULT_PROFILE.allowed_extensions:
            raise ValueError(f"Расширение вне белого списка хостинга: {target}")
    release = project / "release"
    release.mkdir(exist_ok=True)
    destination = release / "probe"
    archive = release / f"probe-{build_date:%Y%m%d}.zip"

    with TemporaryDirectory(prefix=".probe-", dir=release) as staging:
        stage = Path(staging) / "probe"
        for target, source in layout.items():
            write_file(stage, target, (project / source).read_bytes())
        if SPIKE_FILE in layout:
            index = stage / "index.html"
            html = index.read_text(encoding="utf-8")
            index.write_text(html.replace(SPIKE_MARKER, SPIKE_LINK), encoding="utf-8")
        for target, content in fixtures.items():
            write_file(stage, target, content)
        write_file(stage, BIG_FILE, random.Random(314).randbytes(BIG_FILE_SIZE))

        staged_archive = Path(staging) / archive.name
        timestamp = (build_date.year, build_date.month, build_date.day, 0, 0, 0)
        with ZipFile(staged_archive, "w") as zipped:
            for path in sorted(stage.rglob("*")):
                if path.is_file():
                    entry = ZipInfo(path.relative_to(stage).as_posix(), timestamp)
                    zipped.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED)

        if destination.exists():
            shutil.rmtree(destination)
        stage.rename(destination)
        staged_archive.replace(archive)

    return archive


def main() -> None:
    try:
        archive = build_probe(PROJECT, datetime.now(HOST_ZIP_TIMEZONE).date())
    except (OSError, ValueError) as error:
        raise SystemExit(f"Не удалось собрать probe: {error}") from error

    with ZipFile(archive) as zipped:
        entries = zipped.infolist()
        for entry in entries:
            print(f"{entry.file_size:>10} B  {entry.filename}")
        print(f"Всего: {sum(entry.file_size for entry in entries)} B")
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    print(f"{archive.relative_to(PROJECT)}: {archive.stat().st_size} B")
    print(f"SHA-256: {digest}")


if __name__ == "__main__":
    main()
