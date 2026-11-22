"""Smoke-test a live release URL or an unpacked release ZIP."""

import argparse
import json
import os
import sys
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from functools import partial
from http.server import ThreadingHTTPServer
from pathlib import Path
from stat import S_ISLNK
from tempfile import TemporaryDirectory
from threading import Thread
from typing import Callable, Iterator, Mapping
from urllib.parse import parse_qs, urljoin, urlsplit
from zipfile import BadZipFile, ZipFile

from playwright.sync_api import ConsoleMessage, Error, Page, Playwright, Request, Response, sync_playwright


if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tools.package import check_name
from tools.serve_like_host import DEFAULT_PREFIX, DEFAULT_PROFILE, HOST_ZIP_TIMEZONE, HostRequestHandler, index_files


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
        visible(canvas) && globalThis.__svetochSmokeDrawn.has(canvas))) return 'rendered';

    const unsupported = /браузер с поддержкой WebGL\s*2|нет (?:поддержки )?WebGL\s*2|WebGL\s*2 (?:недоступен|не поддерживается)/i;
    if ([...document.querySelectorAll('[role="status"], [role="alert"], p')].some(element =>
        visible(element) && unsupported.test(element.textContent))) return 'no-webgl2';
    return false;
}
"""


class SmokeFailure(ValueError):
    pass


class Rendering(StrEnum):
    FRAME = "rendered"
    NO_WEBGL2 = "no-webgl2"


BUILD_FIELDS = ("version", "commit", "entry")


@dataclass(frozen=True)
class PageReport:
    build: dict
    version_url: str
    rendering: Rendering


def unpack_archive(archive: Path, destination: Path) -> None:
    with ZipFile(archive) as zipped:
        names = set()
        timestamps = {}
        for member in zipped.infolist():
            name = member.filename.removesuffix("/")
            check_name(name)
            if name in names or S_ISLNK(member.external_attr >> 16):
                raise ValueError(f"Недопустимая запись в ZIP: {member.filename}")
            names.add(name)
            timestamps[name] = datetime(*member.date_time, tzinfo=HOST_ZIP_TIMEZONE).timestamp()
        zipped.extractall(destination)
        for name, timestamp in timestamps.items():
            os.utime(destination / name, (timestamp, timestamp))


def archive_build(archive: Path) -> dict[str, str]:
    with ZipFile(archive) as zipped:
        try:
            data = json.loads(zipped.read("version.json"))
        except KeyError as error:
            raise SmokeFailure("В ZIP отсутствует version.json") from error
    if not isinstance(data, dict) or not all(isinstance(data.get(key), str) and data[key] for key in BUILD_FIELDS):
        raise SmokeFailure("В version.json из ZIP нужны version, commit и entry")
    return {key: data[key] for key in BUILD_FIELDS}


def check_build(expected: Mapping[str, str], build: object) -> None:
    actual = {key: build.get(key) for key in BUILD_FIELDS} if isinstance(build, dict) else build
    if expected != actual:
        raise SmokeFailure(
            f"Ожидалось {json.dumps(dict(expected), ensure_ascii=False)}. "
            f"Получено {json.dumps(actual, ensure_ascii=False)}."
        )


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


def check_navigation(
    page: Page, navigate: Callable[[], Response | None], expected: Mapping[str, str] | None = None,
) -> PageReport:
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
        if expected is not None:
            check_build(expected, build)
        if not isinstance(build, dict) or not all(isinstance(build.get(key), str) for key in (*BUILD_FIELDS, "date")):
            raise SmokeFailure("В version.json отсутствуют данные сборки")

        # The game screen hides the loader badge once its styles load, so wait for the label, not visibility.
        badge = page.locator("#svetoch-build")
        page.wait_for_function("document.getElementById('svetoch-build')?.textContent !== ''")
        if page.evaluate("globalThis.__SVETOCH_BUILD__") != build:
            raise SmokeFailure("__SVETOCH_BUILD__ не совпадает с version.json")
        date = ".".join(reversed(build["date"][:10].split("-")))
        label = f'v{build["version"]} · {build["commit"]} · {date}'
        if badge.get_attribute("hidden") is not None or badge.text_content() != label or label not in logs:
            raise SmokeFailure("Версия на плашке или в консоли не совпадает с version.json")

        page.locator("#svetoch-loading").wait_for(state="hidden")
        rendering = Rendering(page.wait_for_function(RENDER_OUTCOME).json_value())
        # On the game screen the badge would cover the touch buttons; the title and menu show the version.
        if page.locator("main.game-screen").count() and badge.is_visible():
            raise SmokeFailure("Плашка загрузчика видна поверх игрового экрана")
    except SmokeFailure:
        raise
    except (Error, ValueError) as error:
        raise SmokeFailure(" | ".join(errors) if errors else str(error)) from error
    finally:
        for event, listener in listeners.items():
            page.remove_listener(event, listener)
    if errors:
        raise SmokeFailure(" | ".join(errors))
    return PageReport(build, version.url, rendering)


def smoke_browser(playwright: Playwright, name: str, url: str, expected: Mapping[str, str]) -> PageReport:
    browser = getattr(playwright, name).launch(args=BROWSER_ARGS[name])
    try:
        page = browser.new_page()
        page.set_default_timeout(15_000)
        page.add_init_script(RENDER_PROBE)
        return check_navigation(page, lambda: page.goto(url, wait_until="domcontentloaded"), expected)
    finally:
        browser.close()


def smoke_url(url: str, browsers: list[str], expected: Mapping[str, str], *, strict: bool = False) -> int:
    print(f"Проверяем {url}", flush=True)
    print(f'{"Браузер":<10}  {"Итог":<5}  Причина', flush=True)
    failed = False
    rendered = 0
    with sync_playwright() as playwright:
        for name in browsers:
            try:
                report = smoke_browser(playwright, name, url, expected)
            except (Error, SmokeFailure) as error:
                failed = True
                reason = " ".join(str(error).split())
                print(f"{name:<10}  {'FAIL':<5}  {reason}", flush=True)
            else:
                if report.rendering == Rendering.FRAME:
                    rendered += 1
                    print(f"{name:<10}  {'OK':<5}  canvas отрисован", flush=True)
                else:
                    print(f"{name:<10}  {'SKIP':<5}  WebGL2 недоступен, показано сообщение", flush=True)
    if not rendered:
        print("Ни один браузер не отрисовал кадр", file=sys.stderr)
    elif strict and rendered != len(browsers):
        print("В строгом режиме кадр должен отрисоваться в каждом браузере", file=sys.stderr)
    return int(failed or not rendered or (strict and rendered != len(browsers)))


def main() -> int:
    parser = argparse.ArgumentParser(description="Проверить ZIP релиза или URL в Playwright")
    parser.add_argument("url", nargs="?")
    parser.add_argument("--zip", type=Path, metavar="ПУТЬ", help="ZIP для локальной проверки или эталон для URL")
    parser.add_argument("--version", help="ожидаемая версия живой сборки")
    parser.add_argument("--commit", help="ожидаемый коммит живой сборки")
    parser.add_argument("--entry", help="ожидаемый путь к entry живой сборки")
    parser.add_argument("--browser", choices=BROWSER_ARGS, help="проверить один браузер")
    parser.add_argument("--strict", action="store_true",
                        help="требовать кадр во всех выбранных браузерах (по умолчанию без --browser)")
    args = parser.parse_args()
    browsers = [args.browser] if args.browser else list(BROWSER_ARGS)
    strict = args.strict or args.browser is None
    flags = {key: getattr(args, key) for key in BUILD_FIELDS}
    if args.zip is not None and any(value is not None for value in flags.values()):
        parser.error("используйте --zip или --version, --commit и --entry")
    if args.url is not None:
        url = urlsplit(args.url)
        if url.scheme not in {"http", "https"} or not url.netloc:
            parser.error("ожидался полный URL с http:// или https://")
        if args.zip is None and not all(flags.values()):
            parser.error("для живого URL укажите --zip или все три флага --version, --commit и --entry")
    elif args.zip is None:
        parser.error("укажите URL или --zip")

    try:
        expected = archive_build(args.zip) if args.zip is not None else flags
        if args.url is not None:
            return smoke_url(args.url, browsers, expected, strict=strict)
        with TemporaryDirectory(prefix="svetoch-smoke-") as temporary:
            destination = Path(temporary)
            unpack_archive(args.zip, destination)
            with serve_build(index_files(destination)) as url:
                return smoke_url(url, browsers, expected, strict=strict)
    except (OSError, ValueError, BadZipFile, Error) as error:
        print(f"Не удалось выполнить smoke: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
