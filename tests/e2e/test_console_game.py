from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect

from test_gi_sandbox import gi_page, luminance


def start_zone(page, demo_url):
    page.goto(f"{demo_url}?q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)


def run_cell(page, code):
    prompt = page.get_by_role("textbox", name="Код Python")
    prompt.fill(code)
    prompt.press("Enter")


def python_ready(page):
    expect(page.get_by_text("Python готов · свой сервер", exact=True)).to_be_visible(timeout=30_000)


def test_console_loads_on_demand_and_pauses_only_game_input(demo_url, gi_page):
    page, errors = gi_page
    requests = []
    page.on("request", lambda request: requests.append(urlparse(request.url)))
    wasm = Path(__file__).resolve().parents[2] / "dist/py/314.0.8/pyodide.asm.wasm"
    page.route("**/py/314.0.8/pyodide.asm.wasm",
               lambda route: route.fulfill(path=wasm, content_type="application/octet-stream"))

    start_zone(page, demo_url)
    assert not any("/py/" in url.path or url.hostname == "cdn.jsdelivr.net" for url in requests)

    # The physical code stays Backquote on a Russian layout.
    page.evaluate("""window.dispatchEvent(new KeyboardEvent('keydown', {
        code: 'Backquote', key: 'ё', bubbles: true, cancelable: true
    }))""")
    prompt = page.get_by_role("textbox", name="Код Python")
    expect(prompt).to_be_focused()
    player_x, frames = page.evaluate("[window.__SVETOCH_ZONE__.playerX, window.giProbe.frames]")
    page.keyboard.down("d")
    try:
        page.wait_for_function("(frame) => window.giProbe.frames >= frame + 5", arg=frames, timeout=30_000)
    finally:
        page.keyboard.up("d")
    expect(prompt).to_have_value("d")
    assert page.evaluate("window.__SVETOCH_ZONE__.playerX") == player_x
    page.keyboard.press("Escape")
    expect(prompt).to_be_hidden()
    expect(page.locator("canvas")).to_be_focused()

    page.evaluate("""window.dispatchEvent(new KeyboardEvent('keydown', {
        code: 'IntlBackslash', key: '\\\\', bubbles: true, cancelable: true
    }))""")
    expect(prompt).to_be_focused()
    page.keyboard.press("Backquote")
    expect(prompt).to_be_hidden()
    page.get_by_role("button", name="~ Консоль").click()
    expect(prompt).to_be_focused()
    python_ready(page)
    assert any(url.path.endswith("/py/314.0.8/pyodide.js") for url in requests)
    assert not any(url.hostname == "cdn.jsdelivr.net" for url in requests)
    assert errors == []


def test_python_light_brightens_frame_and_clear_removes_it(demo_url, gi_page):
    page, errors = gi_page
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    python_ready(page)
    camera_y = page.evaluate("window.__SVETOCH_ZONE__.cameraY")
    # Nearby air by the floor. The rectangle starts outside the disk itself.
    region = (220, int(330 - camera_y), 25, 16)
    before = luminance(page, *region)
    run_cell(page, 'world.light(25, 41.5, color="white", radius=2, power=1.15)')
    expect(page.get_by_role("log").get_by_text("1", exact=True)).to_be_visible()
    lit = luminance(page, *region)
    assert lit > before + 5

    # A weak disk against the lit backdrop used to look like a dark occluder.
    core = (220, int(330 - camera_y), 4, 4)
    backdrop = luminance(page, *core)
    python_ready(page)
    run_cell(page, 'world.light(27.75, 41.5, color="white", radius=0.25, power=0.04)')
    python_ready(page)
    assert luminance(page, *core) >= backdrop - 2

    run_cell(page, "world.clear()")
    python_ready(page)
    frames = page.evaluate("window.giProbe.frames")
    page.wait_for_function("(frame) => window.giProbe.frames >= frame + 5", arg=frames, timeout=30_000)
    assert luminance(page, *region) < lit - 5
    run_cell(page, 'world.flare(color=kelvin(4000))')
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 1")
    assert errors == []


def test_python_error_keeps_rendering_and_ctrl_c_restarts_worker(demo_url, gi_page):
    page, errors = gi_page
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    python_ready(page)
    run_cell(page, "wrold.light()")
    log = page.get_by_role("log")
    expect(log.get_by_text("NameError", exact=False)).to_contain_text("did you mean")
    python_ready(page)
    run_cell(page, "while True: pass")
    expect(page.get_by_role("button", name="Стоп")).to_be_enabled()
    frames = page.evaluate("window.giProbe.frames")
    page.wait_for_function("(frame) => window.giProbe.frames > frame + 2", arg=frames, timeout=30_000)
    page.keyboard.press("Control+c")
    expect(log.get_by_text("Выполнение остановлено.", exact=False)).to_be_visible()
    python_ready(page)
    run_cell(page, "1 + 1")
    expect(log.get_by_text("2", exact=True)).to_be_visible()
    assert errors == []


def test_py_lite_works_when_both_download_sources_are_blocked(demo_url, gi_page):
    page, _ = gi_page
    page.route("**/py/**", lambda route: route.abort())
    page.route("https://cdn.jsdelivr.net/**", lambda route: route.abort())
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    expect(page.get_by_role("button", name="Повторить")).to_be_visible(timeout=25_000)
    run_cell(page, 'world.flare(color=hsv(180, 1, 1))')
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 1")
    run_cell(page, "world.clear()")
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 0")
    run_cell(page, "print(42)")
    expect(page.get_by_role("log").get_by_text("доступен после загрузки Python", exact=False)).to_be_visible()
