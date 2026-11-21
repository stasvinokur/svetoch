import re

from playwright.sync_api import expect

from test_gi_sandbox import gi_page


def test_auto_preset_survives_title_menu_and_xray_and_cadence_resumes(demo_url, gi_page):
    page, errors = gi_page
    page.goto(f"{demo_url}?fmt=8")

    start = page.get_by_role("button", name="Начать", exact=True)
    expect(start).to_be_visible()
    page.wait_for_function("window.giProbe.frames >= 2", timeout=15_000)
    assert page.evaluate("window.__SVETOCH_ZONE__.elapsed") == 0
    start.click()
    expect(page.locator("canvas")).to_be_focused(timeout=15_000)

    preset = page.locator("#game-menu fieldset[data-step]")
    expect(preset.locator('input[value="auto"]')).to_be_checked()
    step = preset.get_attribute("data-step")
    assert step in {"0", "1", "2", "3", "4"}

    menu = page.get_by_role("dialog", name="Меню", exact=True)
    page.keyboard.press("Escape")
    expect(menu).to_be_visible()
    expect(preset).to_have_attribute("data-step", step)
    paused_at = page.evaluate("window.__SVETOCH_ZONE__.elapsed")
    menu.get_by_role("button", name="Продолжить").click()
    expect(menu).to_be_hidden()
    page.wait_for_function("time => window.__SVETOCH_ZONE__.elapsed > time", arg=paused_at, timeout=10_000)
    expect(preset).to_have_attribute("data-step", step)

    toggle = page.get_by_role("button", name="F1 Рентген")
    toggle.click()
    xray = page.get_by_role("region", name="Рентген движка")
    cadence = xray.get_by_text("Интервал кадров p50 / p95 / p99", exact=False)
    expect(cadence).to_contain_text(re.compile(r"p50 / p95 / p99 \d"), timeout=10_000)
    expect(preset).to_have_attribute("data-step", step)

    # Toggle within the same task, before the next frame can enter the new window.
    fresh_cadence = toggle.evaluate("""button => {
        button.click();
        button.click();
        return [...document.querySelectorAll('#xray-timing p')]
            .find(p => p.textContent.includes('Интервал кадров')).textContent;
    }""")
    assert "p50 / p95 / p99 — / — / —" in fresh_cadence
    expect(cadence).to_contain_text(re.compile(r"p50 / p95 / p99 \d"), timeout=10_000)
    page.keyboard.press("Escape")
    expect(xray).to_be_hidden()
    expect(preset).to_have_attribute("data-step", step)
    assert errors == []
