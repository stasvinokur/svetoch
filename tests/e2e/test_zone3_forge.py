from playwright.sync_api import expect

from test_gi_sandbox import gi_page, luminance


FORGE = "?zone=zone3&q=potato&fmt=8&skipintro=1"


def test_menu_opens_the_forge_in_the_same_document(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?zone=zone2&q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.evaluate("window.originalCanvas = document.querySelector('canvas')")
    page.keyboard.press("Escape")
    menu = page.get_by_role("dialog", name="Меню", exact=True)
    menu.get_by_role("button", name="III. Лавовая кузня", exact=True).click()
    page.wait_for_function("window.__SVETOCH_ZONE__?.id === 'zone3'", timeout=45_000)
    expect(menu).to_be_hidden()
    frames = page.evaluate("window.giProbe.frames")
    page.wait_for_function("(n) => window.giProbe.frames >= n + 2", arg=frames, timeout=45_000)
    assert page.evaluate("window.originalCanvas === document.querySelector('canvas')")
    assert page.evaluate("window.originalCanvas.getContext('webgl2').getError()") == 0
    assert errors == []


def test_the_river_lights_the_air_above_it(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}{FORGE}")
    page.wait_for_function("window.giProbe.frames >= 8", timeout=45_000)
    cx, cy = page.evaluate("[window.__SVETOCH_ZONE__.cameraX, window.__SVETOCH_ZONE__.cameraY]")
    # Sample equal air rectangles, well clear of the material surface and the hero.
    over_lava = luminance(page, int(380 - cx), int(323 - cy), 24, 16)
    over_stone = luminance(page, int(235 - cx), int(323 - cy), 24, 16)
    assert over_lava > over_stone + 6
    assert errors == []


def wait_at_x(page, x):
    page.wait_for_function("(x) => window.__SVETOCH_ZONE__.playerX >= x", arg=x, timeout=90_000)


def jump_at(page, x):
    wait_at_x(page, x)
    page.keyboard.down("Space")
    try:
        wait_at_x(page, x + 46)
    finally:
        page.keyboard.up("Space")


def test_the_hot_hammer_lights_nearby_air_as_it_swings(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}{FORGE}")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.locator("canvas").focus()
    page.keyboard.down("KeyD")
    try:
        for x in (360, 472, 584, 720, 956):
            jump_at(page, x)
        wait_at_x(page, 1144)
    finally:
        page.keyboard.up("KeyD")
    page.wait_for_function("window.__SVETOCH_ZONE__.playerY === 344", timeout=25_000)
    cx, cy = page.evaluate("[window.__SVETOCH_ZONE__.cameraX, window.__SVETOCH_ZONE__.cameraY]")
    # Air just left of the head at its left turn (head centre ~1219, 280). The chain
    # runs up and to the right from there, so it never covers this patch.
    patch = (int(1192 - cx), int(276 - cy), 8, 6)

    def at_phase(start, end):
        page.wait_for_function("""([start, end]) => {
            const phase = window.__SVETOCH_ZONE__.elapsed % 4.8;
            return phase >= start && phase < end;
        }""", arg=[start, end], timeout=45_000)
        return luminance(page, *patch)

    far = at_phase(1.0, 1.25)
    near = at_phase(3.4, 3.65)
    assert near > far + 2
    assert errors == []


def test_lever_sparks_add_light_and_the_exit_shows_zone_four_teaser(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}{FORGE}")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.locator("canvas").focus()
    page.keyboard.down("KeyD")
    try:
        for x in (360, 472, 584, 720, 956, 1152, 1264, 1376, 1836, 1996):
            jump_at(page, x)
        wait_at_x(page, 2213)
    finally:
        page.keyboard.up("KeyD")
    expect(page.get_by_text("E — рычаг", exact=True)).to_be_visible()
    cx, cy = page.evaluate("[window.__SVETOCH_ZONE__.cameraX, window.__SVETOCH_ZONE__.cameraY]")
    # The sparks travel through air below this patch during the first 0.3 seconds.
    patch = (int(2201 - cx), int(258 - cy), 30, 12)
    indicator = (int(2222 - cx), int(323 - cy), 4, 4)
    before = luminance(page, *patch)
    unlit = luminance(page, *indicator)
    lever_pixels = """() => {
        const zone = window.__SVETOCH_ZONE__;
        return [zone.materialAt(2206, 310), zone.materialAt(2226, 310), zone.materialAt(2224, 325)];
    }"""
    assert page.evaluate(lever_pixels) == [7, 0, 0]
    page.keyboard.press("KeyE")
    struck_at = page.evaluate("window.__SVETOCH_ZONE__.elapsed")
    page.wait_for_function("(t) => window.__SVETOCH_ZONE__.elapsed >= t + 0.3",
                           arg=struck_at, timeout=25_000)
    assert page.evaluate(lever_pixels) == [0, 7, 8]
    assert luminance(page, *indicator) > unlit + 3
    assert luminance(page, *patch) > before + 2

    page.keyboard.down("KeyD")
    try:
        jump_at(page, 2244)
        wait_at_x(page, 2344)
    finally:
        page.keyboard.up("KeyD")
    page.keyboard.press("KeyE")
    expect(page.get_by_role("heading", name="Зона пройдена", exact=True)).to_be_visible()
    expect(page.get_by_role("button", name="Дальше → IV. Рассвет", exact=True)).to_be_visible()
    assert errors == []


def test_forge_auto_benchmark_publishes_the_completed_tour(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?bench=auto&zone=zone3&seconds=8&skipintro=1")
    page.wait_for_function("window.__SVETOCH_BENCH__ !== undefined", timeout=90_000)
    report = page.evaluate("window.__SVETOCH_BENCH__")
    assert report["mode"] == "auto"
    assert report["durationSeconds"] == 8
    assert report["scene"]["id"] == "zone3"
    assert report["tour"]["progress"] == 1.0
    assert 0 < report["tour"]["emitters"]["p50"] < report["tour"]["emitters"]["max"]
    assert report["tour"]["emitters"]["max"] >= 48
    assert page.evaluate("window.__SVETOCH_ZONE__.playerX") == 2356
    assert errors == []
