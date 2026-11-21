from playwright.sync_api import expect

from test_gi_sandbox import canvas_point, gi_page
from test_zone4_dawn import DAWN, wait_at_x


# Locate the moving flare from P2 and sample the same frame at P11.
# The 3×3 sprite covers the center. The two inner points sample its GI disk.
FLARE_SKY_PROBE = """
(() => {
    const gl = WebGL2RenderingContext.prototype;
    const upload = gl.bufferSubData;
    const draw = gl.drawArrays;
    let flare = null;
    window.flareSkySample = null;
    gl.bufferSubData = function (...args) {
        upload.apply(this, args);
        if (args[0] !== this.ARRAY_BUFFER || window.__SVETOCH_ZONE__?.activeFlares !== 1) return;
        const program = this.getParameter(this.CURRENT_PROGRAM);
        if (!program) return;
        const origin = this.getUniformLocation(program, "uZoneOrigin");
        if (!origin) return;
        flare = null;
        const [zoneX, zoneY] = this.getUniform(program, origin);
        const [, , disks, start, length] = args;
        for (let i = start; i < start + length; i += 6) {
            const [x, y, radius] = disks.subarray(i, i + 3);
            if (radius === 7) flare = { x, y, worldX: x + zoneX, worldY: y + zoneY };
        }
    };
    gl.drawArrays = function (...args) {
        draw.apply(this, args);
        if (!flare || window.flareSkySample || this.getParameter(this.DRAW_FRAMEBUFFER_BINDING) !== null) return;
        const { x, y, worldX, worldY } = flare;
        if (worldY < 280 || worldY > 300) return;
        const zone = window.__SVETOCH_ZONE__;
        const material = zone.materialAt(Math.floor(worldX), 160);
        if (![-12, -5, 0, 5, 12].every(dx => zone.materialAt(Math.floor(worldX + dx), Math.floor(worldY)) === material)) return;

        const program = this.getParameter(this.CURRENT_PROGRAM);
        const [viewX, viewY] = this.getUniform(program, this.getUniformLocation(program, "uViewOffset"));
        const w = this.drawingBufferWidth, h = this.drawingBufferHeight;
        const row = Math.floor((360 - y + viewY) * h / 360);
        const rgbAt = dx => {
            const column = Math.floor((x - viewX + dx) * w / 640);
            const pixel = new Uint8Array(4);
            this.readPixels(column, row, 1, 1, this.RGBA, this.UNSIGNED_BYTE, pixel);
            return Array.from(pixel.slice(0, 3));
        };
        const leftSky = rgbAt(-12), rightSky = rgbAt(12);
        // Reject rows on the edge of a parallax ridge.
        if (leftSky.some((value, i) => Math.abs(value - rightSky[i]) > 3)) return;
        window.flareSkySample = { leftSky, rightSky, leftDisk: rgbAt(-5), rightDisk: rgbAt(5), core: rgbAt(0) };
    };
})();
"""


def test_a_thrown_flare_preserves_the_dawn_sky_inside_its_disk(demo_url, gi_page):
    page, errors = gi_page
    page.add_init_script(FLARE_SKY_PROBE)
    page.goto(f"{demo_url}{DAWN}")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.locator("canvas").focus()
    page.keyboard.down("KeyD")
    try:
        wait_at_x(page, 312)
        page.keyboard.down("Space")
        try:
            wait_at_x(page, 366)
        finally:
            page.keyboard.up("Space")
    finally:
        page.keyboard.up("KeyD")
    page.wait_for_function("Math.abs(window.__SVETOCH_ZONE__.playerY - 336) < 1", timeout=45_000)
    player_x = page.evaluate("window.__SVETOCH_ZONE__.playerX - window.__SVETOCH_ZONE__.cameraX")
    page.mouse.click(*canvas_point(page, player_x, 140))
    page.wait_for_function("window.flareSkySample !== null", timeout=45_000)
    sample = page.evaluate("window.flareSkySample")
    assert sample["core"][0] > 190
    for disk, sky in [("leftDisk", "leftSky"), ("rightDisk", "rightSky")]:
        reference = sample[sky]
        assert reference[2] > 35 and reference[2] > reference[0] + 8
        assert max(abs(a - b) for a, b in zip(sample[disk], reference, strict=True)) <= 6, sample
    expect(page.locator(".render-stats")).to_contain_text("RGBA8")
    assert errors == []
