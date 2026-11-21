import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

import pytest

from tools.package import STARTUP_LIMIT, STARTUP_WARNING, package_build, plan_archive
from tools.serve_like_host import DEFAULT_PROFILE


VERSION = "0.1.0"
COMMIT = "a1b2c3d-dirty"
BUILT_AT = datetime(2026, 11, 21, 12, tzinfo=timezone.utc)
ENTRY = "assets/index-AbCdEf_1.js"
CSS = "assets/main-AbCdEf_2.css"
CHUNK = "assets/chunk-AbCdEf_3.js"
SHARED_CSS = "assets/shared-AbCdEf_4.css"
IMAGE = "assets/tile-AbCdEf_5.png"
LAZY = "py/pyodide-10203040.wasm"


@pytest.fixture
def project(tmp_path):
    (tmp_path / "package.json").write_text(json.dumps({"version": VERSION}))
    (tmp_path / "bootstrap").mkdir()
    source = Path(__file__).resolve().parents[2] / "bootstrap" / "index.html"
    (tmp_path / "bootstrap" / "index.html").write_bytes(source.read_bytes())
    (tmp_path / "index.html").write_text("dev")

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / ".vite").mkdir()
    (dist / "index.html").write_text("vite")
    (dist / ENTRY).write_text(f'import("./{Path(CHUNK).name}");')
    (dist / CHUNK).write_text("export const ready = true;")
    (dist / CSS).write_text(f'body{{background:url(./{Path(IMAGE).name})}}')
    (dist / SHARED_CSS).write_text(":root{color:red}")
    (dist / IMAGE).write_bytes(b"test tile")
    (dist / ".vite" / "manifest.json").write_text(json.dumps({
        "index.html": {"isEntry": True, "file": ENTRY, "css": [CSS], "imports": ["_chunk.js"]},
        "_chunk.js": {"file": CHUNK, "css": [SHARED_CSS, CSS], "assets": [IMAGE]},
    }))
    return tmp_path


def test_packages_bootstrap_and_normalizes_asset_references(project):
    archive, plan = package_build(project, COMMIT, BUILT_AT)
    assert archive.name == f"svetoch-v{VERSION}-{COMMIT}.zip"
    assert (project / "index.html").read_text() == "dev"
    with ZipFile(archive) as zipped:
        names = zipped.namelist()
        build = json.loads(zipped.read("version.json"))
        assert build["version"] == VERSION
        assert build["commit"] == COMMIT
        assert build["date"] == "2026-11-21T12:00:00+00:00"
        assert build["entry"] == "assets/index-4162436445665f31.js"
        assert build["css"] == ["assets/shared-4162436445665f34.css", "assets/main-4162436445665f32.css"]
        chunk = "assets/chunk-4162436445665f33.js"
        tile = "assets/tile-4162436445665f35.png"
        assert set(names) == {"index.html", "version.json", build["entry"], *build["css"], chunk, tile}
        assert set(plan.files) == set(names)
        assert {PurePosixPath(name).suffix for name in plan.files} <= DEFAULT_PROFILE.allowed_extensions
        assert zipped.read("index.html") == (project / "bootstrap" / "index.html").read_bytes()
        assert zipped.read(build["entry"]) == f'import("./{Path(chunk).name}");'.encode()
        assert zipped.read(build["css"][1]) == f"body{{background:url(./{Path(tile).name})}}".encode()
        for name in names:
            assert zipped.read(name) == (project / "dist" / name).read_bytes()
        assert plan.total_bytes == sum(entry.file_size for entry in zipped.infolist())
        assert plan.startup_bytes == plan.total_bytes

    expected = hashlib.sha256(archive.read_bytes()).hexdigest()
    assert archive.with_suffix(".sha256").read_text() == f"{expected}  {archive.name}\n"
    manifest = archive.with_suffix(".manifest.txt").read_text()
    assert all(name in manifest for name in names)
    assert f"{plan.startup_bytes} / {plan.total_bytes} Б" in manifest

    second_archive, second_plan = package_build(project, COMMIT, BUILT_AT)
    with ZipFile(second_archive) as zipped:
        assert zipped.namelist() == names
        assert json.loads(zipped.read("version.json")) == build
    assert second_plan == plan


@pytest.mark.parametrize(("extra", "message"), [
    ("assets/file-abcdef12.zip", "Расширение вне белого списка"),
    ("assets/file-abcdef12.bin", "Расширение вне белого списка"),
    ("assets/file-abcdef12.mjs", "Расширение вне белого списка"),
    ("assets/file-abcdef12.txt", "Расширение вне белого списка"),
    ("assets/file-abcdef12.py", "Расширение вне белого списка"),
    ("assets/file-abcdef12.svg", "Расширение вне белого списка"),
    ("assets/file-abcdef12.glsl", "Расширение вне белого списка"),
    ("assets/file-abcdef12.mem", "Расширение вне белого списка"),
    ("assets/File-abcdef12.js", "Недопустимое имя"),
    ("assets/file space-abcdef12.js", "Недопустимое имя"),
    ("assets/.hidden-abcdef12.js", "Недопустимое имя"),
    ("assets/.hidden/file-abcdef12.js", "Недопустимое имя"),
    ("assets/plain.png", "В имени файла нет хеша"),
    ("py/unversioned/pyodide.js", "В имени файла нет хеша"),
    ("py/314.0.8/extra.js", "В имени файла нет хеша"),
])
def test_refuses_invalid_files_without_replacing_dist(project, extra, message):
    dist = project / "dist"
    file = dist / extra
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_bytes(b"test")
    with pytest.raises(ValueError, match=message):
        package_build(project, COMMIT, BUILT_AT)
    assert (dist / "index.html").read_text() == "vite"
    assert not (project / "release").exists()


def test_refuses_missing_root_index_even_with_nested_index(project):
    dist = project / "dist"
    (dist / "index.html").rename(dist / "assets" / "index.html")
    with pytest.raises(ValueError, match="Нет index.html в корне"):
        package_build(project, COMMIT, BUILT_AT)


def test_refuses_missing_entry_from_manifest(project):
    (project / "dist" / ENTRY).unlink()
    with pytest.raises(ValueError, match="отсутствующий или неверный файл .js"):
        package_build(project, COMMIT, BUILT_AT)


def test_startup_limits_count_uncompressed_files_and_exclude_lazy_paths(project):
    payload = project / "dist" / "large-12345678.data"
    lazy = project / "dist" / LAZY
    lazy.parent.mkdir()
    with lazy.open("wb") as stream:
        stream.truncate(STARTUP_LIMIT + 1)
    with payload.open("wb") as stream:
        stream.truncate(STARTUP_WARNING)
    _, plan = package_build(project, COMMIT, BUILT_AT)
    assert plan.startup_warning
    assert plan.total_bytes - plan.startup_bytes == lazy.stat().st_size

    with payload.open("wb") as stream:
        stream.truncate(STARTUP_LIMIT)
    with pytest.raises(ValueError, match="превышает 10 МБ"):
        package_build(project, COMMIT, BUILT_AT)


def test_release_plan_accepts_every_official_extension():
    allowed = DEFAULT_PROFILE.allowed_extensions
    files = {f"assets/sample-abcdef12{extension}": 1 for extension in allowed}
    files["index.html"] = 1
    assert plan_archive(files, allowed).files == files


@pytest.mark.parametrize(("size", "warning"), [(STARTUP_WARNING, False), (STARTUP_LIMIT, True)])
def test_budget_boundaries_are_inclusive(size, warning):
    plan = plan_archive({"index.html": size, LAZY: size}, DEFAULT_PROFILE.allowed_extensions)
    assert plan.startup_warning is warning
    assert plan.startup_bytes == size
    assert plan.total_bytes == 2 * size


def test_packages_pinned_pyodide_files_and_lazy_hashed_worker(project):
    dist = project / "dist"
    paths = {
        "py/314.0.8/pyodide.js",
        "py/314.0.8/pyodide.asm.js",
        "py/314.0.8/pyodide.asm.wasm",
        "py/314.0.8/python_stdlib.data",
        "py/314.0.8/pyodide-lock.json",
        "py/314.0.8/pyodide-license.html",
    }
    for name in paths:
        file = dist / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(name.encode())
    worker = dist / "assets/python/py.worker-AbCdEf_1.js"
    worker.parent.mkdir()
    worker.write_bytes(b"worker")
    with (dist / ENTRY).open("a") as entry:
        entry.write(f'import("./python/{worker.name}");')

    archive, plan = package_build(project, COMMIT, BUILT_AT)
    with ZipFile(archive) as zipped:
        for name in paths:
            assert zipped.read(name) == name.encode()
        packaged_worker = "assets/python/py.worker-4162436445665f31.js"
        assert zipped.read(packaged_worker) == b"worker"
        build = json.loads(zipped.read("version.json"))
        assert Path(packaged_worker).name.encode() in zipped.read(build["entry"])
    assert plan.total_bytes - plan.startup_bytes == sum(len(name) for name in paths) + len(b"worker")
