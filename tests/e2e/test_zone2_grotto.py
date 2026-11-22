from playwright.sync_api import expect

from test_gi_sandbox import canvas_point, gi_page, luminance


def test_menu_switches_zones_in_the_same_document_and_canvas(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.evaluate("window.originalCanvas = document.querySelector('canvas')")
    menu = page.get_by_role("dialog", name="Меню")

    for title, zone_id in [("II. Кристальный грот", "zone2"), ("I. Пещера", "zone1"),
                           ("II. Кристальный грот", "zone2")]:
        page.keyboard.press("Escape")
        expect(menu).to_be_visible()
        menu.get_by_role("button", name=title, exact=True).click()
        page.wait_for_function("(id) => window.__SVETOCH_ZONE__?.id === id", arg=zone_id, timeout=45_000)
        expect(menu).to_be_hidden()
        frames = page.evaluate("window.giProbe.frames")
        page.wait_for_function("(n) => window.giProbe.frames >= n + 2", arg=frames, timeout=45_000)
        assert page.evaluate("window.originalCanvas === document.querySelector('canvas')")
        assert page.evaluate("window.originalCanvas.getContext('webgl2').getError()") == 0
    assert errors == []


def test_grotto_points_to_exit_when_player_walks_back_and_forth(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?zone=zone2&q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.locator("canvas").focus()
    expect(page.get_by_text("Пройди грот", exact=True)).to_be_visible()
    direction = page.get_by_text("→ к выходу", exact=True)

    def walk(key, target):
        page.keyboard.down(key)
        try:
            page.wait_for_function(
                "([x, right]) => right ? window.__SVETOCH_ZONE__.playerX >= x"
                " : window.__SVETOCH_ZONE__.playerX <= x",
                arg=[target, key == "KeyD"], timeout=30_000,
            )
        finally:
            page.keyboard.up(key)

    walk("KeyD", 144)
    until = page.evaluate("window.__SVETOCH_ZONE__.elapsed") + 19.5
    expect(direction).to_be_hidden()
    while page.evaluate("window.__SVETOCH_ZONE__.elapsed") < until:
        walk("KeyA", 64)
        walk("KeyD", 112)
    expect(direction).to_be_visible()
    walk("KeyD", 170)
    expect(direction).to_be_hidden()
    assert errors == []


def test_grotto_guides_players_up_the_exit_ledge(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?zone=zone2&q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.locator("canvas").focus()

    # Skip the rest of the route and start below the last step.
    page.keyboard.press("Backquote")
    prompt = page.get_by_role("textbox", name="Код Python")
    prompt.fill("player.teleport(280, 37)")
    prompt.press("Enter")
    expect(page.get_by_role("log").get_by_text("Команды приняты", exact=True)).to_be_visible()
    page.keyboard.press("Escape")
    page.wait_for_function("window.__SVETOCH_ZONE__.playerX === 2240", timeout=25_000)

    approach = page.get_by_text("Выход справа. Встаньте в светящийся проём", exact=True)
    action = page.get_by_text("E — выход", exact=True)
    finished = page.get_by_role("heading", name="Зона пройдена", exact=True)
    expect(approach).to_be_visible()
    expect(action).to_be_hidden()
    page.keyboard.press("KeyE")

    page.keyboard.down("KeyD")
    page.keyboard.down("Space")
    try:
        page.wait_for_function("window.__SVETOCH_ZONE__.playerX >= 2320", timeout=30_000)
    finally:
        page.keyboard.up("Space")
        page.keyboard.up("KeyD")

    expect(approach).to_be_hidden()
    expect(action).to_be_visible()
    expect(finished).to_be_hidden()
    page.keyboard.press("KeyE")
    expect(finished).to_be_visible()
    expect(page.get_by_role("button", name="Дальше → III. Лавовая кузня", exact=True)).to_be_visible()
    assert errors == []


def test_crystal_lights_the_back_wall_after_the_flare_expires(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?zone=zone2&q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.locator("canvas").focus()
    page.keyboard.down("d")
    try:
        page.wait_for_function("window.__SVETOCH_ZONE__.playerX >= 201", timeout=35_000)
    finally:
        page.keyboard.up("d")

    player_x, camera_x, camera_y = page.evaluate(
        "(() => { const z = window.__SVETOCH_ZONE__; return [z.playerX, z.cameraX, z.cameraY]; })()"
    )
    assert abs(player_x - 204) < 9
    hint = page.locator(".zone-hint").filter(has_text="Кристалл загорается")
    expect(hint).to_be_visible()
    # First crystal at (204, 348), behind the stone divider. Sample air beside it.
    region = (int(213 - camera_x), int(341 - camera_y), 16, 11)
    before = luminance(page, *region)
    # Throw at the floor directly below the crystal, so the flare settles nearby.
    page.mouse.click(*canvas_point(page, player_x - camera_x, 376 - camera_y))
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 1", timeout=15_000)
    expect(hint).to_be_hidden(timeout=25_000)
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 0", timeout=90_000)
    assert luminance(page, *region) > before + 2

    extinguished_at = page.evaluate("window.__SVETOCH_ZONE__.elapsed")
    page.wait_for_function("(time) => window.__SVETOCH_ZONE__.elapsed >= time + 7",
                           arg=extinguished_at, timeout=50_000)
    assert luminance(page, *region) < before + 2
    assert errors == []


def test_e_strike_brightens_the_first_crystal(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?zone=zone2&q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    canvas = page.locator("canvas")
    canvas.focus()
    page.keyboard.down("d")
    try:
        page.wait_for_function("window.__SVETOCH_ZONE__.playerX >= 201", timeout=35_000)
    finally:
        page.keyboard.up("d")

    player_x, camera_x, camera_y = page.evaluate(
        "(() => { const z = window.__SVETOCH_ZONE__; return [z.playerX, z.cameraX, z.cameraY]; })()"
    )
    assert abs(player_x - 204) < 9
    hint = page.locator(".zone-hint").filter(has_text="Кристалл загорается")
    expect(hint).to_be_visible()
    page.mouse.move(*canvas_point(page, 204 - camera_x, 348 - camera_y))
    region = (int(198 - camera_x), int(340 - camera_y), 13, 12)
    before = luminance(page, *region)

    page.keyboard.press("KeyE")
    struck_at = page.evaluate("window.__SVETOCH_ZONE__.elapsed")
    page.wait_for_function("(time) => window.__SVETOCH_ZONE__.elapsed >= time + 0.5",
                           arg=struck_at, timeout=25_000)
    assert luminance(page, *region) > before + 2
    expect(hint).to_be_hidden()
    assert errors == []


def test_grotto_auto_benchmark_publishes_the_completed_tour(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?bench=auto&zone=zone2&seconds=8&skipintro=1")
    page.wait_for_function("window.__SVETOCH_BENCH__ !== undefined", timeout=90_000)
    report = page.evaluate("window.__SVETOCH_BENCH__")
    assert report["mode"] == "auto"
    assert report["durationSeconds"] == 8
    assert report["scene"]["id"] == "zone2"
    assert report["tour"]["progress"] == 1.0
    assert 0 < report["tour"]["emitters"]["p50"] <= report["tour"]["emitters"]["max"]
    assert report["tour"]["chargedCrystals"]["max"] > 0
    assert page.evaluate("window.__SVETOCH_ZONE__.playerX") == 2348
    assert errors == []
