import os
from email.parser import BytesParser
from gzip import decompress
from http import HTTPStatus
from io import BytesIO
from pathlib import Path

import pytest

from tools.serve_like_host import (
    DEFAULT_PREFIX,
    DEFAULT_PROFILE,
    HostRequestHandler,
    index_files,
    normalize_prefix,
    parse_profile,
    resolve_request,
)


OFFICIAL_MIME = {
    "html": "text/html",
    "htm": "text/html",
    "js": "application/javascript",
    "css": "text/css",
    "wasm": None,
    "json": "application/json",
    "xml": "text/xml",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "ico": "image/vnd.microsoft.icon",
    "mp3": "audio/mpeg",
    "ogg": "audio/ogg",
    "wav": "audio/x-wav",
    "m4a": "audio/mp4",
    "aac": None,
    "mp4": "video/mp4",
    "webm": "video/webm",
    "data": None,
    "unityweb": "application/vnd.unity",
    "woff": "font/woff",
    "woff2": "font/woff2",
    "ttf": "font/ttf",
    "otf": "font/otf",
    "map": None,
}
CACHED = {"js", "css", "png", "jpg", "jpeg", "mp3", "ogg", "mp4"}


@pytest.fixture
def files():
    return {name: Path(name) for name in ("index.html", "files/test.wasm", "files/test.mjs", "files/test.mem")}


def test_nested_root_and_index_have_same_headers_for_heuristic_cache(files):
    root = resolve_request(f"{DEFAULT_PREFIX}?v=2", DEFAULT_PROFILE, files)
    explicit = resolve_request(f"{DEFAULT_PREFIX}index.html", DEFAULT_PROFILE, files)
    assert root == explicit
    assert root.status == HTTPStatus.OK
    assert root.file == files["index.html"]
    assert root.headers == {"Content-Type": "text/html"}


def test_default_allowlist_exactly_matches_organizer_list():
    assert DEFAULT_PROFILE.allowed_extensions == frozenset(f".{ext}" for ext in OFFICIAL_MIME)


@pytest.mark.parametrize(("extension", "mime"), OFFICIAL_MIME.items())
def test_official_extensions_are_served_with_default_mime_and_cache(extension, mime):
    name = f"files/test.{extension}"
    response = resolve_request(f"{DEFAULT_PREFIX}{name}", DEFAULT_PROFILE, {name: Path(name)})
    assert response.status == HTTPStatus.OK
    assert response.file == Path(name)
    expected = {} if mime is None else {"Content-Type": mime}
    if extension in CACHED:
        expected["Cache-Control"] = "max-age=3888000"
    assert response.headers == expected


@pytest.mark.parametrize("extension", ["zip", "bin", "mjs", "txt", "py", "svg", "glsl", "mem"])
def test_unlisted_extensions_are_forbidden_even_when_file_exists(extension):
    name = f"files/test.{extension}"
    response = resolve_request(f"{DEFAULT_PREFIX}{name}", DEFAULT_PROFILE, {name: Path(name)})
    assert response.status == HTTPStatus.FORBIDDEN
    assert response.file is None


def test_custom_profile_replaces_allowlist_and_merges_mime_overrides(files):
    profile = parse_profile({
        "allowed_extensions": [".MEM", ".mjs", ".wasm"],
        "mime_overrides": {".mjs": "application/octet-stream", ".mem": None},
        "cache_control": "no-cache",
    })
    assert resolve_request(DEFAULT_PREFIX, profile, files).status == HTTPStatus.FORBIDDEN
    module = resolve_request(f"{DEFAULT_PREFIX}files/test.mjs", profile, files)
    assert module.status == HTTPStatus.OK
    assert module.headers == {"Content-Type": "application/octet-stream", "Cache-Control": "no-cache"}
    memory = resolve_request(f"{DEFAULT_PREFIX}files/test.mem", profile, files)
    assert memory.status == HTTPStatus.OK
    assert memory.headers == {"Cache-Control": "no-cache"}
    wasm = resolve_request(f"{DEFAULT_PREFIX}files/test.wasm", profile, files)
    assert wasm.headers == {"Cache-Control": "no-cache"}


def test_profile_can_omit_cache_header(files):
    profile = parse_profile({"cache_control": None})
    assert parse_profile({}) == DEFAULT_PROFILE
    js = "index.js"
    assert resolve_request(f"{DEFAULT_PREFIX}{js}", profile, {js: Path(js)}).headers == {
        "Content-Type": "application/javascript",
    }


@pytest.mark.parametrize("profile", [
    [], {"unknown": True}, {"allowed_extensions": ".js"}, {"allowed_extensions": ["js"]},
    {"mime_overrides": {".mjs": 42}}, {"cache_control": "max-age=2\r\nInvalid: header"},
])
def test_invalid_profile_is_rejected(profile):
    with pytest.raises(ValueError):
        parse_profile(profile)


def test_missing_root_index_is_forbidden_and_missing_asset_returns_not_found():
    assert resolve_request(DEFAULT_PREFIX, DEFAULT_PROFILE, {}).status == HTTPStatus.FORBIDDEN
    assert resolve_request(f"{DEFAULT_PREFIX}missing.js", DEFAULT_PROFILE, {}).status == HTTPStatus.NOT_FOUND


def test_custom_prefix_redirects_to_slash_and_disallows_other_paths(files):
    prefix = normalize_prefix("/preview/42")
    match = resolve_request(prefix, DEFAULT_PROFILE, files, prefix)
    assert match.status == HTTPStatus.OK
    redirect = resolve_request("/preview/42", DEFAULT_PROFILE, files, prefix)
    assert redirect.status == HTTPStatus.MOVED_PERMANENTLY
    assert redirect.headers["Location"] == "/preview/42/"
    for target in ("/index.html", DEFAULT_PREFIX, "/preview/421/index.html"):
        assert resolve_request(target, DEFAULT_PROFILE, files, prefix).status == HTTPStatus.NOT_FOUND


@pytest.mark.parametrize("path", ["../index.html", "%2e%2e/index.html", "files%5c..%5cindex.html"])
def test_path_traversal_is_forbidden(files, path):
    assert resolve_request(f"{DEFAULT_PREFIX}{path}", DEFAULT_PROFILE, files).status == HTTPStatus.FORBIDDEN


def test_file_table_indexes_nested_files_and_excludes_symlinks(tmp_path):
    nested = tmp_path / "files"
    nested.mkdir()
    data = nested / "test.mjs"
    data.write_bytes(b"// module")
    (tmp_path / "alias.mjs").symlink_to(data)
    (tmp_path / "alias").symlink_to(nested, target_is_directory=True)
    assert index_files(tmp_path) == {"files/test.mjs": data}


def request(files, target="main.js", method="GET", **headers):
    raw_request = f"{method} {DEFAULT_PREFIX}{target} HTTP/1.1\r\n"
    raw_request += "".join(f"{name.replace('_', '-')}: {value}\r\n" for name, value in headers.items())
    reply = BytesIO()

    class Connection:
        def makefile(self, mode, *args):
            assert mode == "rb"
            return BytesIO((raw_request + "\r\n").encode("ascii"))

        def sendall(self, data):
            reply.write(data)

    HostRequestHandler(Connection(), ("127.0.0.1", 0), None, profile=DEFAULT_PROFILE, files=files,
                       prefix=DEFAULT_PREFIX)
    raw_head, _, body = reply.getvalue().partition(b"\r\n\r\n")
    status, _, fields = raw_head.partition(b"\r\n")
    return int(status.split()[1]), BytesParser().parsebytes(fields), body


@pytest.fixture
def static_files(tmp_path):
    js = tmp_path / "main.js"
    js.write_bytes(b"a" * 30)
    os.utime(js, ns=(315_522_000_000_000_000, 315_522_000_000_000_000))
    return {js.name: js}


def test_static_get_and_head_send_zip_style_validators_and_uncompressed_bytes(static_files):
    status, headers, body = request(static_files, Accept_Encoding="gzip")
    assert status == 200
    assert headers["ETag"] == '"1e-11ef730ba9400"'
    assert headers["Last-Modified"] == "Mon, 31 Dec 1979 21:00:00 GMT"
    assert headers["Content-Length"] == "30"
    assert "Content-Encoding" not in headers
    assert body == b"a" * 30
    status, head, body = request(static_files, method="HEAD")
    assert (status, body) == (200, b"")
    for field in ("ETag", "Last-Modified", "Content-Type", "Cache-Control", "Content-Length"):
        assert head[field] == headers[field]


@pytest.mark.parametrize(("condition", "expected"), [
    ({"If_None_Match": '"different", W/"1e-11ef730ba9400"'}, 304),
    ({"If_None_Match": "*"}, 304),
    ({"If_Modified_Since": "Mon, 31 Dec 1979 21:00:00 GMT"}, 304),
    ({"If_Modified_Since": "Wed, 02 Jan 1980 00:00:00 GMT"}, 304),
    ({"If_Modified_Since": "Mon, 31 Dec 1979 20:59:59 GMT"}, 200),
    ({"If_Modified_Since": "invalid"}, 200),
    ({"If_None_Match": '"different"', "If_Modified_Since": "Wed, 02 Jan 1980 00:00:00 GMT"}, 200),
    ({"If_None_Match": '"1e-11ef730ba9400"', "If_Modified_Since": "Mon, 31 Dec 1979 20:59:59 GMT"}, 304),
])
@pytest.mark.parametrize("method", ["GET", "HEAD"])
def test_conditional_requests(static_files, condition, expected, method):
    status, headers, body = request(static_files, method=method, **condition)
    assert status == expected
    assert headers["ETag"] == '"1e-11ef730ba9400"'
    assert headers["Last-Modified"] == "Mon, 31 Dec 1979 21:00:00 GMT"
    assert headers["Cache-Control"] == "max-age=3888000"
    assert body == (b"a" * 30 if method == "GET" and status == 200 else b"")


def test_not_found_uses_gzipped_html():
    status, headers, body = request({}, target="missing.html", Accept_Encoding="gzip")
    assert status == 404
    assert headers["Content-Type"] == "text/html"
    assert headers["Content-Encoding"] == "gzip"
    assert decompress(body).startswith(b"<!doctype html>")
    status, head, data = request({}, target="missing.html", method="HEAD", Accept_Encoding="gzip")
    assert (status, data) == (404, b"")
    assert head["Content-Length"] == str(len(body))
