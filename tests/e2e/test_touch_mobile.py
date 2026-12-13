import pytest
from playwright.sync_api import expect, sync_playwright

from test_gi_sandbox import WEBGL_ARGS


GAME = "?skipintro=1&q=potato"
TIMEOUT = 45_000


@pytest.fixture
def mobile_page():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=WEBGL_ARGS)

        def new_page(width=915, height=412, mobile=True):
            return browser.new_page(
                viewport={"width": width, "height": height},
                has_touch=mobile,
                is_mobile=mobile,
            )

        yield new_page
        browser.close()


def wait_for_game(page):
    page.wait_for_function("window.__SVETOCH_ZONE__?.elapsed >= 0.15", timeout=TIMEOUT)


def touch_point(button, finger):
    button.scroll_into_view_if_needed()
    box = button.bounding_box()
    return {"x": box["x"] + box["width"] / 2, "y": box["y"] + box["height"] / 2, "id": finger}


@pytest.mark.parametrize(("width", "height"), [(1024, 768), (844, 390)])
def test_landscape_canvas_fits_tablet_and_keeps_phone_framing(demo_url, mobile_page, width, height):
    page = mobile_page(width, height)
    page.goto(f"{demo_url}{GAME}")
    wait_for_game(page)
    box = page.locator("canvas").bounding_box()
    assert box["x"] == pytest.approx(0, abs=0.1)
    assert box["width"] == pytest.approx(width, abs=0.1)
    assert box["height"] == pytest.approx(width * 9 / 16, abs=0.1)
    bottom = box["y"] + box["height"]
    if width / height < 16 / 9:
        assert 0 <= box["y"] < bottom <= height
        assert box["y"] == pytest.approx(height - bottom, abs=0.1)
    else:
        assert box["y"] <= 0
        assert bottom == pytest.approx(height, abs=0.1)


def test_landscape_multitouch_and_tap_to_throw(demo_url, mobile_page):
    page = mobile_page()
    page.goto(f"{demo_url}{GAME}")
    wait_for_game(page)
    controls = page.get_by_role("group", name="Сенсорное управление")
    right = controls.get_by_role("button", name="→", exact=True)
    jump = controls.get_by_role("button", name="Прыжок")
    expect(controls).to_be_visible()
    expect(page.get_by_text("Поверните телефон горизонтально")).to_be_hidden()

    cdp = page.context.new_cdp_session(page)
    x, floor = page.evaluate("[window.__SVETOCH_ZONE__.playerX, window.__SVETOCH_ZONE__.playerY]")
    right_point = touch_point(right, 1)
    jump_point = touch_point(jump, 2)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [right_point]})
    try:
        page.wait_for_function("x => window.__SVETOCH_ZONE__.playerX > x + 5", arg=x, timeout=TIMEOUT)
        x = page.evaluate("window.__SVETOCH_ZONE__.playerX")
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [right_point, jump_point]})
        page.wait_for_function(
            "([x, floor]) => window.__SVETOCH_ZONE__.playerX > x + 2 && window.__SVETOCH_ZONE__.playerY < floor - 3",
            arg=[x, floor],
            timeout=TIMEOUT,
        )
    finally:
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})

    for color in ("Циан", "Красный", "Фиолетовый", "Оранжевый"):
        controls.get_by_role("button", name="Цвет", exact=True).tap()
        expect(page.locator(".zone-color")).to_have_text(color, timeout=TIMEOUT)
    assert page.evaluate("window.__SVETOCH_ZONE__.activeFlares") == 0

    canvas = page.locator("canvas")
    box = canvas.bounding_box()
    canvas.tap(position={"x": box["width"] * 0.55, "y": box["height"] * 0.5})
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 1", timeout=TIMEOUT)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    hud = page.get_by_role("navigation", name="Управление игрой")
    for button in hud.get_by_role("button").all():
        box = button.bounding_box()
        assert box["width"] >= 44 and box["height"] >= 44
    hud.get_by_role("button", name="Esc меню").tap()
    expect(controls).to_be_hidden()
    page.get_by_role("button", name="Продолжить").tap()
    expect(controls).to_be_visible()


def test_portrait_uses_rgba8_and_has_a_tappable_python_console(demo_url, mobile_page):
    page = mobile_page(412, 915)
    page.add_init_script("""
        const getExtension = WebGL2RenderingContext.prototype.getExtension;
        WebGL2RenderingContext.prototype.getExtension = function (name) {
            if (name === "EXT_color_buffer_float" || name === "EXT_color_buffer_half_float") return null;
            return getExtension.call(this, name);
        };
    """)
    page.goto(f"{demo_url}{GAME}")
    wait_for_game(page)
    controls = page.get_by_role("group", name="Сенсорное управление")
    expect(controls).to_be_visible()
    expect(page.get_by_text("Поверните телефон горизонтально")).to_be_visible()
    expect(page.locator(".render-stats")).to_contain_text("RGBA8", timeout=TIMEOUT)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    page.get_by_role("button", name="~ Python (~ Консоль)", exact=True).tap()
    console = page.get_by_role("region", name="Консоль Python")
    expect(console).to_be_visible(timeout=TIMEOUT)
    expect(controls).to_be_hidden()
    box = console.bounding_box()
    assert 0 <= box["x"] < box["x"] + box["width"] <= 412
    assert 0 <= box["y"] < box["y"] + box["height"] <= 915
    prompt = console.get_by_role("textbox", name="Код Python")
    prompt.tap()
    expect(prompt).to_be_focused()
    prompt.fill('world.light(color="red")')
    prompt.press("Enter")
    expect(console.get_by_role("log")).to_contain_text('>>> world.light(color="red")')


@pytest.mark.parametrize("failure", ["context", "error", "rejection"])
def test_failure_before_first_frame_has_retry(demo_url, mobile_page, failure):
    page = mobile_page()
    if failure == "context":
        page.add_init_script("""
            const getContext = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
                if (kind === "webgl2") throw new Error("WebGL init failed");
                return getContext.call(this, kind, ...args);
            };
        """)
    else:
        step = 'throw new Error("First frame failed");' if failure == "error" else (
            'void Promise.reject(new Error("First frame failed"));'
        )
        page.add_init_script(f"""
            const schedule = window.requestAnimationFrame;
            window.requestAnimationFrame = () => schedule.call(window, () => {{
                window.requestAnimationFrame = schedule;
                {step}
            }});
        """)
    page.goto(f"{demo_url}{GAME}")
    screen = page.get_by_role("region", name="Не удалось запустить «Светоч» на этом устройстве")
    expect(screen).to_be_visible(timeout=TIMEOUT)
    expect(screen.get_by_text("Попробуйте Chrome или Firefox на ПК")).to_be_visible()
    expect(screen.get_by_role("button", name="Повторить")).to_be_visible()


def test_desktop_keeps_keyboard_layout_until_first_touch(demo_url, mobile_page):
    page = mobile_page(mobile=False)
    page.goto(f"{demo_url}{GAME}")
    wait_for_game(page)
    expect(page.locator(".touch-controls")).to_have_count(0)
    assert page.evaluate("""() => matchMedia("(pointer: fine)").matches""")
    page.locator("canvas").dispatch_event("pointerdown", {"pointerType": "touch", "bubbles": True, "button": -1})
    expect(page.get_by_role("group", name="Сенсорное управление")).to_be_visible()
