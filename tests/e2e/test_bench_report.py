import json

import pytest

from playwright.sync_api import expect, sync_playwright


def test_auto_benchmark_publishes_report(demo_url):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        )
        page = browser.new_page(viewport={"width": 900, "height": 650})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(f"{demo_url}?bench=auto&seconds=5")
        page.wait_for_function("window.__SVETOCH_BENCH__ !== undefined", timeout=45_000)
        report = page.evaluate("window.__SVETOCH_BENCH__")

        assert report["mode"] == "auto"
        assert report["durationSeconds"] == 5
        assert report["warmupSeconds"] == 3
        assert report["sampleCount"] > 0
        assert report["measuredSeconds"] > 0
        assert report["fps"] == pytest.approx(report["sampleCount"] / report["measuredSeconds"])
        timely = report["onTimeFrameShareTarget60"]
        assert 0 <= timely["value"] <= 1
        assert timely["source"].startswith("приблизительно")
        assert timely["targetFrameIntervalMs"] == 16.7
        assert timely["jitterToleranceMs"] == 0.5
        assert timely["thresholdMs"] == 17.2
        strict = report["onTimeFrameShareTarget60Strict"]
        assert strict["thresholdMs"] == strict["targetFrameIntervalMs"] == 16.7
        assert 0 <= strict["value"] <= timely["value"]
        assert set(report["vsyncs"]) == {"1", "2", "3", "4+"}
        assert all(0 <= share <= 1 for share in report["vsyncs"].values())
        assert sum(report["vsyncs"].values()) == pytest.approx(1)
        intervals = report["frameIntervalMs"]
        assert 0 < intervals["p50"] <= intervals["p95"] <= intervals["p99"]
        assert intervals["source"].startswith("приблизительно")
        assert report["refreshIntervalMs"]["value"] > 0
        long_frames = report["longFrames"]
        assert isinstance(long_frames, list) and len(long_frames) <= 64
        for frame in long_frames:
            # `?bench=auto` without `sandbox` tours the first game zone.
            assert frame["zone"] == report["scene"]["id"]
            assert 0 <= frame["atMs"] < 5000
            assert frame["durationMs"] >= 2.5 * report["refreshIntervalMs"]["value"]
        assert 0 <= report["longFrameShare"]["value"] <= 1
        assert report["longFrameShare"]["thresholdMultiplier"] == 1.25
        target60 = report["longFrameShareTarget60"]
        assert target60["source"].startswith("приблизительно")
        assert target60["targetFrameIntervalMs"] == 16.7
        assert target60["thresholdMultiplier"] == 1.25
        assert target60["thresholdMs"] == 1.25 * max(report["refreshIntervalMs"]["value"], 16.7)
        assert 0 <= target60["value"] <= report["longFrameShare"]["value"]
        assert report["cpuP95Ms"]["value"] >= 0

        assert report["gpu"]["reliability"] in {"unavailable", "unverified", "unreliable", "reliable"}
        assert report["gpu"]["source"] in {"GPU-замер", "sync-замер"}
        assert len(report["gpu"]["passesMs"]) == 10
        assert all(ms >= 0 for ms in report["gpu"]["passesMs"].values())
        assert report["sync"]["source"] == "sync-замер"
        assert report["sync"]["rcMs"] > 0
        assert report["sync"]["frameMs"] > 0
        for key in ("browser", "renderer", "buildVersion", "buildId"):
            assert report[key]
        assert report["buildId"] == f"dev:{report['buildVersion']}"
        for key in ("preset", "initialPreset"):
            assert report[key] in {"high", "medium", "low", "potato"}
        assert isinstance(report["changes"], list)
        for change in report["changes"]:
            assert 0 <= change["atMs"] <= 5000
            assert 0 <= change["step"] <= 4
        pacing = report["initialPacingK"]
        for change in report["pacingChanges"]:
            assert 0 <= change["atMs"] <= 5000
            assert change["k"] != pacing
            pacing = change["k"]
        assert report["pacingK"] == pacing
        assert (pacing is None) == (report["preset"] == "potato")
        expected_canvas = {"width": 960, "height": 540, "dpr": 0.5} if report["qualityStep"] == 3 else {
            "width": 1920, "height": 1080, "dpr": 1
        }
        assert report["canvas"] == expected_canvas
        assert report["scene"]["lights"] == 20
        assert json.loads(page.get_by_label("JSON в одну строку").input_value()) == report
        expect(page.get_by_role("button", name="Скопировать JSON")).to_be_visible()
        expect(page.locator(".bench-result pre")).to_be_visible()
        assert errors == []
        browser.close()
