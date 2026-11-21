import pytest
from playwright.sync_api import expect

from test_audio_game import prepare_audio_page
from test_gi_sandbox import gi_page


AUDIO_PAUSED = (
    "audioProbe.contexts[0]?.state === 'suspended' && audioProbe.players.every(player => player.paused)"
)
AUDIO_PLAYING = (
    "audioProbe.contexts[0]?.state === 'running' && audioProbe.players.some(player => !player.paused)"
)


@pytest.mark.parametrize("overlay", ["menu", "xray", "console"])
def test_context_loss_pauses_sound_until_the_menu_closes(demo_url, gi_page, overlay):
    page, errors = gi_page
    prepare_audio_page(page)
    page.goto(f"{demo_url}?skipintro=1&q=potato")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=15_000)
    page.locator("canvas").focus()
    page.keyboard.press("f")
    page.wait_for_function(AUDIO_PLAYING, timeout=10_000)

    menu = page.get_by_role("dialog", name="Меню", exact=True)
    resume = menu.get_by_role("button", name="Продолжить")
    if overlay == "menu":
        page.keyboard.press("Escape")
        expect(menu).to_be_visible()
        page.wait_for_function(AUDIO_PAUSED, timeout=10_000)
    elif overlay == "xray":
        page.keyboard.press("F1")
        expect(page.get_by_role("region", name="Рентген движка")).to_be_visible()
    else:
        page.keyboard.press("Backquote")
        expect(page.locator("#python-console")).to_be_visible(timeout=10_000)

    page.evaluate("""() => {
        const gl = window.giProbe.canvas.getContext('webgl2');
        window.contextLoss = gl.getExtension('WEBGL_lose_context');
        window.contextLoss.loseContext();
    }""")
    status = page.locator(".stage > p[role=status]")
    expect(status).to_have_text("Видеокарта сброшена, восстанавливаем…")
    page.wait_for_function(AUDIO_PAUSED, timeout=10_000)
    page.evaluate("""() => {
        const audio = audioProbe.contexts[0];
        audioProbe.resumedDuringPause = false;
        audio.addEventListener('statechange', () => {
            if (audio.state === 'running') audioProbe.resumedDuringPause = true;
        });
    }""")

    if overlay == "menu":
        resume.click()
        expect(menu).to_be_hidden()
        page.wait_for_function(AUDIO_PAUSED, timeout=10_000)
    else:
        page.keyboard.press("Escape")  # Close the debug overlay before opening the menu.
    page.keyboard.press("Escape")
    expect(menu).to_be_visible()
    page.evaluate("window.contextLoss.restoreContext()")
    page.wait_for_function("window.giProbe.restored === true", timeout=15_000)
    expect(status).to_be_hidden(timeout=15_000)
    expect(menu).to_be_visible()
    page.wait_for_function(AUDIO_PAUSED, timeout=10_000)
    assert page.evaluate("!audioProbe.resumedDuringPause")

    resume.click()
    expect(menu).to_be_hidden()
    page.wait_for_function(AUDIO_PLAYING, timeout=10_000)
    assert errors == []
