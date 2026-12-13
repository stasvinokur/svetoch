import json

import pytest
from playwright.sync_api import expect

from test_gi_sandbox import gi_page, luminance


DAWN = "?zone=zone4&q=potato&fmt=8&skipintro=1"


def wait_at_x(page, x):
    page.wait_for_function("(x) => window.__SVETOCH_ZONE__.playerX >= x", arg=x, timeout=90_000)


def test_menu_opens_dawn_and_sunrise_brightens_sky_and_slope(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?zone=zone3&q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.evaluate("window.originalCanvas = document.querySelector('canvas')")
    page.keyboard.press("Escape")
    menu = page.get_by_role("dialog", name="Меню", exact=True)
    menu.get_by_role("button", name="IV. Рассвет", exact=True).click()
    page.wait_for_function("window.__SVETOCH_ZONE__?.id === 'zone4'", timeout=45_000)
    expect(menu).to_be_hidden()
    assert page.evaluate("window.originalCanvas === document.querySelector('canvas')")

    page.keyboard.down("KeyD")
    try:
        wait_at_x(page, 307)
    finally:
        page.keyboard.up("KeyD")
    now, cx, cy = page.evaluate("""() => {
        const z = window.__SVETOCH_ZONE__;
        return [z.elapsed, Math.floor(z.cameraX), Math.floor(z.cameraY)];
    }""")
    sky = (370 - cx, 130 - cy, 40, 24)
    slope = (363 - cx, 336 - cy, 25, 5)
    sky_before = luminance(page, *sky)
    slope_before = luminance(page, *slope)
    page.wait_for_function("(t) => window.__SVETOCH_ZONE__.elapsed >= t + 10", arg=now, timeout=90_000)
    assert luminance(page, *sky) > sky_before + 12
    assert luminance(page, *slope) > slope_before + 4
    assert page.evaluate("window.originalCanvas.getContext('webgl2').getError()") == 0
    assert errors == []


def test_cliff_starts_live_credits_escape_skips_and_r_restarts(demo_url, gi_page):
    page, errors = gi_page

    def start_at_last_checkpoint(route):
        manifest = route.fetch().json()
        assert manifest["id"] == "zone4"
        manifest["spawn"] = manifest["checkpoints"][-1]
        route.fulfill(json=manifest)

    page.route("**/assets/zone-*.json", start_at_last_checkpoint, times=1)
    page.emulate_media(reduced_motion="reduce")
    page.goto(f"{demo_url}{DAWN}")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    assert page.evaluate("window.__SVETOCH_ZONE__.playerX") == 1692
    page.locator("canvas").focus()
    page.keyboard.down("KeyD")
    try:
        wait_at_x(page, 1704)
    finally:
        page.keyboard.up("KeyD")

    credits = page.get_by_role("region", name="Титры", exact=True)
    expect(credits).to_be_visible(timeout=45_000)
    expect(credits.get_by_role("button", name="Пропустить")).to_be_focused()
    expect(credits.get_by_role("heading", name="Как сделано")).to_be_in_viewport()
    text = credits.get_by_role("region", name="Текст титров")
    expect(text).to_have_js_property("scrollTop", 0)
    text.press("End")
    page.wait_for_function("""() => {
        const text = document.querySelector('.credits-viewport');
        return text.scrollTop > 0 && text.scrollTop + text.clientHeight >= text.scrollHeight - 1;
    }""")
    elapsed = page.evaluate("window.__SVETOCH_ZONE__.elapsed")
    page.wait_for_function("(t) => window.__SVETOCH_ZONE__.elapsed >= t + 2.5", arg=elapsed, timeout=45_000)
    expect(credits).to_be_visible()

    text.press("Home")
    expect(text).to_have_js_property("scrollTop", 0)
    page.emulate_media(reduced_motion="no-preference")
    text.hover()
    credits.get_by_role("button", name="Пропустить").focus()
    elapsed = page.evaluate("window.__SVETOCH_ZONE__.elapsed")
    page.wait_for_function("(t) => window.__SVETOCH_ZONE__.elapsed >= t + 2.5", arg=elapsed, timeout=45_000)
    expect(text).to_have_js_property("scrollTop", 0)
    page.mouse.move(0, 0)
    page.wait_for_function("document.querySelector('.credits-viewport').scrollTop > 0", timeout=45_000)
    x = page.evaluate("window.__SVETOCH_ZONE__.playerX")
    page.keyboard.down("KeyA")
    try:
        page.wait_for_function("(x) => window.__SVETOCH_ZONE__.playerX < x - 4", arg=x, timeout=45_000)
    finally:
        page.keyboard.up("KeyA")
    page.keyboard.press("F1")
    expect(page.locator("#xray-timing")).to_be_visible(timeout=45_000)
    page.keyboard.press("Escape")
    expect(page.locator("#xray-timing")).to_be_hidden(timeout=45_000)
    expect(credits).to_be_visible()
    page.keyboard.press("Escape")
    expect(credits).to_be_hidden()
    thanks = page.get_by_role("region", name="Спасибо за игру", exact=True)
    expect(thanks.get_by_role("button", name="Начать сначала")).to_be_focused()
    xray_button = thanks.get_by_role("button", name="Открыть Рентген (F1)")
    page.keyboard.press("Tab")
    expect(xray_button).to_be_focused()
    page.keyboard.press("Enter")
    expect(page.locator("#xray-timing")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("#xray-timing")).to_be_hidden()
    expect(xray_button).to_be_focused()

    page.keyboard.press("Tab")
    expect(thanks.get_by_role("button", name="Python-консоль")).to_be_focused()
    page.keyboard.press("Enter")
    console = page.get_by_role("region", name="Консоль Python")
    expect(console).to_be_visible(timeout=45_000)
    expect(console.get_by_role("textbox", name="Код Python")).to_be_focused(timeout=45_000)
    page.keyboard.press("Escape")
    expect(console).to_be_hidden()
    expect(thanks.locator(":focus")).to_have_count(1)

    replay = thanks.get_by_role("button", name="Титры", exact=True)
    replay.click()
    viewer = page.get_by_role("dialog", name="Титры", exact=True)
    replay_text = viewer.get_by_role("region", name="Текст титров", exact=True)
    expect(replay_text).to_be_focused()
    expect(replay_text).to_have_js_property("scrollTop", 0)
    expect(thanks).to_be_hidden()
    viewer.get_by_role("button", name="Закрыть титры", exact=True).click()
    expect(viewer).to_be_hidden()
    expect(replay).to_be_focused()

    page.keyboard.press("KeyR")
    page.wait_for_function("window.__SVETOCH_ZONE__?.id === 'zone1'", timeout=45_000)
    expect(thanks).to_be_hidden()
    assert errors == []


@pytest.mark.parametrize("zone", ["zone4", "route"])
def test_dawn_benchmark_reports_the_completed_tour(demo_url, gi_page, zone):
    page, errors = gi_page
    query = f"?bench=auto&zone={zone}&seconds=8&skipintro=1&q=potato&fmt=8"
    page.goto(f"{demo_url}{query}")
    page.wait_for_function("window.__SVETOCH_BENCH__ !== undefined", timeout=90_000)
    report = page.evaluate("window.__SVETOCH_BENCH__")
    assert report["mode"] == "auto"
    assert report["durationSeconds"] == 8
    assert report["scene"]["id"] == "zone4"
    tour = report["tour"]
    assert tour["zone"] == zone
    assert tour["progress"] == 1
    assert tour["emitters"]["max"] >= tour["emitters"]["p50"]
    long_frames = report["longFrames"]
    zones = ["zone1", "zone2", "zone3", "zone4"] if zone == "route" else [zone]
    assert isinstance(long_frames, list) and len(long_frames) <= 64
    for frame in long_frames:
        assert frame["zone"] in zones
        assert 0 <= frame["atMs"] < 8000
        assert frame["durationMs"] >= 2.5 * report["refreshIntervalMs"]["value"]
    assert long_frames == sorted(long_frames, key=lambda frame: (zones.index(frame["zone"]), frame["atMs"]))
    assert json.loads(page.get_by_label("JSON в одну строку").input_value())["longFrames"] == long_frames
    if zone == "route":
        assert [segment["id"] for segment in tour["zones"]] == zones
        assert sum(segment["fraction"] for segment in tour["zones"]) == pytest.approx(1)
        assert all(segment["emitters"]["max"] >= segment["emitters"]["p50"] for segment in tour["zones"])
        assert all(segment["pacingK"] is None for segment in tour["zones"])
        assert report["initialPacingK"] is None and report["pacingChanges"] == []
        for segment in tour["zones"][1:]:
            assert segment["fps"] > 0
            interval = segment["frameIntervalMs"]
            assert 0 < interval["p50"] <= interval["p95"] <= interval["p99"]
            strict = segment["onTimeFrameShareTarget60Strict"]["value"]
            timely = segment["onTimeFrameShareTarget60"]["value"]
            assert 0 <= strict <= timely <= 1
            assert sum(segment["vsyncs"].values()) == pytest.approx(1)
            assert segment["cpuP95Ms"]["value"] >= 0
            gpu = segment["gpuFrameMs"]
            if gpu["source"] is None:
                assert gpu["p50"] is None and gpu["p95"] is None
            else:
                assert gpu["source"] == "GPU-замер"
                assert 0 < gpu["p50"] <= gpu["p95"]
        assert tour["loading"]["count"] == 3
        assert tour["loading"]["excludedMs"] > 0
    assert errors == []
