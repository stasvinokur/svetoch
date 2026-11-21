import os
from datetime import date
from pathlib import PurePosixPath
from zipfile import ZipFile

import pytest

from tools.probe_host import BIG_FILE, BIG_FILE_SIZE, build_probe


BUILD_DATE = date(2026, 11, 21)
PYODIDE_FILES = (
    "pyodide.js", "pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm",
    "python_stdlib.zip", "pyodide-lock.json",
)


@pytest.fixture
def project(tmp_path):
    sources = {
        "probe/index.html": b"<!doctype html><!-- rc-spike -->",
        "probe/report.js": b"// report",
        "probe/pyodide-worker.js": b"// worker",
        "probe/files/classic.js": b"// classic",
        "probe/files/module.js": b"// module",
        **{f"node_modules/pyodide/{name}": name.encode() for name in PYODIDE_FILES},
    }
    for relative, content in sources.items():
        path = tmp_path / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    return tmp_path


def test_probe_archive_has_root_index_all_fixtures_and_both_layouts(project):
    archive = build_probe(project, BUILD_DATE)
    assert archive == project / "release/probe-20261121.zip"
    with ZipFile(archive) as zipped:
        names = set(zipped.namelist())
        assert "index.html" in names
        assert b"spike/rc.html" not in zipped.read("index.html")
        assert {PurePosixPath(name).suffix for name in names if name.startswith("files/")} == {
            ".js", ".mjs", ".wasm", ".zip", ".json", ".png", ".bin", ".txt", ".py",
            ".woff2", ".css", ".svg", ".webp", ".glsl", ".mem", ".data", ".map", ".ico",
        }
        assert zipped.read("files/sample.wasm") == b"\x00asm\x01\x00\x00\x00"
        assert zipped.read("files/classic.js") != zipped.read("files/module.js")
        assert zipped.read("files/module.js") == zipped.read("files/module.mjs")
        assert zipped.read("pyodide-worker.js") == zipped.read("pyodide-worker.mjs")
        big = zipped.getinfo(BIG_FILE)
        assert big.file_size == BIG_FILE_SIZE >= 10_000_000
        assert big.compress_size >= big.file_size
        for name in PYODIDE_FILES:
            assert zipped.read(f"py/314.0.8/{name}") == name.encode()
        renamed = "py/314.0.8-renamed/"
        assert {name.removeprefix(renamed) for name in names if name.startswith(renamed)} == {
            "pyodide.js", "pyodide.asm.js", "pyodide.asm.wasm", "python_stdlib.bin", "pyodide-lock.json",
        }
        assert zipped.read(f"{renamed}pyodide.js") == b"pyodide.mjs"
        assert zipped.read(f"{renamed}pyodide.asm.js") == b"pyodide.asm.mjs"
        assert zipped.read(f"{renamed}python_stdlib.bin") == b"python_stdlib.zip"
        assert zipped.testzip() is None
    assert (project / "release/probe" / BIG_FILE).stat().st_size == BIG_FILE_SIZE


def test_optional_spike_link_and_file_follow_source(project):
    spike = project / "spike/rc.html"
    spike.parent.mkdir()
    spike.write_bytes(b"<!doctype html><title>RC</title>")
    archive = build_probe(project, BUILD_DATE)
    with ZipFile(archive) as zipped:
        assert zipped.read("spike/rc.html") == spike.read_bytes()
        assert b'<a href="./spike/rc.html">' in zipped.read("index.html")

    spike.unlink()
    build_probe(project, BUILD_DATE)
    with ZipFile(archive) as zipped:
        assert "spike/rc.html" not in zipped.namelist()
        assert b"spike/rc.html" not in zipped.read("index.html")
    assert not (project / "release/probe/spike/rc.html").exists()


def test_archive_bytes_are_deterministic_across_builds(project):
    archive = build_probe(project, BUILD_DATE)
    original = archive.read_bytes()
    os.utime(project / "probe/index.html", (172_800, 172_800))
    build_probe(project, BUILD_DATE)
    assert archive.read_bytes() == original
