from playwright.sync_api import expect

from test_gi_sandbox import gi_page


# Use the real WebGL pipeline with repeatable sync costs and frame intervals.
# SwiftShader's calibration speed otherwise varies with the runner's CPU.
QUALITY_PROBE = """
(() => {
    const gl = WebGL2RenderingContext.prototype;
    const getExtension = gl.getExtension;
    const readPixels = gl.readPixels;
    const requestFrame = window.requestAnimationFrame.bind(window);
    let time = performance.now();
    let syncTime;
    let read = 0;
    let lastFrame;
    const probe = window.qualityProbe = { changes: [] };
    performance.now = () => syncTime ?? time;
    gl.getExtension = function (name) {
        return name === 'EXT_disjoint_timer_query_webgl2' ? null : getExtension.call(this, name);
    };
    gl.readPixels = function (...args) {
        if (args[2] === 1 && args[3] === 1 && args[6] instanceof Uint8Array) {
            // Each calibration batch reads once to drain, once for baseline and once after two renders.
            const phase = read++ % 3;
            if (phase === 0) {
                syncTime ??= time;
                queueMicrotask(() => { syncTime = undefined; });
            } else {
                syncTime += phase === 1 ? 0.25 : 10.25;
            }
            return;
        }
        return readPixels.apply(this, args);
    };
    window.requestAnimationFrame = callback => requestFrame(stamp => {
        if (stamp !== lastFrame) {
            lastFrame = stamp;
            const menu = document.querySelector('#game-menu');
            const overlay = document.querySelector('.intro-overlay') || (menu && !menu.hidden);
            time += overlay ? 48 : 1000 / 60;
        }
        callback(time);
    });
    probe.calibratedPreset = () => Object.entries(localStorage)
        .find(([key]) => key.startsWith('svetoch:quality:'))?.[1];
    probe.watch = select => new MutationObserver(records => {
        for (const record of records) probe.changes.push(record.oldValue, select.dataset.step);
    }).observe(select, { attributeFilter: ['data-step'], attributeOldValue: true });
})();
"""


def hold_preset(page, milliseconds):
    end = page.evaluate("ms => performance.now() + ms", milliseconds)
    # Fake time advances one frame per rAF; SwiftShader renders the GI scene at only ~10 FPS.
    page.wait_for_function("end => performance.now() >= end", arg=end, timeout=180_000)
    assert page.evaluate("qualityProbe.changes") == []


def test_quality_ignores_slow_title_and_menu_cadence_without_gpu_timers(demo_url, gi_page):
    page, errors = gi_page
    page.add_init_script(QUALITY_PROBE)
    page.goto(demo_url)
    selected = page.wait_for_function("qualityProbe.calibratedPreset()", timeout=45_000).json_value()
    assert selected in {"high", "medium", "low"}
    select = page.locator("#game-menu select[data-step]")
    expect(select).to_have_attribute("data-step", str(["high", "medium", "low"].index(selected)))
    select.evaluate("select => qualityProbe.watch(select)")

    start = page.get_by_role("button", name="Начать", exact=True)
    hold_preset(page, 5_000)
    expect(start).to_be_visible()
    start.click()
    expect(page.locator("canvas")).to_be_focused()
    hold_preset(page, 8_000)

    menu = page.get_by_role("dialog", name="Меню", exact=True)
    page.keyboard.press("Escape")
    expect(menu).to_be_visible()
    hold_preset(page, 5_000)
    menu.get_by_role("button", name="Продолжить").click()
    expect(menu).to_be_hidden()
    hold_preset(page, 8_000)
    assert errors == []
