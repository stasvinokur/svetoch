"""Regenerate the block layout and entity placement for Dawn."""

import json
from pathlib import Path

from level.format import Raster
from level.io import load_materials, png_bytes


WIDTH, HEIGHT = 224, 52
MOUTH, CLIFF = 38, 218
FLOOR = (
    (0, 43), (42, 42), (53, 41), (65, 40), (75, 41), (83, 42),
    (95, 41), (107, 40), (118, 39), (129, 40), (141, 41), (151, 40),
    (163, 39), (176, 38), (190, 39), (202, 38),
)
PINES = ((60, 10), (87, 13), (113, 9), (134, 16), (156, 11), (177, 14), (193, 9))


def floor_at(x: int) -> int:
    return next(y for start, y in reversed(FLOOR) if start <= x)


def generate(ids: dict[str, int]) -> Raster:
    sky, air, stone, grass, wood, needles = (
        ids[name] for name in ("open_air", "air", "stone", "grass", "wood", "needles")
    )
    cells = bytearray([sky]) * (WIDTH * HEIGHT)

    def fill(left, top, right, bottom, material):
        row = bytes([material]) * (right - left)
        for y in range(top, bottom):
            start = y * WIDTH + left
            cells[start:start + len(row)] = row

    for x in range(CLIFF):
        floor = floor_at(x)
        fill(x, floor, x + 1, HEIGHT, stone)
        if x >= MOUTH:
            fill(x, floor, x + 1, floor + 1 + (x % 8 in (0, 1, 2)), grass)
        else:
            ceiling = 37 if x < 21 else 36 - (x - 21) // 4
            fill(x, 0, x + 1, ceiling, stone)
            fill(x, ceiling, x + 1, floor, air)
    fill(0, 0, 3, HEIGHT, stone)
    # Jagged edge of the cave roof and strata at the foot of the cliff.
    fill(38, 12, 40, 26, stone)
    fill(40, 15, 42, 21, stone)
    fill(37, 0, 38, 28, stone)
    fill(218, 43, 220, HEIGHT, stone)
    fill(220, 48, 222, HEIGHT, stone)

    for x, height in PINES:
        floor = floor_at(x)
        crown = floor - height
        fill(x, crown, x + 1, floor, wood)
        # Off-center, tapered tiers joined to a trunk. Both materials cast shadows.
        for y in range(crown, floor - 3):
            spread = min(4, (y - crown) // 3)
            offset = (x + (y - crown) // 3) % 2 if spread else 0
            fill(x - spread - offset, y, x + 1 + spread, y + 1, needles)

    for x, height in ((72, 3), (100, 2), (123, 4), (169, 3), (207, 4)):
        floor = floor_at(x)
        fill(x - 1, floor - 1, x + 3, floor, wood)
        fill(x, floor - height, x + 2, floor - 1, wood)
    return Raster(WIDTH, HEIGHT, bytes(cells))


def entities() -> dict:
    def point(x):
        return {"x": x, "y": floor_at(int(x))}

    return {
        "title": "IV. Рассвет",
        "spawn": point(8.5),
        "exit": point(215.5),
        "checkpoints": [point(x) for x in (38.5, 67.5, 121.5, 180.5, 211.5)],
        "lights": [
            {"x": x, "y": 41, "color": "#e6a77d", "radius": 0.46, "power": power,
             "flicker": {"amount": 0.16, "hz": 1.3}}
            for x, power in ((9.5, 2.3), (28.5, 1.4))
        ],
        "pools": [],
        "fireflies": [],
        "hints": [
            {"x": 39, "y": 39, "width": 3, "height": 4, "kind": "jump"},
        ],
    }


def main() -> None:
    content = Path(__file__).resolve().parents[1] / "content"
    materials = load_materials(content / "materials.json")
    ids = {material.name: material.id for material in materials.values()}
    raster = generate(ids)
    palette = bytearray(256 * 3)
    for material in materials.values():
        start = material.id * 3
        palette[start:start + 3] = bytes.fromhex(material.layout_color[1:])
    path = content / "zones" / "zone4"
    path.mkdir(parents=True, exist_ok=True)
    (path / "layout.png").write_bytes(png_bytes(raster, bytes(palette)))
    (path / "entities.json").write_text(json.dumps(entities(), ensure_ascii=False, indent=2) + "\n",
                                        encoding="utf-8")
    print(f"zone4: {raster.width}×{raster.height} blocks")


if __name__ == "__main__":
    main()
