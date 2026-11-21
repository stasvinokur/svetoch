"""File and Pillow adapters for the offline zone tools."""

import argparse
from io import BytesIO
import json
import os
from pathlib import Path

from PIL import Image

from .format import PACK_LIMIT, ZONE_ID, LevelError, Raster, parse_entities, parse_materials, parse_player, zone_json
from .raster import decode_layout, upscale, validate_thickness
from .validate import validate_entities


def _read_json(path: Path, parse):
    def pairs(entries):
        result = {}
        for key, value in entries:
            if key in result:
                raise LevelError(f"duplicate JSON field {key}")
            result[key] = value
        return result

    try:
        return parse(json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=pairs))
    except ValueError as error:
        raise LevelError(f"{path.name}: {error}") from error


def load_materials(path: Path):
    return _read_json(path, parse_materials)


def png_bytes(raster: Raster, palette: bytes | None = None) -> bytes:
    with Image.frombytes("P" if palette is not None else "L", (raster.width, raster.height), raster.pixels) as image:
        if palette is not None:
            image.putpalette(palette)
        output = BytesIO()
        image.save(output, format="PNG", optimize=False, compress_level=9, compress_type=0)
    return output.getvalue()


def bake_directory(source: Path, output: Path) -> tuple[int, int, int]:
    zone_id = source.name
    if not ZONE_ID.fullmatch(zone_id):
        raise LevelError(f"invalid zone id {zone_id!r}")
    content = source.parent.parent
    materials_file = content / "materials.json"
    materials = load_materials(materials_file)
    player = _read_json(content / "player.json", parse_player)
    entities = _read_json(source / "entities.json", parse_entities)
    with Image.open(source / "layout.png", formats=("PNG",)) as image:
        with image.convert("RGBA") as rgba:
            layout = decode_layout(rgba.width, rgba.height, rgba.tobytes(), materials)

    validate_entities(layout, materials, entities, player)
    raster = upscale(layout, materials, zone_id)
    validate_thickness(raster, materials)
    png = png_bytes(raster)
    materials_path = Path(os.path.relpath(materials_file, output)).as_posix()
    metadata = zone_json(zone_id, raster, entities, materials_path)
    pack_bytes = len(png) + len(metadata)
    if pack_bytes > PACK_LIMIT:
        raise LevelError(f"zone pack is {pack_bytes:,} bytes, limit is {PACK_LIMIT:,} bytes")

    # Validate and encode the full pack before touching existing output.
    output.mkdir(parents=True, exist_ok=True)
    (output / "material.png").write_bytes(png)
    (output / "zone.json").write_bytes(metadata)
    return raster.width, raster.height, pack_bytes


def run_baker(root: Path) -> None:
    parser = argparse.ArgumentParser(description="Bake a block layout and entities into a zone pack.")
    parser.add_argument("source", type=Path, help="source directory, e.g. content/zones/zone1")
    args = parser.parse_args()
    source = args.source.resolve()
    try:
        width, height, pack_bytes = bake_directory(source, root / "assets" / "zones" / source.name)
    except (LevelError, OSError, Image.DecompressionBombError) as error:
        parser.exit(1, f"bake_level: {error}\n")
    print(f"{source.name}: {width}×{height} world pixels, {pack_bytes:,} bytes")
