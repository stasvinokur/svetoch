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


def test_disabled_webgl_displays_fallback(demo_url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=["--disable-webgl", "--disable-webgl2"])
        page = browser.new_page()
        page.goto(demo_url)
        status = page.get_by_role("status")
        expect(status).to_contain_text("Нет WebGL2")
        expect(status).to_contain_text("аппаратное ускорение")
        expect(page.get_by_role("link", name="Видео демоверсии", exact=False)).to_be_visible()
        expect(page.locator("canvas")).to_be_hidden()
        browser.close()
