"""Smoke-test a live release URL or an unpacked release ZIP."""

import argparse
import sys
from contextlib import contextmanager
from dataclasses import dataclass
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from stat import S_ISLNK
from tempfile import TemporaryDirectory
from threading import Thread
from typing import Callable, Iterator, Mapping
from urllib.parse import parse_qs, urljoin, urlsplit
from zipfile import BadZipFile, ZipFile

from playwright.sync_api import ConsoleMessage, Error, Page, Request, Response, sync_playwright


if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tools.package import check_name
from tools.serve_like_host import DEFAULT_PREFIX, DEFAULT_PROFILE, HostRequestHandler, index_files


BROWSER_ARGS = {
    "chromium": ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    "firefox": [],
    "webkit": [],
}

RENDER_PROBE = """
(() => {
    const drawn = new WeakSet();
    globalThis.__svetochSmokeDrawn = drawn;
    const gl = globalThis.WebGL2RenderingContext?.prototype;
    if (!gl) return;

    for (const [method, countIndex, instancesIndex] of [
        ["drawArrays", 2, null], ["drawElements", 1, null], ["drawRangeElements", 3, null],
        ["drawArraysInstanced", 2, 3], ["drawElementsInstanced", 1, 4],
    ]) {
        const draw = gl[method];
        gl[method] = function (...args) {
            draw.apply(this, args);
            if (args[countIndex] > 0 && (instancesIndex === null || args[instancesIndex] > 0)
                && !drawn.has(this.canvas) && !this.isContextLost()
                && this.getParameter(this.DRAW_FRAMEBUFFER_BINDING) === null) {
                drawn.add(this.canvas);
            }
        };
    }
})();
"""

RENDER_OUTCOME = r"""
() => {
    function visible(element) {
        const bounds = element.getBoundingClientRect();
        return bounds.width > 0 && bounds.height > 0 && getComputedStyle(element).visibility === 'visible';
    }

    if ([...document.querySelectorAll('canvas')].some(canvas =>
        visible(canvas) && globalThis.__svetochSmokeDrawn.has(canvas))) return 'canvas отрисован';

    const unsupported = /браузер с поддержкой WebGL\s*2|нет (?:поддержки )?WebGL\s*2|WebGL\s*2 (?:недоступен|не поддерживается)/i;
    if ([...document.querySelectorAll('[role="status"], [role="alert"], p')].some(element =>
        visible(element) && unsupported.test(element.textContent))) return 'WebGL2 недоступен, показано сообщение';
    return false;
}
"""


class SmokeFailure(ValueError):
    pass


@dataclass(frozen=True)
class PageReport:
    build: dict
    version_url: str
    rendering: str


def unpack_archive(archive: Path, destination: Path) -> None:
    with ZipFile(archive) as zipped:
        names = set()
        for member in zipped.infolist():
            name = member.filename.removesuffix("/")
            check_name(name)
            if name in names or S_ISLNK(member.external_attr >> 16):
                raise ValueError(f"Недопустимая запись в ZIP: {member.filename}")
            names.add(name)
        zipped.extractall(destination)


@contextmanager
def serve_build(files: Mapping[str, Path]) -> Iterator[str]:
    handler = partial(HostRequestHandler, profile=DEFAULT_PROFILE, files=files, prefix=DEFAULT_PREFIX)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}{DEFAULT_PREFIX}"
        finally:
            server.shutdown()
            thread.join()


def check_navigation(page: Page, navigate: Callable[[], Response | None]) -> PageReport:
    errors = []
    logs = []

    def on_console(message: ConsoleMessage) -> None:
        if message.type == "error":
            errors.append(f"консоль: {message.text}")
        elif message.type == "log":
            logs.append(message.text)

    def on_page_error(error: Error) -> None:
        errors.append(f"ошибка JS: {error}")

    def on_response(response: Response) -> None:
        if response.status >= 400:
            errors.append(f"HTTP {response.status} {response.url}")

    def on_request_failed(request: Request) -> None:
        errors.append(f"запрос не выполнен: {request.url} ({request.failure})")

    listeners = {
        "console": on_console,
        "pageerror": on_page_error,
        "response": on_response,
        "requestfailed": on_request_failed,
    }
    for event, listener in listeners.items():
        page.on(event, listener)
    try:
        with page.expect_response(lambda response: urlsplit(response.url).path.endswith("/version.json")) as pending:
            navigate()
        version = pending.value
        url = urlsplit(version.url)
        timestamp = parse_qs(url.query).get("t", [])
        if (url._replace(query="", fragment="").geturl() != urljoin(page.url, "version.json")
                or len(timestamp) != 1 or not timestamp[0].isdigit()):
            raise SmokeFailure("Ожидался запрос version.json?t=<время> по относительному пути")
        if not version.ok:
            raise SmokeFailure(f"version.json вернул HTTP {version.status}")
        build = version.json()
        if not isinstance(build, dict) or not all(isinstance(build.get(key), str) for key in ("version", "commit", "date")):
            raise SmokeFailure("В version.json отсутствуют данные сборки")

        badge = page.locator("#svetoch-build")
        badge.wait_for(state="visible")
        if page.evaluate("globalThis.__SVETOCH_BUILD__") != build:
            raise SmokeFailure("__SVETOCH_BUILD__ не совпадает с version.json")
        date = ".".join(reversed(build["date"][:10].split("-")))
        label = f'v{build["version"]} · {build["commit"]} · {date}'
        if badge.inner_text() != label or label not in logs:
            raise SmokeFailure("Версия на плашке или в консоли не совпадает с version.json")

        page.locator("#svetoch-loading").wait_for(state="hidden")
        rendering = page.wait_for_function(RENDER_OUTCOME).json_value()
    except (Error, ValueError) as error:
        raise SmokeFailure(" | ".join(errors) if errors else str(error)) from error
    finally:
        for event, listener in listeners.items():
            page.remove_listener(event, listener)
    if errors:
        raise SmokeFailure(" | ".join(errors))
    return PageReport(build, version.url, rendering)


def smoke_url(url: str, browsers: list[str]) -> int:
    print(f"Проверяем {url}", flush=True)
    print(f'{"Браузер":<10}  {"Итог":<5}  Причина', flush=True)
    failed = False
    with sync_playwright() as playwright:
        for name in browsers:
            try:
                browser = getattr(playwright, name).launch(args=BROWSER_ARGS[name])
                try:
                    page = browser.new_page()
                    page.set_default_timeout(15_000)
                    page.add_init_script(RENDER_PROBE)
                    report = check_navigation(page, lambda: page.goto(url, wait_until="domcontentloaded"))
                finally:
                    browser.close()
            except (Error, SmokeFailure) as error:
                failed = True
                reason = " ".join(str(error).split())
                print(f"{name:<10}  {'FAIL':<5}  {reason}", flush=True)
            else:
                print(f"{name:<10}  {'OK':<5}  {report.rendering}", flush=True)
    return int(failed)


def main() -> int:
    parser = argparse.ArgumentParser(description="Проверить ZIP релиза или URL в Playwright")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("url", nargs="?")
    source.add_argument("--zip", type=Path, metavar="ПУТЬ")
    parser.add_argument("--browser", choices=BROWSER_ARGS, help="проверить один браузер")
    args = parser.parse_args()
    browsers = [args.browser] if args.browser else list(BROWSER_ARGS)
    try:
        if args.zip is not None:
            with TemporaryDirectory(prefix="svetoch-smoke-") as temporary:
                destination = Path(temporary)
                unpack_archive(args.zip, destination)
                with serve_build(index_files(destination)) as url:
                    return smoke_url(url, browsers)
        url = urlsplit(args.url)
        if url.scheme not in {"http", "https"} or not url.netloc:
            parser.error("ожидался полный URL с http:// или https://")
        return smoke_url(args.url, browsers)
    except (OSError, ValueError, BadZipFile, Error) as error:
        print(f"Не удалось выполнить smoke: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
