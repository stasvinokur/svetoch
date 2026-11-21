import json
import sys
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from zipfile import ZipFile, ZipInfo

import pytest

from tools import smoke
from tools.smoke import PageReport, Rendering, SmokeFailure, check_navigation, main, unpack_archive


URL = "https://example.test/gamedev/builds/1/"
BUILD = {"version": "0.2.0", "commit": "ab1234", "entry": "assets/index-abcdef12.js"}


def test_extracts_archive_as_shipped(tmp_path):
    archive = tmp_path / "build.zip"
    with ZipFile(archive, "w") as zipped:
        zipped.writestr(ZipInfo("index.html", (1980, 1, 1, 0, 0, 0)), "<title>Светоч</title>")
        zipped.writestr(ZipInfo("assets/", (2026, 11, 20, 12, 0, 0)), "")
        zipped.writestr(ZipInfo("assets/index-abcdef12.js", (2026, 11, 21, 12, 30, 42)), "export {}")
    destination = tmp_path / "site"
    unpack_archive(archive, destination)
    assert (destination / "index.html").read_text(encoding="utf-8") == "<title>Светоч</title>"
    assert (destination / "assets/index-abcdef12.js").read_text() == "export {}"
    with ZipFile(archive) as zipped:
        for member in zipped.infolist():
            assert (destination / member.filename).stat().st_mtime == (
                datetime(*member.date_time, tzinfo=timezone(timedelta(hours=3))).timestamp()
            )


def test_refuses_zip_with_unsafe_paths(tmp_path):
    archive = tmp_path / "build.zip"
    with ZipFile(archive, "w") as zipped:
        zipped.writestr("index.html", "")
        zipped.writestr("../outside.html", "")
    destination = tmp_path / "site"
    with pytest.raises(ValueError, match="Недопустимое имя"):
        unpack_archive(archive, destination)
    assert not destination.exists()


def test_missing_zip_is_a_command_failure(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["smoke.py", "--zip", str(tmp_path / "missing.zip")])
    assert main() == 1
    assert "missing.zip" in capsys.readouterr().err


@pytest.mark.parametrize("use_zip", [True, False])
def test_live_smoke_passes_expected_identity_to_browser(tmp_path, monkeypatch, use_zip):
    if use_zip:
        archive = tmp_path / "release.zip"
        with ZipFile(archive, "w") as zipped:
            zipped.writestr("version.json", json.dumps(BUILD | {"date": "2026-11-21"}))
        identity = ["--zip", str(archive)]
    else:
        identity = [value for key, expected in BUILD.items() for value in (f"--{key}", expected)]
    monkeypatch.setattr(sys, "argv", ["smoke.py", URL, "--browser", "chromium", *identity])

    def verify(url, browsers, expected, *, strict):
        assert (url, browsers, expected) == (URL, ["chromium"], BUILD)
        assert strict is False
        return 0

    monkeypatch.setattr(smoke, "smoke_url", verify)
    assert main() == 0


@pytest.mark.parametrize(("options", "browsers", "live"), [
    ([], list(smoke.BROWSER_ARGS), True),
    ([], list(smoke.BROWSER_ARGS), False),
    (["--browser", "webkit", "--strict"], ["webkit"], True),
])
def test_cli_enables_strict_for_all_browsers_or_on_request(tmp_path, monkeypatch, options, browsers, live):
    archive = tmp_path / "release.zip"
    with ZipFile(archive, "w") as zipped:
        zipped.writestr("version.json", json.dumps(BUILD))
    monkeypatch.setattr(sys, "argv", ["smoke.py", *([URL] if live else []), "--zip", str(archive), *options])
    monkeypatch.setattr(smoke, "serve_build", lambda _: nullcontext(URL))

    def verify(url, selected, expected, *, strict):
        assert (url, selected, expected, strict) == (URL, browsers, BUILD, True)
        return 1

    monkeypatch.setattr(smoke, "smoke_url", verify)
    assert main() == 1


def test_live_smoke_rejects_an_incomplete_identity(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", ["smoke.py", URL, "--version", BUILD["version"]])
    with pytest.raises(SystemExit) as error:
        main()
    assert error.value.code == 2
    assert "--zip или все три флага" in capsys.readouterr().err


@pytest.mark.parametrize(("key", "stale"), [("version", "0.1.0"), ("commit", "bb2345"), ("entry", "assets/stale.js")])
def test_navigation_reports_expected_and_actual_identities_on_mismatch(key, stale):
    version = SimpleNamespace(url=URL + "version.json?t=42", ok=True, json=lambda: BUILD | {key: stale})
    page = SimpleNamespace(
        url=URL, on=lambda *_: None, remove_listener=lambda *_: None,
        expect_response=lambda predicate: nullcontext(SimpleNamespace(value=version)),
    )
    with pytest.raises(SmokeFailure, match="Ожидалось .* Получено ") as caught:
        check_navigation(page, lambda: None, BUILD)
    assert f'"{key}": "{BUILD[key]}"' in str(caught.value)
    assert f'"{key}": "{stale}"' in str(caught.value)


@pytest.mark.parametrize(("outcomes", "strict", "status"), [
    ([Rendering.NO_WEBGL2] * 3, False, 1),
    ([Rendering.FRAME, Rendering.NO_WEBGL2, Rendering.NO_WEBGL2], False, 0),
    ([Rendering.FRAME, Rendering.NO_WEBGL2, Rendering.NO_WEBGL2], True, 1),
    ([Rendering.FRAME] * 3, True, 0),
    ([SmokeFailure("HTTP 404"), Rendering.FRAME, Rendering.FRAME], False, 1),
])
def test_smoke_exit_status(monkeypatch, capsys, outcomes, strict, status):
    monkeypatch.setattr(smoke, "sync_playwright", nullcontext)
    reports = iter(outcomes)

    def check_browser(*_):
        result = next(reports)
        if isinstance(result, SmokeFailure):
            raise result
        return PageReport(BUILD, URL + "version.json?t=42", result)

    monkeypatch.setattr(smoke, "smoke_browser", check_browser)
    assert smoke.smoke_url(URL, list(smoke.BROWSER_ARGS), BUILD, strict=strict) == status
    output = capsys.readouterr()
    assert ("SKIP" in output.out) == (Rendering.NO_WEBGL2 in outcomes)
    assert ("canvas отрисован" in output.out) == (Rendering.FRAME in outcomes)
    assert ("Ни один браузер не отрисовал кадр" in output.err) == (Rendering.FRAME not in outcomes)
    assert ("В строгом режиме" in output.err) == (strict and status == 1)
