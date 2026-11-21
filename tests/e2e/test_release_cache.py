import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZipFile

import pytest
from playwright.sync_api import expect, sync_playwright

from tools.package import package_build
from tools.serve_like_host import index_files
from tools.smoke import BROWSER_ARGS, RENDER_PROBE, check_navigation, serve_build, unpack_archive


@pytest.fixture
def release_builds(tmp_path):
    source = Path(__file__).resolve().parents[2]
    project = tmp_path / "project"
    project.mkdir()
    for name in ("package.json", "vite.config.ts", "tsconfig.json", "index.html"):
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
    archives = []
    for version in ("0.1.0", "0.2.0"):
        package["version"] = version
        config.write_text(json.dumps(package), encoding="utf-8")
        # Force different app bytes even if the app only reads version.json at runtime.
        entry.write_text(
            app + f"\ndocument.documentElement.dataset.releaseTest = {json.dumps(version)};\n",
            encoding="utf-8",
        )
        subprocess.run(["node", vite, "build"], cwd=project, check=True)
        archive, _ = package_build(project, "a1b2c3d", datetime.now(timezone.utc))
        archives.append(archive)
    return archives


def test_release_updates_at_the_same_url_with_cache(release_builds, tmp_path):
    v1, v2 = release_builds
    with ZipFile(v1) as old, ZipFile(v2) as new:
        assert old.read("index.html") == new.read("index.html")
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
            first = check_navigation(page, lambda: page.goto(url, wait_until="domcontentloaded"))
            assert first.build["version"] == "0.1.0"
            expect(page.locator("html")).to_have_attribute("data-release-test", "0.1.0")

            shutil.rmtree(destination)
            unpack_archive(v2, destination)
            files.clear()
            files.update(index_files(destination))
            assert not (destination / old_entry).exists()

            second = check_navigation(page, lambda: page.reload(wait_until="domcontentloaded"))
            assert page.url == url
            assert second.build["version"] == "0.2.0"
            assert second.version_url != first.version_url
            expect(page.locator("html")).to_have_attribute("data-release-test", "0.2.0")
        finally:
            context.close()
