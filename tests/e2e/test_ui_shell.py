import re

import pytest
from playwright.sync_api import expect

from test_gi_sandbox import gi_page
from test_touch_mobile import mobile_page


TIMEOUT = 45_000


def test_game_fits_window_and_hud_color_dock_controls_selection(demo_url, gi_page):
    page, errors = gi_page
    page.set_viewport_size({"width": 1280, "height": 720})
    page.goto(f"{demo_url}?skipintro=1&q=potato&fmt=8")
    expect(page.locator("canvas")).to_be_focused(timeout=TIMEOUT)
    expect(page.locator("main > header")).to_have_count(0)
    expect(page.locator("main > .sandbox-panel, main > .controls")).to_have_count(0)
    box = page.locator("canvas").bounding_box()
    assert box == pytest.approx({"x": 0, "y": 0, "width": 1280, "height": 720}, abs=1)
    page.set_viewport_size({"width": 1280, "height": 800})
    box = page.locator("canvas").bounding_box()
    assert box == pytest.approx({"x": 0, "y": 40, "width": 1280, "height": 720}, abs=1)

    zone = page.get_by_role("region", name="Пещера", exact=True)
    expect(zone.get_by_text("Найди выход")).to_be_visible()
    expect(zone.locator(".hud-route > span")).to_have_count(4)
    dock = page.get_by_role("group", name="Цвет огня", exact=True)
    buttons = dock.get_by_role("button")
    expect(buttons).to_have_count(4)
    expect(buttons.nth(0)).to_have_attribute("aria-pressed", "true")
    buttons.nth(1).click()
    expect(buttons.nth(1)).to_have_attribute("aria-pressed", "true")
    expect(buttons.nth(0)).to_have_attribute("aria-pressed", "false")
    expect(page.locator(".render-stats")).to_contain_text(re.compile(r"Potato · RGBA8 · \d+ FPS"), timeout=TIMEOUT)
    assert errors == []


def test_title_can_preview_a_zone_before_start(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?q=potato")
    title = page.get_by_role("region", name="Светоч", exact=True)
    expect(title.get_by_role("button", name="Начать", exact=True)).to_be_enabled()
    controls = title.get_by_role("region", name="Управление", exact=True)
    expect(controls.get_by_text("Бросок огня")).to_be_visible()

    title.get_by_role("button", name="Выбрать зону").click()
    menu = page.get_by_role("dialog", name="Меню", exact=True)
    expect(menu.get_by_role("heading", name="Выбор зоны")).to_be_visible(timeout=TIMEOUT)
    menu.get_by_role("button", name="II. Кристальный грот", exact=True).click()
    expect(menu).to_be_hidden(timeout=TIMEOUT)
    assert page.evaluate("window.__SVETOCH_ZONE__.id") == "zone2"
    assert page.evaluate("window.__SVETOCH_ZONE__.elapsed") == 0
    title.get_by_role("button", name="Начать", exact=True).click()
    expect(title).to_be_hidden(timeout=TIMEOUT)
    expect(page.get_by_role("region", name="Кристальный грот", exact=True)).to_be_visible()
    assert errors == []


def test_pause_menu_shows_route_and_selectable_quality_and_format(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?skipintro=1&q=potato&fmt=8")
    expect(page.get_by_role("button", name="Esc меню")).to_be_visible(timeout=TIMEOUT)
    page.keyboard.press("Escape")
    menu = page.get_by_role("dialog", name="Меню", exact=True)
    expect(menu.get_by_role("heading", name="Пауза")).to_be_visible()
    expect(menu.get_by_text(re.compile(r"Зона I из IV · в пути \d+:\d{2}"))).to_be_visible()
    zones = menu.get_by_role("region", name="Выбор зоны", exact=True)
    expect(zones.get_by_role("button")).to_have_count(4)
    expect(zones.get_by_role("button", name="I. Пещера")).to_have_attribute("aria-current", "true")
    presets = menu.get_by_role("group", name="Пресет")
    expect(presets.get_by_role("radio")).to_have_count(5)
    expect(presets.get_by_role("radio", name="Potato")).to_be_checked()
    presets.get_by_role("radio", name="Low").check()
    expect(presets.get_by_role("radio", name="Low")).to_be_checked()
    expect(menu.get_by_text("Сейчас Low", exact=False)).to_be_visible()
    formats = menu.get_by_role("group", name="Формат света")
    expect(formats.get_by_role("radio")).to_have_count(3)
    expect(formats.get_by_role("radio", name="RGBA8")).to_be_checked()
    expect(menu.get_by_role("checkbox", name="Выключить звук (M)")).to_be_enabled()
    expect(menu.get_by_role("slider", name="Громкость")).to_be_enabled()
    assert errors == []


def test_credits_return_to_title_and_pause_menu_without_changing_zone(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?zone=zone3&q=potato&fmt=8")
    title = page.get_by_role("region", name="Светоч", exact=True)
    menu = page.get_by_role("dialog", name="Меню", exact=True)
    credits = page.get_by_role("dialog", name="Титры", exact=True)
    text = credits.get_by_role("region", name="Текст титров", exact=True)
    title_credits = title.get_by_role("button", name="Титры", exact=True)
    title_credits.click(timeout=TIMEOUT)
    expect(text).to_be_focused()
    expect(text.get_by_role("heading", name="Техника", exact=True)).to_have_count(1)
    text.press("End")
    page.wait_for_function("document.querySelector('.credits-viewport').scrollTop > 0")
    credits.get_by_role("button", name="Закрыть титры", exact=True).click()
    expect(credits).to_be_hidden()
    expect(title_credits).to_be_focused()
    assert page.evaluate("window.__SVETOCH_ZONE__.elapsed") == 0

    title.get_by_role("button", name="Начать", exact=True).click()
    page.wait_for_function("window.__SVETOCH_ZONE__.elapsed > 0.25", timeout=TIMEOUT)
    page.keyboard.press("Escape")
    menu_credits = menu.get_by_role("button", name="Титры", exact=True)
    paused_state = """() => {
        const { id, elapsed, playerX, playerY } = window.__SVETOCH_ZONE__;
        return [id, elapsed, playerX, playerY];
    }"""
    before = page.evaluate(paused_state)
    assert before[0] == "zone3"
    menu_credits.click()
    expect(text).to_be_focused()
    expect(text).to_have_js_property("scrollTop", 0)
    page.keyboard.press("KeyR")
    page.keyboard.press("KeyD")
    frames = page.evaluate("window.giProbe.frames")
    page.wait_for_function("(frames) => window.giProbe.frames >= frames + 3", arg=frames, timeout=TIMEOUT)
    assert page.evaluate(paused_state) == before

    page.keyboard.press("Escape")
    expect(credits).to_be_hidden()
    expect(menu_credits).to_be_focused()
    assert page.evaluate(paused_state) == before
    page.keyboard.press("Escape")
    expect(menu).to_be_hidden()
    page.wait_for_function("(elapsed) => window.__SVETOCH_ZONE__.elapsed > elapsed", arg=before[1], timeout=TIMEOUT)
    assert errors == []


def test_landscape_phone_fills_viewport_and_gets_touch_hint(demo_url, mobile_page):
    page = mobile_page()
    page.goto(f"{demo_url}?skipintro=1&q=potato&fmt=8")
    hint = page.get_by_text("Коснитесь сцены — бросить огонь", exact=True)
    expect(hint).to_be_visible(timeout=TIMEOUT)
    expect(page.locator("main > header")).to_have_count(0)
    width, height = page.evaluate("[innerWidth, innerHeight]")
    stage = page.locator(".stage").bounding_box()
    assert stage == pytest.approx({"x": 0, "y": 0, "width": width, "height": height}, abs=1)
    canvas = page.locator("canvas").bounding_box()
    assert canvas["x"] <= 1 and canvas["y"] <= 1
    assert canvas["x"] + canvas["width"] >= width - 1
    assert canvas["y"] + canvas["height"] >= height - 1
    expect(page.get_by_role("group", name="Сенсорное управление").get_by_role("button", name="Прыжок")).to_be_visible()
    page.locator('button[aria-controls="xray-timing"]').click()
    panel = page.locator(".xray-panel")
    expect(panel).to_be_visible(timeout=TIMEOUT)
    expect(page.locator(".hud-performance")).to_be_hidden()
    hint_box = hint.bounding_box()
    assert hint_box["x"] + hint_box["width"] <= panel.bounding_box()["x"] + 1


def test_xray_panel_keeps_hud_corner_out_from_under_it(demo_url, gi_page):
    page, errors = gi_page
    page.set_viewport_size({"width": 1280, "height": 720})
    page.goto(f"{demo_url}?skipintro=1&q=potato&fmt=8")
    expect(page.locator("canvas")).to_be_focused(timeout=TIMEOUT)
    performance = page.locator(".hud-performance")
    sound = page.locator(".hud-sound")
    expect(sound).to_be_visible()
    page.get_by_role("button", name="F1 Рентген").click()
    panel = page.locator("#xray-timing")
    expect(panel).to_be_visible(timeout=TIMEOUT)
    panel_left = panel.bounding_box()["x"]
    box = performance.bounding_box()
    assert box is not None
    assert box["x"] + box["width"] <= panel_left
    expect(sound).to_be_hidden()
    panel.get_by_role("button", name="Закрыть рентген").click()
    expect(panel).to_be_hidden()
    expect(sound).to_be_visible()
    box = performance.bounding_box()
    assert box["x"] + box["width"] > panel_left
    assert errors == []
