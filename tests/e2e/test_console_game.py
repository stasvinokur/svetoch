from io import BytesIO
import json
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image
from playwright.sync_api import expect
import pytest

from test_gi_sandbox import gi_page, luminance


def start_zone(page, demo_url):
    page.goto(f"{demo_url}?q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)


def run_cell(page, code):
    prompt = page.get_by_role("textbox", name="Код Python")
    prompt.fill(code)
    prompt.press("Enter")


def python_ready(page):
    expect(page.get_by_role("region", name="Консоль Python").get_by_text("готов", exact=True)).to_be_visible(timeout=30_000)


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


def test_run_button_echoes_highlighted_code_and_success(demo_url, gi_page):
    page, errors = gi_page
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    python_ready(page)
    console = page.get_by_role("region", name="Консоль Python")
    prompt = console.get_by_role("textbox", name="Код Python")
    prompt.fill("for i in range(1):")
    prompt.press("End")
    prompt.press("Shift+Enter")
    expect(prompt).to_have_value("for i in range(1):\n")
    prompt.press_sequentially("    print(42)")
    console.get_by_role("button", name="Выполнить", exact=True).click()
    log = console.get_by_role("log")
    expect(log.locator(".python-token-keyword").filter(has_text="for")).to_be_visible()
    expect(log.locator(".python-token-continuation")).to_have_text("...")
    expect(log.locator(".python-console-output")).to_have_text("42")
    expect(log.locator(".python-console-success")).to_have_text("Выполнено")
    assert errors == []


def test_py_lite_works_when_own_download_is_blocked(demo_url, gi_page):
    page, _ = gi_page
    page.route(f"{demo_url.rstrip('/')}/py/**", lambda route: route.abort())
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    expect(page.get_by_role("button", name="Повторить")).to_be_visible(timeout=25_000)
    run_cell(page, 'world.flare(color=hsv(180, 1, 1))')
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 1")
    run_cell(page, "world.clear()")
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 0")
    run_cell(page, "print(42)")
    expect(page.get_by_role("log").get_by_text("доступен после загрузки Python", exact=False)).to_be_visible()


def sample_color(page, world_box):
    canvas = page.locator("canvas")
    cx, cy = page.evaluate("[window.__SVETOCH_ZONE__.cameraX, window.__SVETOCH_ZONE__.cameraY]")
    pixels = canvas.screenshot(style="""
        .python-console, .zone-hints { visibility: hidden !important; }
    """)
    with Image.open(BytesIO(pixels)) as shot:
        left, top, right, bottom = world_box
        box = (round((left - cx) * shot.width / 640), round((top - cy) * shot.height / 360),
               round((right - cx) * shot.width / 640), round((bottom - cy) * shot.height / 360))
        rgb = shot.convert("RGB").crop(box)
        return [sum(index * count for index, count in enumerate(channel.histogram())) / (rgb.width * rgb.height)
                for channel in rgb.split()]


@pytest.mark.parametrize(("example", "box", "measure", "delta"), [
    ("Красные стены", (83, 352, 135, 357), lambda r, g, b: r - max(g, b), 6),
    ("Светлячки", (20, 283, 123, 346), lambda r, g, b: 0.2126 * r + 0.7152 * g + 0.0722 * b, 1),
    ("Радуга", (24, 262, 134, 330), lambda r, g, b: 0.2126 * r + 0.7152 * g + 0.0722 * b, 2),
])
def test_one_click_examples_change_the_frame(demo_url, gi_page, example, box, measure, delta):
    page, errors = gi_page
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    python_ready(page)
    before = measure(*sample_color(page, box))
    page.get_by_role("group", name="Примеры Python").get_by_role("button", name=example).click(timeout=30_000)
    python_ready(page)
    frames = page.evaluate("window.giProbe.frames")
    page.wait_for_function("frame => window.giProbe.frames >= frame + 5", arg=frames, timeout=30_000)
    assert measure(*sample_color(page, box)) > before + delta
    assert errors == []


def test_up_arrow_recalls_code_and_down_restores_the_draft(demo_url, gi_page):
    page, errors = gi_page
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    python_ready(page)
    code = 'world.sky("#17253d")'
    run_cell(page, code)
    python_ready(page)
    prompt = page.get_by_role("textbox", name="Код Python")
    prompt.fill("print(")
    prompt.press("ArrowUp")
    expect(prompt).to_have_value(code)
    prompt.press("ArrowDown")
    expect(prompt).to_have_value("print(")
    assert errors == []


def test_timer_receives_state_and_can_be_stopped_while_idle(demo_url, gi_page):
    page, errors = gi_page
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    python_ready(page)
    run_cell(page, 'every(0.2, lambda: print("tick", player.x, gi.stats()["preset"]))')
    log = page.get_by_role("log")
    expect(log.get_by_text("tick 7.5 potato", exact=True).first).to_be_visible(timeout=30_000)
    stop = page.get_by_role("button", name="Стоп")
    expect(stop).to_be_enabled()
    stop.click()
    python_ready(page)
    expect(stop).to_be_disabled()
    assert errors == []


def test_python_can_select_a_preset_and_open_xray(demo_url, gi_page):
    page, errors = gi_page
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    python_ready(page)
    run_cell(page, 'gi.preset = "low"\ngi.view = "cascade"')
    panel = page.locator("#xray-timing")
    expect(panel).to_be_visible(timeout=30_000)
    expect(panel.get_by_role("tab", name="Каскад", exact=True)).to_have_attribute("aria-selected", "true")
    expect(panel.get_by_text("Пресет low · RGBA8", exact=False)).to_be_visible(timeout=30_000)
    assert errors == []


@pytest.mark.parametrize("lite", [False, True])
def test_world_version_matches_the_running_build(demo_url, gi_page, lite):
    page, _ = gi_page
    if lite:
        page.route(f"{demo_url.rstrip('/')}/py/**", lambda route: route.abort())
    start_zone(page, demo_url)
    page.keyboard.press("Backquote")
    if lite:
        expect(page.get_by_role("button", name="Повторить")).to_be_visible(timeout=25_000)
    else:
        python_ready(page)
    expected = page.evaluate("window.__SVETOCH_BUILD__?.version")
    if expected is None:
        package = Path(__file__).resolve().parents[2] / "package.json"
        expected = json.loads(package.read_text(encoding="utf-8"))["version"]
    run_cell(page, "world.version")
    result = json.dumps(expected) if lite else repr(expected)
    expect(page.get_by_role("log").get_by_text(result, exact=True)).to_be_visible()
