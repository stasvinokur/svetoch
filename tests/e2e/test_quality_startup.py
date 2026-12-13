import pytest
from playwright.sync_api import expect, sync_playwright


WEBGL_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]


def test_query_forces_low_and_limits_backbuffer(demo_url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=WEBGL_ARGS)
        page = browser.new_page(viewport={"width": 1100, "height": 760}, device_scale_factor=3)
        page.goto(f"{demo_url}?q=low&preset=medium&skipintro=1")
        preset = page.locator('#game-menu fieldset[aria-label="Пресет"]')
        expect(preset.locator('input[value="low"]')).to_be_checked()
        expect(preset).to_have_attribute("data-step", "2")
        page.wait_for_function("document.querySelector('.render-stats').textContent.includes('RGBA')")
        width, height, css_width = page.locator("canvas").evaluate(
            "(canvas) => [canvas.width, canvas.height, canvas.getBoundingClientRect().width]"
        )
        assert width * height <= 2_100_000
        assert width < css_width * 3
        browser.close()


@pytest.mark.parametrize("has_video", [False, True])
def test_disabled_webgl_displays_fallback(demo_url, has_video):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=["--disable-webgl", "--disable-webgl2"])
        page = browser.new_page()
        if has_video:
            # demo_url serves the Vite build without the release bootstrap.
            page.add_init_script("""window.__SVETOCH_BUILD__ = {
                version: "1.0.0", commit: "a1b2c3d", entry: "game.js", hasVideo: true
            }""")
        page.goto(demo_url)
        status = page.get_by_role("status")
        expect(status).to_contain_text("Нет WebGL2")
        expect(status).to_contain_text("аппаратное ускорение")
        if has_video:
            video = status.get_by_role("link", name="Видео демоверсии", exact=True)
            expect(video).to_be_visible()
            expect(video).to_have_attribute("href", "svetoch-video.mp4")
        else:
            expect(status.get_by_role("link")).to_have_count(0)
        expect(page.locator("canvas")).to_be_hidden()
        browser.close()
