from playwright.sync_api import expect, sync_playwright


FRAME_PROBE = """
(() => {
    const probe = { canvas: null, loss: null, restored: false, before: null, after: null,
                    drawsAfterRestore: 0, drawsWhileLost: 0 };
    window.frameProbe = probe;
    document.addEventListener("webglcontextlost", (event) => {
        if (event.target === probe.canvas) probe.loss = event;
    }, true);
    document.addEventListener("webglcontextrestored", (event) => {
        if (event.target === probe.canvas) probe.restored = true;
    }, true);

    const originalDraw = WebGL2RenderingContext.prototype.drawArraysInstanced;
    WebGL2RenderingContext.prototype.drawArraysInstanced = function (...args) {
        originalDraw.apply(this, args);
        probe.canvas ??= this.canvas;
        if (this.canvas !== probe.canvas) return;
        if (this.isContextLost()) {
            probe.drawsWhileLost++;
            return;
        }
        if (probe.restored) probe.drawsAfterRestore++;
        const phase = probe.restored ? "after" : "before";
        if (probe[phase] || (probe.loss && !probe.restored)) return;

        // Read before compositing clears the default framebuffer.
        const pixel = new Uint8Array(4);
        this.readPixels(0, this.drawingBufferHeight - 1, 1, 1, this.RGBA, this.UNSIGNED_BYTE, pixel);
        const background = Array.from(pixel);
        this.readPixels(this.drawingBufferWidth >> 1, this.drawingBufferHeight >> 1,
                        1, 1, this.RGBA, this.UNSIGNED_BYTE, pixel);
        probe[phase] = { background, center: Array.from(pixel) };
    };
})();
"""


def test_recovers_webgl_in_the_same_canvas(demo_url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        )
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
        page.add_init_script(FRAME_PROBE)
        page.goto(f"{demo_url}?lose=1")

        page.wait_for_function("window.frameProbe.before !== null")
        expect(page.get_by_role("status")).to_have_text("Видеокарта сброшена, восстанавливаем…")
        page.wait_for_function("window.frameProbe.loss?.defaultPrevented === true")
        page.wait_for_function("window.frameProbe.after !== null && window.frameProbe.drawsAfterRestore > 1")
        expect(page.get_by_role("status", include_hidden=True)).to_be_hidden()

        result = page.evaluate("""() => ({
            before: window.frameProbe.before,
            after: window.frameProbe.after,
            drawsWhileLost: window.frameProbe.drawsWhileLost,
            sameCanvas: window.frameProbe.canvas === document.querySelector("canvas"),
        })""")
        assert result["sameCanvas"]
        assert result["drawsWhileLost"] == 0
        assert result["before"]["center"] != result["before"]["background"]
        assert result["after"] == result["before"]
        assert errors == []
        browser.close()
