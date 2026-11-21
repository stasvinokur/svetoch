"""Bake content/zones/<id> into assets/zones/<id>."""

from pathlib import Path

from level.io import run_baker


if __name__ == "__main__":
    run_baker(Path(__file__).resolve().parents[1])
