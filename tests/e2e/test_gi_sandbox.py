import re

import pytest
from playwright.sync_api import expect, sync_playwright


# The default framebuffer is valid until the browser composites the frame.
# Read it in the test hook immediately after P11.
FRAME_PROBE = """
(() => {
    const probe = { canvas: null, sample: null, luminance: null, frames: 0, lost: false, restored: false };
    window.giProbe = probe;
    document.addEventListener("webglcontextlost", event => {
        if (event.target === probe.canvas) probe.lost = true;
    }, true);
    document.addEventListener("webglcontextrestored", event => {
        if (event.target === probe.canvas) probe.restored = true;
    }, true);

    const draw = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function (...args) {
        draw.apply(this, args);
        if (this.isContextLost() || this.getParameter(this.DRAW_FRAMEBUFFER_BINDING) !== null) return;
        probe.canvas ??= this.canvas;
        probe.frames++;
        const sample = probe.sample;
        if (sample && probe.frames >= sample.frame) {
            const { x, y, width, height } = sample;
            const w = this.drawingBufferWidth, h = this.drawingBufferHeight;
            const sw = Math.max(1, Math.round(width * w / 640));
            const sh = Math.max(1, Math.round(height * h / 360));
            const pixels = new Uint8Array(sw * sh * 4);
            this.readPixels(Math.floor(x * w / 640), Math.floor((360 - y - height) * h / 360),
                            sw, sh, this.RGBA, this.UNSIGNED_BYTE, pixels);
            let total = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                total += pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722;
            }
            probe.luminance = total / (sw * sh);
            probe.sample = null;
        }
    };
})();
"""

WEBGL_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


@pytest.fixture
def gi_page():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=WEBGL_ARGS)
        page = browser.new_page(viewport={"width": 720, "height": 600})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
        page.add_init_script(FRAME_PROBE)
        yield page, errors
        browser.close()


def luminance(page, x, y, width, height):
    page.evaluate(
        """([x, y, width, height]) => {
            const probe = window.giProbe;
            probe.luminance = null;
            probe.sample = { x, y, width, height, frame: probe.frames + 2 };
        }""",
        [x, y, width, height],
    )
    page.wait_for_function("window.giProbe.luminance !== null", timeout=45_000)
    return page.evaluate("window.giProbe.luminance")


def canvas_point(page, x, y):
    box = page.locator("canvas").bounding_box()
    return box["x"] + x * box["width"] / 640, box["y"] + y * box["height"] / 360


@pytest.mark.parametrize(("query", "format_re"), [("?sandbox", r"RGBA(8|16F)"), ("?sandbox&fmt=8&preset=low", r"RGBA8")])
def test_sandbox_renders_and_light_brightens_nearby_pixels(demo_url, gi_page, query, format_re):
    page, errors = gi_page
    page.goto(f"{demo_url}{query}")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    expect(page.locator(".render-stats")).to_contain_text(re.compile(format_re))
    assert luminance(page, 142, 140, 50, 50) > 10

    # Measure nearby air only. The sampled rectangle excludes the new disk.
    before = luminance(page, 333, 152, 21, 16)
    page.keyboard.press("Digit2")
    page.mouse.move(*canvas_point(page, 312, 160))
    page.keyboard.press("KeyL")
    after = luminance(page, 333, 152, 21, 16)
    assert after > before + 5
    assert errors == []


def test_restores_painted_world_in_same_canvas(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?sandbox&fmt=8&preset=low")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.get_by_label("Кисть").select_option("4")
    page.keyboard.press("KeyB")
    expect(page.get_by_text("Отскок выкл")).to_be_visible()

    area = (316, 157, 6, 6)
    before = luminance(page, *area)
    page.mouse.move(*canvas_point(page, 302, 160))
    page.mouse.down()
    page.mouse.move(*canvas_point(page, 339, 160), steps=4)
    page.mouse.up()
    painted = luminance(page, *area)
    assert painted > before + 25

    page.evaluate("""() => {
        const canvas = window.giProbe.canvas;
        const extension = canvas.getContext("webgl2").getExtension("WEBGL_lose_context");
        canvas.addEventListener("webglcontextlost", () => setTimeout(() => extension.restoreContext(), 500),
                                { once: true });
        extension.loseContext();
    }""")
    page.wait_for_function("window.giProbe.lost && window.giProbe.restored", timeout=45_000)
    expect(page.get_by_role("status", include_hidden=True)).to_be_hidden()
    assert page.evaluate("window.giProbe.canvas === document.querySelector('canvas')")
    assert luminance(page, *area) == pytest.approx(painted, abs=1)

    page.mouse.move(*canvas_point(page, 319, 160))
    page.mouse.click(*canvas_point(page, 319, 160), button="right")
    assert luminance(page, *area) < painted - 25
    assert errors == []
