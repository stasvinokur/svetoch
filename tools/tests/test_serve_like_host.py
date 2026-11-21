from http import HTTPStatus
from pathlib import Path

import pytest

from tools.serve_like_host import (
    DEFAULT_PREFIX,
    DEFAULT_PROFILE,
    index_files,
    normalize_prefix,
    parse_profile,
    resolve_request,
)


@pytest.fixture
def files():
    return {name: Path(name) for name in ("index.html", "files/test.wasm", "files/test.mjs", "files/test.mem")}


def test_nested_root_and_index_have_same_aggressive_cache(files):
    root = resolve_request(f"{DEFAULT_PREFIX}?v=2", DEFAULT_PROFILE, files)
    explicit = resolve_request(f"{DEFAULT_PREFIX}index.html", DEFAULT_PROFILE, files)
    assert root == explicit
    assert root.status == HTTPStatus.OK
    assert root.file == files["index.html"]
    assert root.headers == {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "max-age=604800",
    }


def test_default_wasm_mime_is_wrong_and_mem_is_forbidden(files):
    wasm = resolve_request(f"{DEFAULT_PREFIX}files/test.wasm", DEFAULT_PROFILE, files)
    assert wasm.status == HTTPStatus.OK
    assert wasm.file == files["files/test.wasm"]
    assert wasm.headers["Content-Type"] == "application/octet-stream"
    assert wasm.headers["Cache-Control"] == "max-age=604800"
    blocked = resolve_request(f"{DEFAULT_PREFIX}files/test.mem", DEFAULT_PROFILE, files)
    assert blocked.status == HTTPStatus.FORBIDDEN
    assert blocked.file is None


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
    assert wasm.headers["Content-Type"] == "application/octet-stream"


def test_profile_can_omit_cache_header(files):
    profile = parse_profile({"cache_control": None})
    assert parse_profile({}) == DEFAULT_PROFILE
    assert resolve_request(DEFAULT_PREFIX, profile, files).headers == {"Content-Type": "text/html; charset=utf-8"}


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
