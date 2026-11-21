import sys
from zipfile import ZipFile

import pytest

from tools.smoke import main, unpack_archive


def test_extracts_archive_as_shipped(tmp_path):
    archive = tmp_path / "build.zip"
    with ZipFile(archive, "w") as zipped:
        zipped.writestr("index.html", "<title>Светоч</title>")
        zipped.writestr("assets/index-abcdef12.js", "export {}")
    destination = tmp_path / "site"
    unpack_archive(archive, destination)
    assert (destination / "index.html").read_text(encoding="utf-8") == "<title>Светоч</title>"
    assert (destination / "assets/index-abcdef12.js").read_text() == "export {}"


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
