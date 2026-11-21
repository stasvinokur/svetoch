import json
from pathlib import Path

import pytest

from tools.encode_audio import ffmpeg_args, source_duration, track_name, verify_metadata


def test_names_match_host_constraints_and_accept_wav_and_flac():
    assert track_name(Path("incoming/Cave.WAV")) == "cave.mp3"
    assert track_name(Path("incoming/dawn-02.flac")) == "dawn-02.mp3"
    for name in ("cave.mp3", "two tracks.wav", "пещера.wav", "-cave.wav"):
        with pytest.raises(ValueError):
            track_name(Path(name))


def test_ffmpeg_uses_stereo_cbr_normalization_and_fades_with_no_tags():
    args = ffmpeg_args(Path("cave.wav"), Path("cave.mp3"), 204)
    for flag, value in (
        ("-ar", "44100"), ("-ac", "2"), ("-b:a", "112k"), ("-map_metadata", "-1"),
        ("-map_metadata:s:a", "-1"), ("-id3v2_version", "0"), ("-write_id3v1", "0"), ("-write_xing", "0"),
    ):
        assert args[args.index(flag) + 1] == value
    filters = args[args.index("-af") + 1]
    assert "loudnorm=I=-18:" in filters
    assert "afade=t=in:d=0.8" in filters
    assert "afade=t=out:st=203.200000:d=0.8" in filters


def test_probe_checks_format_and_stream_tags_with_fake_runner():
    track = Path("cave.mp3")

    def run(args: list[str]) -> str:
        assert args[0] == "ffprobe"
        assert args[-1] == str(track)
        entries = args[args.index("-show_entries") + 1]
        if entries == "format=duration":
            return "203.990"
        assert entries == "format_tags:stream_tags"
        return json.dumps(report)

    assert source_duration(track, run) == 203.990
    report = {"format": {}, "streams": [{}]}
    verify_metadata(track, run)
    report["format"] = {"tags": {"comment": "fixture"}}
    with pytest.raises(ValueError, match="метаданные"):
        verify_metadata(track, run)
    report = {"format": {}, "streams": [{"tags": {"encoder": "fixture"}}]}
    with pytest.raises(ValueError, match="метаданные"):
        verify_metadata(track, run)
