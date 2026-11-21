import json
import shutil
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile

import pytest
from playwright.sync_api import expect, sync_playwright

from tools.package import package_build
from tools.serve_like_host import index_files
from tools.smoke import BROWSER_ARGS, RENDER_PROBE, check_navigation, serve_build, unpack_archive


PUBLISHED_BOOTSTRAP = Path(__file__).with_name("fixtures") / "release-v0.1.0-bootstrap.html"
FETCH_PROBE = """
(() => {
    const fetch = globalThis.fetch;
    globalThis.fetch = function (input, options) {
        if (typeof input === 'string' && input.startsWith('version.json?')) {
            globalThis.__releaseVersionCacheMode = options?.cache;
        }
        return fetch.apply(this, arguments);
    };
})();
"""


@pytest.fixture
def release_builds(tmp_path):
    source = Path(__file__).resolve().parents[2]
    project = tmp_path / "project"
    project.mkdir()
    for name in ("package.json", "vite.config.ts", "tsconfig.json", "index.html", "LICENSE"):
        shutil.copyfile(source / name, project / name)
    for name in ("src", "bootstrap", "assets", "content", "public"):
        if (source / name).is_dir():
            shutil.copytree(source / name, project / name)
    config = project / "package.json"
    package = json.loads(config.read_bytes())
    modules = source / "node_modules"
    for name in package["devDependencies"]:
        link = project / "node_modules" / name
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to(modules / name, target_is_directory=True)
    vite = modules / "vite" / "bin" / "vite.js"

    entry = project / "src" / "main.ts"
    app = entry.read_text(encoding="utf-8")
    bootstrap = project / "bootstrap" / "index.html"
    now = datetime.now(timezone.utc)
    archives = []
    # Give Chromium a freshness window based on Last-Modified.
    for version, loader, built_at in (
        ("0.1.0", PUBLISHED_BOOTSTRAP, now - timedelta(days=30)),
        ("0.2.0", source / "bootstrap" / "index.html", now),
    ):
        package["version"] = version
        config.write_text(json.dumps(package), encoding="utf-8")
        # Force different app bytes even if the app only reads version.json at runtime.
        entry.write_text(
            app + f"\ndocument.documentElement.dataset.releaseTest = {json.dumps(version)};\n",
            encoding="utf-8",
        )
        shutil.copyfile(loader, bootstrap)
        subprocess.run(["node", vite, "build"], cwd=project, check=True)
        archive, _ = package_build(project, "a1b2c3d", built_at)
        archives.append(archive)
    return archives


def test_release_updates_at_the_same_url_with_cache(release_builds, tmp_path, capsys):
    v1, v2 = release_builds
    with ZipFile(v1) as old, ZipFile(v2) as new:
        assert old.read("index.html") == new.read("index.html") == PUBLISHED_BOOTSTRAP.read_bytes()
        old_entry = json.loads(old.read("version.json"))["entry"]
        new_entry = json.loads(new.read("version.json"))["entry"]
        assert old_entry != new_entry
        assert old_entry not in new.namelist()

    destination = tmp_path / "hosted"
    unpack_archive(v1, destination)
    files = index_files(destination)
    with serve_build(files) as url, sync_playwright() as playwright:
        context = playwright.chromium.launch_persistent_context(
            tmp_path / "profile", args=BROWSER_ARGS["chromium"],
        )
        try:
            page = context.new_page()
            page.add_init_script(RENDER_PROBE)
            page.add_init_script(FETCH_PROBE)
            host_path = urlsplit(url).path
            first = check_navigation(page, lambda: page.goto(url, wait_until="domcontentloaded"))
            assert first.build["version"] == "0.1.0"
            expect(page.locator("html")).to_have_attribute("data-release-test", "0.1.0")
            assert f'"GET {host_path} HTTP/' in capsys.readouterr().err
            page.goto("about:blank")

            shutil.rmtree(destination)
            unpack_archive(v2, destination)
            files.clear()
            files.update(index_files(destination))
            assert not (destination / old_entry).exists()

            second = check_navigation(page, lambda: page.goto(url, wait_until="domcontentloaded"))
            assert page.url == url
            assert second.build["version"] == "0.2.0"
            assert second.build["entry"] == new_entry
            assert second.version_url != first.version_url
            assert page.evaluate("globalThis.__releaseVersionCacheMode") == "no-store"
            expect(page.locator("html")).to_have_attribute("data-release-test", "0.2.0")
            navigation = page.evaluate("performance.getEntriesByType('navigation')[0].toJSON()")
            assert navigation["type"] == "navigate"
            assert navigation["transferSize"] == 0
            assert navigation["encodedBodySize"] == PUBLISHED_BOOTSTRAP.stat().st_size
            requests = capsys.readouterr().err
            assert f'"GET {host_path} HTTP/' not in requests
            assert f'"GET {host_path}version.json?{urlsplit(second.version_url).query} HTTP/' in requests
            assert f'"GET {host_path}{new_entry} HTTP/' in requests
        finally:
            context.close()
