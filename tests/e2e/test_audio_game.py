from urllib.parse import urlsplit

from test_gi_sandbox import gi_page


AUDIO_PROBE = """
(() => {
    const probe = window.audioProbe = { contexts: [], players: [], master: null, effectRamps: 0 };
    const Context = window.AudioContext;
    window.AudioContext = class extends Context {
        constructor(...args) {
            super(...args);
            probe.contexts.push(this);
        }
    };
    const mediaSource = Context.prototype.createMediaElementSource;
    Context.prototype.createMediaElementSource = function (element) {
        probe.players.push(element);
        return mediaSource.call(this, element);
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, ...args) {
        if (this instanceof GainNode && destination === this.context.destination) probe.master = this;
        return connect.call(this, destination, ...args);
    };
    const ramp = AudioParam.prototype.exponentialRampToValueAtTime;
    AudioParam.prototype.exponentialRampToValueAtTime = function (...args) {
        probe.effectRamps++;
        return ramp.apply(this, args);
    };
})();
"""


def prepare_audio_page(page):
    paths = []

    def observe(request):
        path = urlsplit(request.url).path
        if path.endswith(".mp3"):
            paths.append(path)

    page.add_init_script(AUDIO_PROBE)
    page.on("request", observe)
    return paths


def test_audio_waits_for_game_gesture_and_mute_and_visibility_control_output(demo_url, gi_page):
    page, errors = gi_page
    tracks = prepare_audio_page(page)
    page.goto(f"{demo_url}?q=potato&fmt=8&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    assert page.evaluate("audioProbe.contexts.every(context => context.state === 'suspended')")
    assert tracks == []

    page.locator("canvas").focus()
    page.keyboard.press("f")
    page.wait_for_function("audioProbe.contexts[0]?.state === 'running'")
    page.wait_for_function("audioProbe.players.some(player => player.currentTime > 0.15)")
    assert tracks and all("/cave-" in track for track in tracks)
    assert page.evaluate("audioProbe.players.length") == 2

    page.keyboard.press("m")
    page.wait_for_function("audioProbe.master.gain.value < 0.01")
    page.keyboard.press("m")
    page.wait_for_function("audioProbe.master.gain.value > 0.99")

    page.evaluate("""() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
    }""")
    page.wait_for_function(
        "audioProbe.contexts[0].state === 'suspended' && audioProbe.players.every(player => player.paused)"
    )
    page.evaluate("""() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
    }""")
    page.wait_for_function(
        "audioProbe.contexts[0].state === 'running' && audioProbe.players.some(player => !player.paused)"
    )
    assert errors == []


def test_dawn_selection_keeps_procedural_effects_when_music_cannot_decode(demo_url, gi_page):
    page, errors = gi_page
    tracks = prepare_audio_page(page)
    page.route("**/*.mp3", lambda route: route.fulfill(status=200, content_type="audio/mpeg", body=b"invalid audio"))
    page.goto(f"{demo_url}?q=potato&music=dawn&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    assert tracks == []

    page.locator("canvas").click()
    page.wait_for_function("audioProbe.contexts[0]?.state === 'running'")
    page.wait_for_function("audioProbe.players.some(player => player.error !== null)")
    assert tracks and all("/dawn-" in track for track in tracks)

    ramps = page.evaluate("audioProbe.effectRamps")
    page.keyboard.press("f")
    page.wait_for_function("(before) => audioProbe.effectRamps > before", arg=ramps)
    assert errors == []


def test_audio_can_sniff_mp3_with_generic_mime(demo_url, gi_page):
    page, errors = gi_page
    prepare_audio_page(page)
    page.route("**/*.mp3", lambda route: route.fulfill(response=route.fetch(), content_type="application/octet-stream"))
    page.goto(f"{demo_url}?q=potato&skipintro=1")
    page.wait_for_function("window.giProbe.frames >= 2", timeout=45_000)
    page.locator("canvas").focus()
    page.keyboard.press("f")
    page.wait_for_function("audioProbe.players.some(player => player.currentTime > 0.15)")
    assert errors == []
