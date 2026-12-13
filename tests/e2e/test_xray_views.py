from io import BytesIO
from itertools import combinations
import json
import re

from PIL import Image, ImageChops
from playwright.sync_api import expect
import pytest

from test_gi_sandbox import canvas_point, gi_page, luminance


def wait_for_frames(page, count=2):
    frame = page.evaluate("window.giProbe.frames")
    page.wait_for_function("target => window.giProbe.frames >= target", arg=frame + count, timeout=45_000)


def screenshot_histogram(canvas, path):
    # The overlay shares the stage with the canvas. Capture only the rendered pixels.
    canvas.screenshot(path=path, style=".xray-panel { visibility: hidden !important; }")
    with Image.open(path) as image:
        counts = image.convert("L").histogram()
    total = sum(counts)
    return [count / total for count in counts]


def histogram_distance(first, second):
    return sum(abs(a - b) for a, b in zip(first, second, strict=True)) * 0.5


def capture_canvas(canvas):
    data = canvas.screenshot(style=".xray-panel { visibility: hidden !important; }")
    with Image.open(BytesIO(data)) as image:
        return image.convert("RGB")


def capture_when(page, canvas, ready, timeout_ms=6_000):
    """Poll canvas captures until `ready` holds: ray overlays follow the cursor a few frames late
    under SwiftShader, so a fixed frame count is flaky."""
    waited = 0
    while True:
        shot = capture_canvas(canvas)
        if ready(shot) or waited >= timeout_ms:
            return shot
        page.wait_for_timeout(100)
        waited += 100


def changed_probe_pixels(before, after, point):
    x, y = point
    box = (
        round((x - 40) * before.width / 640), round((y - 40) * before.height / 360),
        round((x + 40) * before.width / 640), round((y + 40) * before.height / 360),
    )
    difference = ImageChops.difference(before.crop(box), after.crop(box))
    red, green, blue = difference.split()
    histogram = ImageChops.lighter(ImageChops.lighter(red, green), blue).histogram()
    return sum(histogram[13:])


def test_xray_views_capture_distinct_pixels_and_close_to_final(demo_url, gi_page, tmp_path):
    page, errors = gi_page
    url = f"{demo_url}?sandbox&q=low&fmt=8&lights=2"
    page.goto(url)
    wait_for_frames(page)
    canvas = page.locator("canvas")
    panel = page.locator("#xray-timing")
    toggle = page.get_by_role("button", name="F1 Рентген")
    expect(panel).to_be_hidden()
    canvas.focus()
    # Freeze the feedback history so the final image can be compared after closing.
    page.keyboard.press("b")
    expect(page.get_by_text("Отскок выкл")).to_be_visible()
    wait_for_frames(page)
    closed_before = screenshot_histogram(canvas, tmp_path / "closed-before.png")

    page.evaluate("""() => window.addEventListener('keydown', event => {
        if (event.code === 'F1') window.f1Prevented = event.defaultPrevented;
    })""")
    tabs = len(page.context.pages)
    page.keyboard.press("F1")
    expect(panel).to_be_visible()
    expect(toggle).to_have_attribute("aria-expanded", "true")
    assert page.evaluate("window.f1Prevented") is True
    assert len(page.context.pages) == tabs
    assert page.url == url
    expect(panel.get_by_text("Пресет low · RGBA8", exact=False)).to_be_visible()
    expect(panel.get_by_role("rowheader", name="P10 sprites")).to_be_attached()
    page.keyboard.press("Tab")
    expect(panel.get_by_role("button", name="Закрыть рентген")).to_be_focused()
    page.keyboard.press("Tab")
    expect(panel.get_by_role("tab", name="Итог", exact=True)).to_be_focused()
    page.keyboard.press("Home")
    scene = panel.get_by_role("tab", name="Сцена", exact=True)
    expect(scene).to_be_focused()
    expect(scene).to_have_attribute("aria-selected", "true")

    histograms = {}
    for view, label in [("final", "Итог"), ("scene", "Сцена"), ("distance", "Поле расстояний"), ("cascade", "Каскад")]:
        option = panel.get_by_role("tab", name=label, exact=True)
        option.click()
        expect(option).to_have_attribute("aria-selected", "true")
        wait_for_frames(page)
        histograms[view] = screenshot_histogram(canvas, tmp_path / f"{view}.png")
    for first, second in combinations(histograms, 2):
        assert histogram_distance(histograms[first], histograms[second]) > 0.02, (first, second)

    expect(panel.get_by_role("button", name="Предыдущий каскад")).to_be_disabled()
    expect(panel.get_by_text("Каскад 0: 192×120 проб, 4 направлений, интервал [0, 4)", exact=False)).to_be_visible()
    page.keyboard.press("]")
    expect(panel.get_by_text("Каскад 1 из 0–3")).to_be_visible()
    expect(panel.get_by_text("Каскад 1: 96×60 проб, 16 направлений, интервал [4, 20)", exact=False)).to_be_visible()
    panel.get_by_role("button", name="Следующий каскад").click()
    page.keyboard.press("]")
    expect(panel.get_by_role("button", name="Следующий каскад")).to_be_disabled()
    page.keyboard.press("[")
    expect(panel.get_by_text("Каскад 2 из 0–3")).to_be_visible()

    page.keyboard.press("x")
    expect(panel).to_be_hidden()
    wait_for_frames(page)
    closed_after = screenshot_histogram(canvas, tmp_path / "closed-after.png")
    assert histogram_distance(histograms["final"], closed_after) < 0.01
    assert histogram_distance(closed_before, closed_after) < 0.01
    toggle.click()
    expect(panel).to_be_visible()
    toggle.click()
    expect(panel).to_be_hidden()
    assert errors == []


def test_xray_reports_sync_timings_and_game_input_stays_live(demo_url, gi_page):
    page, errors = gi_page
    page.add_init_script("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });")
    page.goto(f"{demo_url}?q=potato&skipintro=1")
    wait_for_frames(page)
    canvas = page.locator("canvas")
    panel = page.locator("#xray-timing")
    canvas.focus()
    page.keyboard.press("x")
    expect(panel).to_be_visible()
    expect(page.locator(".render-stats")).to_contain_text("RGBA")
    panel.get_by_role("tab", name="Сцена", exact=True).click()
    panel.get_by_role("button", name="Эмиссия", exact=True).click()
    expect(panel.get_by_role("button", name="Эмиссия")).to_have_attribute("aria-pressed", "true")
    wait_for_frames(page)

    start_x = page.evaluate("window.__SVETOCH_ZONE__.playerX")
    page.keyboard.press("f")
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 1")
    page.keyboard.down("d")
    try:
        page.wait_for_function("x => window.__SVETOCH_ZONE__.playerX > x + 8", arg=start_x, timeout=45_000)
    finally:
        page.keyboard.up("d")

    measure = panel.get_by_role("button", name="Замерить проходы (с синхронизацией)")
    expect(measure).to_be_enabled(timeout=45_000)
    measure.click()
    expect(panel.get_by_text("Sync-замер завершён.")).to_be_visible(timeout=45_000)
    for name in ["P10 sprites", "P11 post"]:
        expect(panel.get_by_role("row").filter(has_text=name)).to_contain_text("sync-замер")
    timings = panel.get_by_role("table", name="Тайминги проходов")
    expect(timings.locator(".xray-bar")).to_have_count(12)
    expect(timings.locator(".xray-lighting-pass .xray-bar")).to_have_count(6)
    expect(timings.locator(".xray-bar[style*='100%']").first).to_be_visible()
    probe = timings.get_by_role("row").filter(has_text="P12 probe")
    expect(probe.get_by_role("cell", name="async", exact=True)).to_be_visible()
    expect(probe.locator(".xray-bar")).to_have_css("background-image", re.compile("repeating-linear-gradient"))

    panel.get_by_role("button", name="Скопировать отчёт").click()
    fallback = panel.get_by_role("textbox", name="Строка отчёта")
    expect(fallback).to_be_focused()
    line = fallback.input_value()
    assert "\r" not in line and "\n" not in line
    assert fallback.evaluate("field => field.selectionStart === 0 && field.selectionEnd === field.value.length")
    report = json.loads(line)
    # The game screen has no page header any more; the version is shown in the menu footer.
    shown = page.evaluate("document.querySelector('.game-menu-footer > span:last-child').textContent")
    assert shown.removeprefix("v").split(" ")[0] == report["version"]
    assert report["browser"] and report["renderer"]
    assert report["preset"] == "potato"
    assert report["format"] in {"RGBA8", "RGBA16F"}
    assert report["canvas"] == canvas.evaluate("canvas => ({width: canvas.width, height: canvas.height})")
    assert report["timings"]["source"] == "sync-замер"
    assert report["timings"]["passesMs"]["P10 sprites"] >= 0
    assert report["frameP95"]["source"] == "приблизительно (CPU/интервал)"
    assert errors == []


def test_xray_auto_measures_without_gpu_timers(demo_url, gi_page):
    page, errors = gi_page
    page.add_init_script("""(() => {
        const gl = WebGL2RenderingContext.prototype;
        const getExtension = gl.getExtension;
        const readPixels = gl.readPixels;
        window.xraySyncReads = 0;
        gl.getExtension = function (name) {
            return name === 'EXT_disjoint_timer_query_webgl2' ? null : getExtension.call(this, name);
        };
        gl.readPixels = function (...args) {
            window.xraySyncReads++;
            return readPixels.apply(this, args);
        };
    })()""")
    page.goto(f"{demo_url}?sandbox&q=low")
    wait_for_frames(page)
    expect(page.get_by_role("status", include_hidden=True)).to_have_count(1)
    # Startup may read one pixel to wait for the shader warm-up; the frame loop itself never reads back.
    baseline = page.evaluate("window.xraySyncReads")
    assert baseline <= 1
    wait_for_frames(page, 10)
    assert page.evaluate("window.xraySyncReads") == baseline
    page.keyboard.press("F1")
    panel = page.locator("#xray-timing")
    post = panel.get_by_role("row").filter(has_text="P11 post")
    expect(post).to_contain_text("sync-замер", timeout=45_000)
    reads = page.evaluate("window.xraySyncReads")
    assert reads > 0

    # The selects are wrapped in their labels, so the accessible name includes the option text.
    preset = page.locator("label", has_text="Пресет").locator("select")
    frame_format = page.locator("label", has_text="Формат").locator("select")
    for control, value in [(preset, "potato"), (frame_format, "8")]:
        control.select_option(value)
        page.wait_for_function("reads => window.xraySyncReads > reads", arg=reads, timeout=45_000)
        expect(post).to_contain_text("sync-замер", timeout=45_000)
        reads = page.evaluate("window.xraySyncReads")

    page.keyboard.press("F1")
    expect(panel).to_be_hidden()
    preset.select_option("low")
    wait_for_frames(page)
    # Switching presets warms the new pipeline once; the frame loop still never reads back.
    switched = page.evaluate("window.xraySyncReads")
    assert switched <= reads + 1
    wait_for_frames(page, 10)
    assert page.evaluate("window.xraySyncReads") == switched
    assert errors == []


def test_xray_defers_selection_during_context_loss(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?skipintro=1&q=potato&fmt=8")
    wait_for_frames(page)
    panel = page.locator("#xray-timing")
    page.keyboard.press("F1")
    expect(panel).to_be_visible(timeout=45_000)
    page.evaluate("""() => {
        const gl = window.giProbe.canvas.getContext("webgl2");
        window.contextLoss = gl.getExtension("WEBGL_lose_context");
        window.contextLoss.loseContext();
    }""")
    page.wait_for_function("window.giProbe.lost", timeout=15_000)
    panel.get_by_role("tab", name="Каскад", exact=True).click()
    cascade = panel.get_by_role("slider", name="Индекс каскада")
    cascade.press("ArrowRight")
    expect(cascade).to_have_value("1")
    panel.get_by_role("button", name="Закрыть рентген").click()
    expect(panel).to_be_hidden()
    page.keyboard.press("F1")
    panel.get_by_role("tab", name="JFA по шагам").click()
    jump = panel.get_by_role("slider", name="Шаг прыжка JFA")
    jump.press("ArrowRight")
    expect(jump).to_have_value("1")

    page.evaluate("window.contextLoss.restoreContext()")
    page.wait_for_function("window.giProbe.restored", timeout=45_000)
    wait_for_frames(page)
    expect(panel.get_by_role("tab", name="JFA по шагам")).to_have_attribute("aria-selected", "true")
    expect(jump).to_have_value("1")
    assert page.evaluate("window.giProbe.canvas.getContext('webgl2').getError()") == 0
    assert errors == []


def test_xray_renders_jump_steps_far_cascades_and_normals(demo_url, gi_page, tmp_path):
    page, errors = gi_page
    page.goto(f"{demo_url}?skipintro=1&sandbox&q=low&fmt=8&lights=4")
    wait_for_frames(page)
    canvas = page.locator("canvas")
    panel = page.locator("#xray-timing")
    page.keyboard.press("F1")
    expect(panel).to_be_visible()

    histograms = {}
    for label, name in [("JFA по шагам", "jfa"), ("Только каскады ≥ k", "indirect"), ("Нормали", "normals")]:
        panel.get_by_role("tab", name=label, exact=True).click()
        if name == "indirect":
            panel.get_by_role("slider", name="Индекс каскада").press("ArrowRight")
        wait_for_frames(page)
        image = screenshot_histogram(canvas, tmp_path / f"{name}.png")
        assert sum(value > 0.0001 for value in image) > 3
        histograms[name] = image

    panel.get_by_role("tab", name="JFA по шагам").click()
    panel.get_by_role("slider", name="Шаг прыжка JFA").press("End")
    expect(panel.get_by_text("Прыжок 1 ячейка", exact=False)).to_be_visible()
    wait_for_frames(page)
    last_jump = screenshot_histogram(canvas, tmp_path / "jfa-last.png")
    assert histogram_distance(histograms["jfa"], last_jump) > 0.01
    for first, second in combinations(histograms, 2):
        assert histogram_distance(histograms[first], histograms[second]) > 0.02
    assert errors == []


@pytest.mark.parametrize(("quality", "format_arg", "pixel_format"),
                         [("low", "&fmt=8", "RGBA8"), ("medium", "", "RGBA16F")])
def test_xray_probe_rays_follow_the_cursor(demo_url, gi_page, quality, format_arg, pixel_format):
    page, errors = gi_page
    page.goto(f"{demo_url}?sandbox&q={quality}{format_arg}&seed=1&lights=0")
    wait_for_frames(page)
    if pixel_format == "RGBA16F" and "RGBA8" in page.locator(".render-stats").inner_text():
        pytest.skip("RGBA16F is unavailable in SwiftShader")
    expect(page.locator(".render-stats")).to_contain_text(pixel_format)
    canvas = page.locator("canvas")
    canvas.focus()
    page.keyboard.press("b")
    expect(page.get_by_text("Отскок выкл")).to_be_visible()
    page.keyboard.press("F1")
    panel = page.locator("#xray-timing")
    panel.get_by_role("tab", name="Каскад", exact=True).click()
    panel.get_by_role("slider", name="Индекс каскада").press("ArrowRight")
    expect(panel.get_by_role("slider", name="Индекс каскада")).to_have_value("1")

    # Both probes stay left of the X-ray panel, which covers the right part of the canvas at the
    # default viewport: a pointer over the panel leaves the canvas and clears the rays.
    first, second = (60, 145), (230, 145)
    page.mouse.move(0, 0)
    wait_for_frames(page, 4)
    no_hover = capture_canvas(canvas)
    page.mouse.move(*canvas_point(page, *first))
    first_hover = capture_when(page, canvas, lambda shot: changed_probe_pixels(no_hover, shot, first) > 20)
    page.mouse.move(*canvas_point(page, *second))
    second_hover = capture_when(page, canvas, lambda shot: changed_probe_pixels(first_hover, shot, second) > 20)

    assert changed_probe_pixels(no_hover, first_hover, first) > 20
    assert changed_probe_pixels(first_hover, second_hover, second) > 20
    assert changed_probe_pixels(no_hover, second_hover, second) > 20
    assert changed_probe_pixels(no_hover, second_hover, first) < 5
    assert page.evaluate("window.giProbe.canvas.getContext('webgl2').getError()") == 0
    assert errors == []


def test_xray_stress_lights_change_the_frame_and_report_the_cost(demo_url, gi_page):
    page, errors = gi_page
    page.add_init_script("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });")
    page.goto(f"{demo_url}?skipintro=1&q=potato&fmt=8")
    wait_for_frames(page)
    page.keyboard.press("F1")
    panel = page.locator("#xray-timing")
    expect(panel.get_by_role("row").filter(has_text="P12 probe")).to_contain_text("Асинхронный readback")
    before = luminance(page, 24, 234, 110, 65)
    lights = panel.get_by_role("button", name="100 огней")
    lights.click(timeout=45_000)
    expect(lights).to_have_attribute("aria-pressed", "true")
    wait_for_frames(page, 5)
    lit = luminance(page, 24, 234, 110, 65)
    assert lit > before + 1

    panel.get_by_role("button", name="Скопировать отчёт").click()
    report = json.loads(panel.get_by_role("textbox", name="Строка отчёта").input_value())
    assert report["debug"]["lights100"]["enabled"] is True
    assert report["debug"]["lights100"]["beforeMs"] >= 0
    assert report["debug"]["lights100"]["afterMs"] >= 0
    assert report["debug"]["probeReadback"] == {"everyFrames": 4, "asynchronous": True}
    lights.click()
    expect(lights).to_have_attribute("aria-pressed", "false")
    wait_for_frames(page, 5)
    assert luminance(page, 24, 234, 110, 65) < lit - 1
    assert errors == []
