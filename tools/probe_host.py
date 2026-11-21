"""Build the hosting probe from local files and the pinned Pyodide distribution."""

import base64
import hashlib
import random
import shutil
from datetime import date
from io import BytesIO
from pathlib import Path
from struct import pack
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


PYODIDE_VERSION = "314.0.8"
BIG_FILE_SIZE = 10 * 1024 * 1024
BIG_FILE = "files/big-10mb.bin"
SPIKE_FILE = "spike/rc.html"
SPIKE_MARKER = "<!-- rc-spike -->"
SPIKE_LINK = '<a href="./spike/rc.html">RC-спайк (замер освещения)</a>'


def plan_layout(include_spike: bool) -> dict[str, str]:
    """Map archive paths to project-relative source paths."""
    sources = {
        "index.html": "probe/index.html",
        "report.js": "probe/report.js",
        "pyodide-worker.js": "probe/pyodide-worker.js",
        "pyodide-worker.mjs": "probe/pyodide-worker.js",
        "files/classic.js": "probe/files/classic.js",
        "files/module.js": "probe/files/module.js",
        "files/module.mjs": "probe/files/module.js",
    }
    pyodide = "node_modules/pyodide"
    renamed = {
        "pyodide.mjs": "pyodide.js",
        "pyodide.asm.mjs": "pyodide.asm.js",
        "pyodide.asm.wasm": "pyodide.asm.wasm",
        "python_stdlib.zip": "python_stdlib.bin",
        "pyodide-lock.json": "pyodide-lock.json",
    }
    for name in (*renamed, "pyodide.js"):
        sources[f"py/{PYODIDE_VERSION}/{name}"] = f"{pyodide}/{name}"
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
    archive = BytesIO()
    with ZipFile(archive, "w") as zipped:
        zipped.writestr(ZipInfo("sample.txt"), b"svetoch probe\n")

    return {
        "files/sample.wasm": b"\x00asm\x01\x00\x00\x00",
        "files/sample.zip": archive.getvalue(),
        "files/sample.json": b'{"probe":true}\n',
        "files/sample.png": png,
        "files/sample.bin": b"\x00\x01\x02\xff",
        "files/sample.txt": b"svetoch hosting probe\n",
        "files/sample.py": b"print(1 + 1)\n",
        # A WOFF2 signature is enough to probe delivery. No font is loaded.
        "files/sample.woff2": b"wOF2" + bytes(44),
        "files/sample.css": b":root { --probe: 1; }\n",
        "files/sample.svg": b'<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>\n',
        "files/sample.webp": webp,
        "files/sample.glsl": b"#version 300 es\nvoid main() { gl_Position = vec4(0.0); }\n",
        "files/sample.mem": b"\x00\x01\x02\x03",
        "files/sample.data": b"svetoch sample data\n",
        "files/sample.map": b'{"version":3,"sources":[],"names":[],"mappings":""}\n',
        "files/sample.ico": pack("<HHHBBBBHHII", 0, 1, 1, 1, 1, 0, 0, 1, 32, len(png), 22) + png,
    }


def write_file(root: Path, relative: str, content: bytes) -> None:
    target = root / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(content)


def build_probe(project: Path, build_date: date) -> Path:
    layout = plan_layout((project / SPIKE_FILE).is_file())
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
        for target, content in small_fixtures().items():
            write_file(stage, target, content)
        write_file(stage, BIG_FILE, random.Random(314).randbytes(BIG_FILE_SIZE))

        staged_archive = Path(staging) / archive.name
        with ZipFile(staged_archive, "w") as zipped:
            for path in sorted(stage.rglob("*")):
                if path.is_file():
                    entry = ZipInfo(path.relative_to(stage).as_posix())
                    zipped.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED)

        if destination.exists():
            shutil.rmtree(destination)
        stage.rename(destination)
        staged_archive.replace(archive)

    return archive


def main() -> None:
    project = Path(__file__).resolve().parents[1]
    try:
        archive = build_probe(project, date.today())
    except OSError as error:
        raise SystemExit(f"Не удалось собрать probe: {error}") from error

    with ZipFile(archive) as zipped:
        entries = zipped.infolist()
        for entry in entries:
            print(f"{entry.file_size:>10} B  {entry.filename}")
        print(f"Всего: {sum(entry.file_size for entry in entries)} B")
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    print(f"{archive.relative_to(project)}: {archive.stat().st_size} B")
    print(f"SHA-256: {digest}")


if __name__ == "__main__":
    main()
