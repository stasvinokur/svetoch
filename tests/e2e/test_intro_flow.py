
import pytest
from playwright.sync_api import expect

from test_audio_game import prepare_audio_page
from test_gi_sandbox import gi_page, luminance


def test_cold_title_is_ready_before_two_seconds_and_cave_warms_behind_it(demo_url, gi_page):
    page, errors = gi_page
    tracks = prepare_audio_page(page)
    audio_modules = []

    def observe_audio_module(request):
        if "/browser-audio-output-" in request.url:
            audio_modules.append(request.url)

    page.on("request", observe_audio_module)
    # The page records when the start button first becomes usable. Right after the first frame the
    # synchronous WebGL setup blocks the main thread (seconds under SwiftShader), so polling from
    # Playwright cannot observe the short window in which the title is already painted.
    page.add_init_script("""
        window.__titleReadyAt = null;
        const check = () => {
            const button = document.querySelector('.intro-welcome button[aria-label="Начать"]');
            if (window.__titleReadyAt === null && button && !button.disabled
                && button.getBoundingClientRect().height > 0 && getComputedStyle(button).visibility === 'visible') {
                window.__titleReadyAt = performance.now();
            }
        };
        new MutationObserver(check).observe(document, { subtree: true, childList: true, attributes: true });
        const frame = () => { check(); if (window.__titleReadyAt === null) requestAnimationFrame(frame); };
        requestAnimationFrame(frame);
    """)
    page.goto(demo_url, wait_until="commit", timeout=2_000)
    page.wait_for_function("window.__titleReadyAt !== null", timeout=45_000)
    assert page.evaluate("window.__titleReadyAt") <= 2_000

    title = page.get_by_role("region", name="Светоч", exact=True)
    start = title.get_by_role("button", name="Начать", exact=True)
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    expect(start).to_be_enabled()
    assert page.evaluate("window.__SVETOCH_ZONE__.elapsed") == 0
    assert page.evaluate("audioProbe.contexts.length") == 0
    assert tracks == []
    assert audio_modules == []

    start.click(timeout=45_000)
    expect(title).to_be_hidden(timeout=45_000)
    expect(page.locator("canvas")).to_be_focused()
    page.wait_for_function("audioProbe.contexts[0]?.state === 'running'")
    page.wait_for_function("audioProbe.players.some(player => player.currentTime > 0.15)")
    assert audio_modules and tracks
    assert errors == []


def test_first_flare_lights_cave_and_unlocks_color_hint(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?q=potato&fmt=8")
    page.get_by_role("button", name="Начать", exact=True).click()
    expect(page.locator("canvas")).to_be_focused(timeout=45_000)
    throw = page.get_by_text("ЛКМ или F — бросить огонь", exact=True)
    color = page.get_by_text("1–4 или колесо — цвет огня", exact=True)
    expect(throw).to_be_visible(timeout=45_000)
    expect(color).to_be_hidden()
    floor = int(352 - page.evaluate("window.__SVETOCH_ZONE__.cameraY"))
    region = (125, floor - 9, 122, 11)
    before = luminance(page, *region)
    page.keyboard.press("f")
    expect(throw).to_be_hidden()
    thrown_at = page.evaluate("window.__SVETOCH_ZONE__.elapsed")
    page.wait_for_function("time => window.__SVETOCH_ZONE__.elapsed >= time + 1.2", arg=thrown_at, timeout=45_000)
    assert luminance(page, *region) > before + 1
    expect(color).to_be_visible(timeout=45_000)
    page.keyboard.press("2")
    expect(color).to_be_hidden()
    expect(page.locator(".zone-color")).to_have_text("Циан")
    assert errors == []


@pytest.mark.parametrize("key", ["Enter", "Space"])
def test_title_can_start_with_keyboard(demo_url, gi_page, key):
    page, errors = gi_page
    page.goto(f"{demo_url}?q=potato")
    expect(page.get_by_role("button", name="Начать", exact=True)).to_be_enabled()
    page.keyboard.press(key)
    expect(page.locator("canvas")).to_be_focused(timeout=45_000)
    assert page.evaluate("window.__SVETOCH_ZONE__.playerY") == 352
    assert errors == []


def test_menu_pauses_resumes_and_restarts_the_game(demo_url, gi_page):
    page, errors = gi_page
    prepare_audio_page(page)
    page.goto(f"{demo_url}?skipintro=1&q=potato")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    expect(page.get_by_role("button", name="Начать", exact=True)).to_have_count(0)
    canvas = page.locator("canvas")
    expect(canvas).to_be_focused()
    page.keyboard.press("f")
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 1")
    page.keyboard.press("m")
    page.wait_for_function("audioProbe.master?.gain.value < 0.01")
    page.keyboard.press("Escape")
    menu = page.get_by_role("dialog", name="Меню", exact=True)
    resume = menu.get_by_role("button", name="Продолжить")
    expect(menu).to_be_visible()
    expect(resume).to_be_focused()
    expect(menu.get_by_role("button", name="I. Пещера", exact=True)).to_be_enabled()
    expect(menu.get_by_role("button", name="II. Кристальный грот", exact=True)).to_be_enabled()
    expect(menu.get_by_role("button", name="III. Лавовая кузня", exact=True)).to_be_enabled()
    expect(menu.get_by_role("button", name="IV. Рассвет", exact=True)).to_be_enabled()
    expect(menu.get_by_role("group", name="Пресет").get_by_role("radio", name="Potato")).to_be_checked()
    mute = menu.get_by_role("checkbox", name="Выключить звук (M)")
    expect(mute).to_be_checked()
    mute.uncheck()
    paused_at, frames = page.evaluate("[window.__SVETOCH_ZONE__.elapsed, window.giProbe.frames]")
    page.keyboard.press("d")
    page.wait_for_function("frames => window.giProbe.frames >= frames + 5", arg=frames, timeout=45_000)
    assert page.evaluate("window.__SVETOCH_ZONE__.elapsed") == paused_at
    resume.click()
    expect(menu).to_be_hidden()
    expect(canvas).to_be_focused()
    page.wait_for_function("time => window.__SVETOCH_ZONE__.elapsed > time", arg=paused_at)
    page.wait_for_function("audioProbe.master.gain.value > 0.99")

    page.get_by_role("button", name="Esc меню").click()
    menu.get_by_role("button", name="Заново").click()
    expect(menu).to_be_hidden()
    assert page.evaluate("window.__SVETOCH_ZONE__.activeFlares") == 0
    assert page.evaluate("window.__SVETOCH_ZONE__.playerX") == 60
    expect(page.get_by_text("ЛКМ или F — бросить огонь", exact=True)).to_be_visible(timeout=45_000)
    assert errors == []


def test_hud_opens_xray_and_escape_closes_it_before_menu(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?skipintro=1&q=potato")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    hud = page.get_by_role("navigation", name="Управление игрой")
    toggle = hud.get_by_role("button", name="F1 Рентген")
    toggle.click()
    xray = page.locator("#xray-timing")
    menu = page.get_by_role("dialog", name="Меню", exact=True)
    expect(xray).to_be_visible()
    page.keyboard.press("Escape")
    expect(xray).to_be_hidden()
    expect(menu).to_be_hidden()
    page.keyboard.press("Escape")
    expect(menu).to_be_visible()
    assert errors == []
