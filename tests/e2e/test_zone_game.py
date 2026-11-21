from pathlib import Path

from PIL import Image
from playwright.sync_api import expect

from test_gi_sandbox import gi_page, luminance


def test_default_route_renders_the_baked_zone(demo_url, gi_page):
    page, errors = gi_page
    page.goto(demo_url)
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    expect(page.locator("canvas")).to_have_accessible_name("Пещера Светоча")
    assert page.evaluate("window.__SVETOCH_ZONE__.id") == "zone1"
    assert errors == []


def test_zone_png_ids_are_exact(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 1", timeout=45_000)
    points = [(60, 340), (100, 360), (1400, 360), (706, 70), (3199, 415)]
    path = Path(__file__).resolve().parents[2] / "assets/zones/zone1/material.png"
    with Image.open(path) as material:
        assert material.mode == "L"
        expected = [material.getpixel(point) for point in points]
    assert expected == [0, 1, 4, 6, 1]
    assert page.evaluate(
        "(points) => points.map(([x, y]) => window.__SVETOCH_ZONE__.materialAt(x, y))", points
    ) == expected
    assert errors == []


def test_flare_lights_the_floor_and_back_wall_and_d_scrolls_the_camera(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    canvas = page.locator("canvas")
    canvas.focus()
    # Sample the floor surface and the strip just above it.
    floor_y = int(352 - page.evaluate("window.__SVETOCH_ZONE__.cameraY"))
    region = (125, floor_y - 9, 122, 11)
    back_wall = (178, floor_y - 54, 106, 27)
    before = luminance(page, *region)
    back_wall_before = luminance(page, *back_wall)
    page.keyboard.press("f")
    page.wait_for_function("window.__SVETOCH_ZONE__.activeFlares === 1")
    thrown_at = page.evaluate("window.__SVETOCH_ZONE__.elapsed")
    page.wait_for_function(
        "(time) => window.__SVETOCH_ZONE__.elapsed >= time + 1.2", arg=thrown_at, timeout=30_000,
    )
    assert luminance(page, *region) > before + 1
    assert luminance(page, *back_wall) > back_wall_before + 2

    page.keyboard.down("d")
    try:
        page.wait_for_function("window.__SVETOCH_ZONE__.cameraX > 16", timeout=45_000)
    finally:
        page.keyboard.up("d")
    assert errors == []


def test_zone_benchmark_visits_exit_and_reports_emitters(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?bench=auto&seconds=8")
    page.wait_for_function("window.__SVETOCH_BENCH__ !== undefined", timeout=60_000)
    report = page.evaluate("window.__SVETOCH_BENCH__")
    assert report["mode"] == "auto"
    assert report["durationSeconds"] == 8
    scene = report["scene"]
    assert scene["id"] == "zone1"
    assert scene["staticLights"] == 3
    assert scene["fireflies"] == 70
    assert scene["lightsScope"] == "finalLightingRegion"
    assert report["tour"]["zone"] == "zone1"
    assert report["tour"]["progress"] == 1.0
    emitters = report["tour"]["emitters"]
    assert 0 < emitters["p50"] <= emitters["max"]
    assert report["spritePass"]["name"] == "P10 sprites"
    assert report["spritePass"]["ms"] >= 0
    assert page.evaluate("window.__SVETOCH_ZONE__.playerX") == 3148
    assert page.evaluate("window.__SVETOCH_ZONE__.cameraX") == 2560
    assert errors == []
