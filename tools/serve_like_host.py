"""Serve a local build under a contest-style URL with configurable HTTP quirks.

The default allowlist is the organizer's am98pln list from 21.11.2026. The
hosting server sets Content-Type itself. Until the probe measures the actual
headers, the local profile models WASM as application/octet-stream and caches
files (including index.html) for a week. An optional JSON profile can override
the local settings:

    {
      "allowed_extensions": [".html", ".js", ".mjs", ".wasm", ".bin"],
      "mime_overrides": {".mjs": "application/octet-stream", ".wasm": null},
      "cache_control": "max-age=3600"
    }

Omitted fields use defaults. The extension list replaces the default list.
MIME overrides merge with the defaults. Null omits the given MIME or cache
header. The file table is discovered on startup. The server binds to loopback.
"""

import argparse
import json
import os
import shutil
from dataclasses import dataclass
from email.utils import formatdate
from functools import partial
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath
from typing import Mapping
from urllib.parse import unquote


DEFAULT_PREFIX = "/gamedev/builds/1/"
BINARY_MIME = "application/octet-stream"
OFFICIAL_EXTENSIONS = frozenset(
    f".{extension}"
    for extension in (
        "html htm js css wasm json xml png jpg jpeg webp ico mp3 ogg wav m4a aac mp4 webm "
        "data unityweb woff woff2 ttf otf map"
    ).split()
)
DEFAULT_MIME = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".xml": "application/xml",
    ".zip": "application/zip",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".txt": "text/plain; charset=utf-8",
    ".py": "text/plain; charset=utf-8",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".glsl": "text/plain; charset=utf-8",
    ".map": "application/json",
    ".ico": "image/x-icon",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".data": BINARY_MIME,
    ".unityweb": BINARY_MIME,
}


@dataclass(frozen=True)
class HostProfile:
    allowed_extensions: frozenset[str]
    mime_overrides: Mapping[str, str | None]
    cache_control: str | None


DEFAULT_PROFILE = HostProfile(
    OFFICIAL_EXTENSIONS,
    {".wasm": BINARY_MIME},
    "max-age=604800",
)


@dataclass(frozen=True)
class Response:
    status: HTTPStatus
    headers: Mapping[str, str]
    file: Path | None = None


def normalize_extension(value: object) -> str:
    if not isinstance(value, str) or not value.startswith(".") or not value[1:].isalnum():
        raise ValueError("расширение должно иметь вид .ext")
    return value.lower()


def header_value(value: object) -> str | None:
    if value is not None and (not isinstance(value, str) or not value.isascii() or not value.isprintable()):
        raise ValueError("значение заголовка должно быть печатной строкой ASCII или null")
    return value


def parse_profile(data: object) -> HostProfile:
    if not isinstance(data, dict) or data.keys() - {"allowed_extensions", "mime_overrides", "cache_control"}:
        raise ValueError("ожидался объект с полями allowed_extensions, mime_overrides, cache_control")
    allowed = data.get("allowed_extensions", sorted(DEFAULT_PROFILE.allowed_extensions))
    overrides = data.get("mime_overrides", {})
    if not isinstance(allowed, list) or not isinstance(overrides, dict):
        raise ValueError("allowed_extensions должен быть списком, mime_overrides — объектом")
    return HostProfile(
        frozenset(normalize_extension(extension) for extension in allowed),
        dict(DEFAULT_PROFILE.mime_overrides) | {
            normalize_extension(extension): header_value(mime) for extension, mime in overrides.items()
        },
        header_value(data.get("cache_control", DEFAULT_PROFILE.cache_control)),
    )


def normalize_prefix(prefix: str) -> str:
    if (not prefix.startswith("/") or prefix.startswith("//") or not prefix.isascii()
            or not prefix.isprintable() or any(char in prefix for char in " ?#%\\")):
        raise ValueError("префикс должен быть абсолютным URL-путём, например /gamedev/builds/1/")
    return prefix.rstrip("/") + "/"


def resolve_request(
    target: str,
    profile: HostProfile,
    files: Mapping[str, Path],
    prefix: str = DEFAULT_PREFIX,
) -> Response:
    """Resolve a request using relative POSIX names in files and a normalized prefix."""
    path = unquote(target.partition("?")[0])
    if prefix != "/" and path == prefix.removesuffix("/"):
        return Response(HTTPStatus.MOVED_PERMANENTLY, {"Location": prefix})
    if not path.startswith(prefix):
        return Response(HTTPStatus.NOT_FOUND, {})

    relative = path[len(prefix):]
    if "\\" in relative or "\x00" in relative or {".", ".."}.intersection(relative.split("/")):
        return Response(HTTPStatus.FORBIDDEN, {})
    name = relative or "index.html"
    extension = PurePosixPath(name).suffix.lower()
    if extension not in profile.allowed_extensions:
        return Response(HTTPStatus.FORBIDDEN, {})
    file = files.get(name)
    if file is None:
        return Response(HTTPStatus.NOT_FOUND if relative else HTTPStatus.FORBIDDEN, {})

    headers = {}
    mime = profile.mime_overrides.get(extension, DEFAULT_MIME.get(extension, BINARY_MIME))
    if mime is not None:
        headers["Content-Type"] = mime
    if profile.cache_control is not None:
        headers["Cache-Control"] = profile.cache_control
    return Response(HTTPStatus.OK, headers, file)


def index_files(root: Path) -> dict[str, Path]:
    files = {}
    for directory, _, filenames in root.walk():
        for filename in filenames:
            path = directory / filename
            if not path.is_symlink() and path.is_file():
                files[path.relative_to(root).as_posix()] = path
    return files


class HostRequestHandler(BaseHTTPRequestHandler):
    def __init__(self, *args, profile: HostProfile, files: Mapping[str, Path], prefix: str) -> None:
        self.profile = profile
        self.files = files
        self.prefix = prefix
        super().__init__(*args)

    def do_GET(self) -> None:
        self.serve(send_body=True)

    def do_HEAD(self) -> None:
        self.serve(send_body=False)

    def send_response_headers(self, status: HTTPStatus, headers: Mapping[str, str]) -> None:
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name, value)
        self.end_headers()

    def serve(self, *, send_body: bool) -> None:
        result = resolve_request(self.path, self.profile, self.files, self.prefix)
        if result.file is None:
            self.send_response_headers(result.status, {**result.headers, "Content-Length": "0"})
            return
        try:
            stream = result.file.open("rb")
        except OSError:
            status = HTTPStatus.FORBIDDEN if self.path.partition("?")[0] == self.prefix else HTTPStatus.NOT_FOUND
            self.send_response_headers(status, {"Content-Length": "0"})
            return
        with stream:
            metadata = os.fstat(stream.fileno())
            self.send_response_headers(result.status, {
                **result.headers,
                "Content-Length": str(metadata.st_size),
                "Last-Modified": formatdate(metadata.st_mtime, usegmt=True),
            })
            if send_body:
                shutil.copyfileobj(stream, self.wfile)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("folder", type=Path)
    parser.add_argument("--port", type=int, default=8642)
    parser.add_argument("--prefix", default=DEFAULT_PREFIX)
    parser.add_argument("--profile", type=Path)
    args = parser.parse_args()

    if not args.folder.is_dir():
        parser.error(f"папка не найдена: {args.folder}")
    try:
        prefix = normalize_prefix(args.prefix)
        profile = parse_profile(json.loads(args.profile.read_text(encoding="utf-8"))) if args.profile else DEFAULT_PROFILE
    except (OSError, ValueError) as error:
        parser.error(str(error))

    handler = partial(HostRequestHandler, profile=profile, files=index_files(args.folder.resolve()), prefix=prefix)
    with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
        print(f"http://127.0.0.1:{server.server_port}{prefix}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
