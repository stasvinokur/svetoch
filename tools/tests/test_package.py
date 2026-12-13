import hashlib
import json
import shutil
from datetime import datetime, timezone
from html import escape, unescape
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

import pytest

from tools.package import (
    PROJECT, STARTUP_LIMIT, STARTUP_WARNING, credits_html, package_build, plan_archive,
    read_font_licenses, verify_font_licenses,
)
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
LAZY_CHUNK = "assets/console-AbCdEf_6.js"
LAZY_SUPPORT = "assets/support-AbCdEf_7.js"
VITE_MANIFEST = "dist/.vite/manifest.json"
LICENSE_TEXT = 'MIT License\n\nPermission <granted> & "retained".\n'


@pytest.fixture
def project(tmp_path):
    (tmp_path / "package.json").write_text(json.dumps({"version": VERSION}))
    (tmp_path / "bootstrap").mkdir()
    source = Path(__file__).resolve().parents[2] / "bootstrap" / "index.html"
    (tmp_path / "bootstrap" / "index.html").write_bytes(source.read_bytes())
    (tmp_path / "index.html").write_text("dev")
    (tmp_path / "LICENSE").write_text(LICENSE_TEXT)

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / ".vite").mkdir()
    (dist / "index.html").write_text("vite")
    (dist / ENTRY).write_text(f'import "./{Path(CHUNK).name}";')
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
        assert set(names) == {"index.html", "version.json", "license.html", "credits.html",
                              build["entry"], *build["css"], chunk, tile}
        assert set(plan.files) == set(names)
        assert {PurePosixPath(name).suffix for name in plan.files} <= DEFAULT_PROFILE.allowed_extensions
        assert zipped.read("index.html") == (project / "bootstrap" / "index.html").read_bytes()
        assert zipped.read(build["entry"]) == f'import "./{Path(chunk).name}";'.encode()
        assert zipped.read(build["css"][1]) == f"body{{background:url(./{Path(tile).name})}}".encode()
        for name in names:
            assert zipped.read(name) == (project / "dist" / name).read_bytes()
        assert plan.total_bytes == sum(entry.file_size for entry in zipped.infolist())
        assert plan.startup_bytes == plan.total_bytes - plan.files["license.html"] - plan.files["credits.html"]
        assert {entry.date_time for entry in zipped.infolist()} == {(2026, 11, 21, 15, 0, 0)}

    expected = hashlib.sha256(archive.read_bytes()).hexdigest()
    assert archive.with_suffix(".sha256").read_text() == f"{expected}  {archive.name}\n"
    manifest = archive.with_suffix(".manifest.txt").read_text()
    assert all(name in manifest for name in names)
    assert f"Стартовая загрузка: {plan.startup_bytes} Б" in manifest
    assert f"Всего: {plan.total_bytes} Б" in manifest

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
    ("py/314.0.8/extra.txt", "Расширение вне белого списка"),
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


@pytest.fixture
def lazy_graph(project):
    manifest_path = project / VITE_MANIFEST
    manifest = json.loads(manifest_path.read_bytes())
    manifest["index.html"]["dynamicImports"] = ["src/console.ts"]
    manifest["src/console.ts"] = {"file": LAZY_CHUNK, "imports": ["_support.js", "index.html"]}
    manifest["_support.js"] = {"file": LAZY_SUPPORT, "assets": [IMAGE]}
    manifest_path.write_text(json.dumps(manifest))
    (project / "dist" / LAZY_CHUNK).write_bytes(b"export {};")
    (project / "dist" / LAZY_SUPPORT).write_bytes(b"export const value = 1;")
    return manifest


@pytest.mark.parametrize(("missing", "reference"), [
    (ENTRY, "index.html.file"),
    (CHUNK, "_chunk.js.file"),
    (IMAGE, "_chunk.js.assets"),
    (CSS, "index.html.css"),
    (LAZY_CHUNK, "src/console.ts.file"),
    (LAZY_SUPPORT, "_support.js.file"),
])
def test_refuses_missing_files_in_static_and_dynamic_manifest_records(project, lazy_graph, missing, reference):
    (project / "dist" / missing).unlink()
    with pytest.raises(ValueError, match="Несуществующий или неверный файл Vite") as caught:
        package_build(project, COMMIT, BUILT_AT)
    assert reference in str(caught.value)
    assert missing in str(caught.value)
    assert (project / "dist" / "index.html").read_text() == "vite"
    assert not (project / "release").exists()


@pytest.mark.parametrize(("key", "reference"), [("_chunk.js", "imports"), ("src/console.ts", "dynamicImports")])
def test_refuses_missing_static_or_dynamic_manifest_key(project, lazy_graph, key, reference):
    del lazy_graph[key]
    (project / VITE_MANIFEST).write_text(json.dumps(lazy_graph))
    with pytest.raises(ValueError, match="Отсутствующий чанк Vite") as caught:
        package_build(project, COMMIT, BUILT_AT)
    assert f"index.html.{reference}: {key}" in str(caught.value)


@pytest.mark.parametrize("field", ["css", "assets", "imports", "dynamicImports"])
def test_refuses_malformed_manifest_lists(project, lazy_graph, field):
    lazy_graph["index.html"][field] = [42]
    (project / VITE_MANIFEST).write_text(json.dumps(lazy_graph))
    with pytest.raises(ValueError, match="должен быть списком строк"):
        package_build(project, COMMIT, BUILT_AT)


def test_startup_limits_follow_static_graph_not_directory_names(project, lazy_graph):
    payload = project / "dist" / "assets" / "python" / "static-12345678.data"
    payload.parent.mkdir()
    lazy_graph["index.html"]["assets"] = [payload.relative_to(project / "dist").as_posix()]
    (project / VITE_MANIFEST).write_text(json.dumps(lazy_graph))
    lazy = project / "dist" / LAZY
    lazy.parent.mkdir()
    with lazy.open("wb") as stream:
        stream.truncate(STARTUP_LIMIT + 1)
    lazy_chunk = project / "dist" / LAZY_CHUNK
    with lazy_chunk.open("wb") as stream:
        stream.truncate(STARTUP_LIMIT + 1)
    with payload.open("wb") as stream:
        stream.truncate(STARTUP_WARNING)
    archive, plan = package_build(project, COMMIT, BUILT_AT)
    assert plan.startup_warning
    assert plan.pyodide_bytes == STARTUP_LIMIT + 1
    assert plan.lazy_bytes == (STARTUP_LIMIT + 1) + (project / "dist/assets/support-4162436445665f37.js").stat().st_size
    notices = plan.files["license.html"] + plan.files["credits.html"]
    assert plan.total_bytes - plan.startup_bytes - plan.lazy_bytes - plan.pyodide_bytes == notices
    manifest = archive.with_suffix(".manifest.txt").read_text()
    assert f"Отложенные файлы Vite: {plan.lazy_bytes} Б" in manifest
    assert f"Дистрибутив py/: {plan.pyodide_bytes} Б" in manifest

    with (project / "dist/assets/python/static-3132333435363738.data").open("wb") as stream:
        stream.truncate(STARTUP_LIMIT)
    with pytest.raises(ValueError, match="превышает 10 МБ"):
        package_build(project, COMMIT, BUILT_AT)


def test_release_plan_accepts_every_official_extension():
    allowed = DEFAULT_PROFILE.allowed_extensions
    files = {f"assets/sample-abcdef12{extension}": 1 for extension in allowed}
    files["index.html"] = 1
    assert plan_archive(files, allowed, {"index.html"}, set()).files == files


@pytest.mark.parametrize(("size", "warning"), [(STARTUP_WARNING, False), (STARTUP_LIMIT, True)])
def test_budget_boundaries_are_inclusive(size, warning):
    plan = plan_archive({"index.html": size, LAZY: size}, DEFAULT_PROFILE.allowed_extensions, {"index.html"}, set())
    assert plan.startup_warning is warning
    assert plan.startup_bytes == size
    assert plan.total_bytes == 2 * size


def test_packages_license_and_third_party_notices(project):
    pinned = "py/314.0.8/pyodide-license.html"
    notice = "vendor/notice.html"
    notice_text = b"<!doctype html><pre>Third-party license</pre>"
    for name in (pinned, notice):
        target = project / "dist" / name
        target.parent.mkdir(parents=True)
        target.write_bytes(notice_text)
    archive, plan = package_build(project, COMMIT, BUILT_AT)
    named_notice = f"vendor/notice-{hashlib.sha256(notice_text).hexdigest()}.html"
    with ZipFile(archive) as zipped:
        license_page = zipped.read("license.html").decode()
        license_pre = license_page.split("<pre>", 1)[1].split("</pre>", 1)[0]
        assert license_pre == 'MIT License\n\nPermission &lt;granted&gt; &amp; &quot;retained&quot;.\n'
        assert unescape(license_pre) == LICENSE_TEXT
        assert zipped.read(pinned) == zipped.read(named_notice) == notice_text
    assert {"license.html", pinned, named_notice} <= plan.files.keys()
    manifest = archive.with_suffix(".manifest.txt").read_text()
    assert all(name in manifest for name in ("license.html", pinned, named_notice))


def test_includes_every_complete_font_license_in_credits(project):
    archive, _ = package_build(project, COMMIT, BUILT_AT)
    with ZipFile(archive) as zipped:
        credits = zipped.read("credits.html").decode()
    sources = list((PROJECT / "assets/fonts").glob("OFL-*.txt"))
    assert len(sources) >= 3
    for path in sources:
        assert escape(path.read_text(encoding="utf-8")) in credits
    assert "&lt;font&gt; &amp; text" in credits_html("", {"OFL-test.txt": "<font> & text"})


def test_requires_all_font_license_sources_and_checks_finished_zip(tmp_path):
    for path in (PROJECT / "assets/fonts").glob("OFL-*.txt"):
        if path.name != "OFL-inter.txt":
            shutil.copyfile(path, tmp_path / path.name)
    with pytest.raises(ValueError, match="OFL-inter.txt"):
        read_font_licenses(tmp_path)
    archive = tmp_path / "incomplete.zip"
    with ZipFile(archive, "w") as zipped:
        zipped.writestr("credits.html", "OFL-inter.txt\nCopyright")
    with pytest.raises(ValueError, match="OFL-inter.txt"):
        verify_font_licenses(archive, {"OFL-inter.txt": "Copyright\nLicense"})


def test_video_is_optional_and_excluded_from_startup_even_when_repackaging(project):
    video = project / "svetoch-video.mp4"
    payload = b"test video bytes"
    video.write_bytes(payload)
    archive, plan = package_build(project, COMMIT, BUILT_AT)
    with ZipFile(archive) as zipped:
        assert zipped.read(video.name) == payload
        assert json.loads(zipped.read("version.json"))["hasVideo"] is True
    assert plan.files[video.name] == len(payload)
    video.unlink()
    archive, without = package_build(project, COMMIT, BUILT_AT)
    with ZipFile(archive) as zipped:
        assert video.name not in zipped.namelist()
        assert json.loads(zipped.read("version.json"))["hasVideo"] is False
    assert plan.startup_bytes - plan.files["version.json"] == without.startup_bytes - without.files["version.json"]


def test_credits_escapes_markup_and_links_only_web_urls():
    page = credits_html('<script> [A & B](https://example.test/?n="one"&m=2) [bad](javascript:alert(1))')
    assert '&lt;script&gt;' in page
    assert '<a href="https://example.test/?n=&quot;one&quot;&amp;m=2">A &amp; B</a>' in page
    assert '[bad](javascript:alert(1))' in page
    assert page.count("<a ") == 1


def test_credits_drop_maintainer_comments():
    page = credits_html("## Шрифты\n<!-- TODO(task-22): ники\nтестеров -->\nInter\n")
    assert "TODO" not in page
    assert "тестеров" not in page
    assert "## Шрифты\nInter\n" in page


def test_real_dist_packages_release_credits(tmp_path):
    dist = PROJECT / "dist"
    if not (dist / ".vite" / "manifest.json").is_file():
        pytest.skip("Для проверки реального dist/ выполните pnpm build")
    shutil.copytree(dist, tmp_path / "dist")
    shutil.copytree(PROJECT / "bootstrap", tmp_path / "bootstrap")
    for name in ("package.json", "LICENSE"):
        shutil.copyfile(PROJECT / name, tmp_path / name)

    archive, plan = package_build(tmp_path, COMMIT, BUILT_AT)
    with ZipFile(archive) as zipped:
        assert {"license.html", "credits.html", "py/314.0.8/pyodide-license.html"} <= set(zipped.namelist())
        credits = zipped.read("credits.html").decode("utf-8")
        for phrase in ("Suno", "MPL-2.0", "PSF", "Radiance Cascades", "Права на треки"):
            assert phrase in credits
        assert '<a href="https://docs.python.org/3/license.html">' in credits
    manifest = archive.with_suffix(".manifest.txt").read_text(encoding="utf-8")
    assert f'{plan.files["credits.html"]:>10} Б  credits.html' in manifest.splitlines()


def test_packages_pinned_pyodide_files_and_content_hashes_off_graph(project):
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
    outside = dist / "assets/extra-abcdef12.json"
    outside_bytes = b'{"extra":true}'
    outside.write_bytes(outside_bytes)
    worker.write_bytes(f'fetch("../{outside.name}");'.encode())
    with (dist / ENTRY).open("a") as entry:
        entry.write(f'import("./python/{worker.name}");')

    archive, plan = package_build(project, COMMIT, BUILT_AT)
    with ZipFile(archive) as zipped:
        for name in paths:
            assert zipped.read(name) == name.encode()
        hashed_extra = f"extra-abcdef12-{hashlib.sha256(outside_bytes).hexdigest()}.json"
        assert zipped.read(f"assets/{hashed_extra}") == outside_bytes
        worker_bytes = f'fetch("../{hashed_extra}");'.encode()
        packaged_worker = f"assets/python/py.worker-{hashlib.sha256(worker_bytes).hexdigest()}.js"
        assert zipped.read(packaged_worker) == worker_bytes
        build = json.loads(zipped.read("version.json"))
        assert Path(packaged_worker).name.encode() in zipped.read(build["entry"])
    assert plan.pyodide_bytes == sum(len(name) for name in paths)
    assert plan.lazy_bytes == 0
    _, second_plan = package_build(project, COMMIT, BUILT_AT)
    assert second_plan == plan
