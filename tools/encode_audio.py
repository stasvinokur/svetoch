"""Encode a WAV or FLAC source as a metadata-free game music track."""

import argparse
from collections.abc import Callable
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


MAX_TRACK_BYTES = 3_000_000
FADE_SECONDS = 0.8
SAMPLE_RATE = 44_100
Run = Callable[[list[str]], str]


def track_name(source: Path) -> str:
    name = source.stem.lower()
    if source.suffix.lower() not in {".wav", ".flac"}:
        raise ValueError("Ожидается исходник WAV или FLAC")
    if not name.isascii() or not name[0:1].isalpha() or not all(c.isalnum() or c in "-_" for c in name):
        raise ValueError("Имя трека должно начинаться с буквы и содержать только ASCII-буквы, цифры, - или _")
    return f"{name}.mp3"


def ffmpeg_args(source: Path, output: Path, duration: float) -> list[str]:
    if not 2 * FADE_SECONDS < duration < float("inf"):
        raise ValueError("Недостаточная или некорректная длительность трека")
    filters = (
        f"loudnorm=I=-18:TP=-2:LRA=11,aresample={SAMPLE_RATE},"
        f"afade=t=in:d={FADE_SECONDS},afade=t=out:st={duration - FADE_SECONDS:.6f}:d={FADE_SECONDS}"
    )
    return [
        "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", str(source),
        "-map", "0:a:0", "-map_metadata", "-1", "-map_metadata:s:a", "-1", "-map_chapters", "-1",
        "-af", filters, "-ar", str(SAMPLE_RATE), "-ac", "2", "-c:a", "libmp3lame",
        "-b:a", "112k", "-id3v2_version", "0", "-write_id3v1", "0",
        # FFmpeg's optional Xing/Info frame exposes an encoder tag even without ID3.
        "-write_xing", "0", str(output),
    ]


def run_process(args: list[str]) -> str:
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def source_duration(source: Path, run: Run) -> float:
    return float(run([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(source),
    ]))


def verify_metadata(track: Path, run: Run) -> None:
    probe = json.loads(run([
        "ffprobe", "-v", "error", "-show_entries", "format_tags:stream_tags",
        "-of", "json", str(track),
    ]))
    for entry in [probe.get("format", {}), *probe.get("streams", [])]:
        if entry.get("tags"):
            raise ValueError(f"В файле {track.name} остались метаданные")


def encode(source: Path, output_dir: Path, run: Run = run_process) -> Path:
    output = output_dir / track_name(source)
    duration = source_duration(source, run)
    # The temporary file shares the destination filesystem for atomic replacement.
    with TemporaryDirectory(dir=output_dir) as directory:
        staged = Path(directory) / output.name
        run(ffmpeg_args(source, staged, duration))
        verify_metadata(staged, run)
        if staged.stat().st_size > MAX_TRACK_BYTES:
            raise ValueError("Трек больше 3 МБ. Подготовьте чистую петлю длительностью 2–2.5 мин.")
        staged.replace(output)
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    args = parser.parse_args()
    try:
        output = encode(args.source, Path(__file__).resolve().parents[1] / "assets/audio")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")
    print(f"{output.name} {output.stat().st_size} B")


if __name__ == "__main__":
    main()
