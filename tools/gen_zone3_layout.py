"""Regenerate the block layout and entity placement for the Lava Forge."""

import json
from pathlib import Path

from level.format import Raster
from level.io import load_materials, png_bytes


WIDTH, HEIGHT = 300, 52
CEILING = (
    (0, 37), (19, 36), (27, 32), (34, 26), (44, 20), (58, 15),
    (71, 12), (86, 14), (95, 18), (105, 22), (115, 27), (126, 30),
    (135, 23), (147, 19), (155, 20), (164, 18), (174, 22), (184, 28),
    (193, 35), (208, 34), (219, 30), (231, 26), (247, 28), (263, 31),
    (279, 33), (290, 34),
)
FLOOR = ((0, 43), (111, 44), (121, 43), (186, 44),
         (231, 43), (251, 42), (282, 41))
RIVERS = ((46, 109), (145, 178))
PLATFORMS = ((51, 60), (65, 74), (79, 91), (96, 109), (150, 159), (164, 173))


def generate(ids: dict[str, int]) -> Raster:
    air, stone, lava, iron = (ids[name] for name in ("air", "stone", "lava", "iron"))
    cells = bytearray([air]) * (WIDTH * HEIGHT)

    def fill(left, top, right, bottom, material):
        for y in range(top, bottom):
            start = y * WIDTH + left
            cells[start:start + right - left] = bytes([material]) * (right - left)

    for x in range(2, WIDTH - 2):
        ceiling = next(y for start, y in reversed(CEILING) if start <= x)
        floor = next(y for start, y in reversed(FLOOR) if start <= x)
        if any(left <= x < right for left, right in RIVERS):
            floor = 50
        fill(x, 0, x + 1, ceiling, stone)
        fill(x, floor, x + 1, HEIGHT, stone)
    fill(0, 0, 2, HEIGHT, stone)
    fill(WIDTH - 2, 0, WIDTH, HEIGHT, stone)

    for left, right in RIVERS:
        fill(left, 46, right, 50, lava)
    for left, right in PLATFORMS:
        fill(left, 43, right, 45, stone)
        inset = (right - left - 2) // 2
        fill(left + inset, 45, right - inset, 46, stone)

    # Anchor bracket, stepped stone ribs, and the handle beside the forge.
    fill(159, 20, 162, 22, iron)
    fill(160, 22, 161, 23, iron)
    fill(168, 18, 171, 24, stone)
    fill(176, 22, 180, 26, stone)
    fill(224, 30, 227, 35, stone)
    fill(236, 26, 239, 31, stone)
    fill(275, 41, 278, 42, iron)
    fill(276, 39, 277, 41, iron)
    fill(277, 38, 278, 39, iron)
    return Raster(WIDTH, HEIGHT, bytes(cells))


def entities(lava_id: int) -> dict:
    def point(x, y):
        return {"x": x, "y": y}

    def rect(x, y, width, height):
        return {**point(x, y), "width": width, "height": height}

    def light(x, y, color, radius, power):
        return {**point(x, y), "color": color, "radius": radius, "power": power,
                "flicker": {"amount": 0.18, "hz": 1.35}}

    return {
        "title": "III. Лавовая кузня",
        "spawn": point(5.5, 43),
        "exit": point(294.5, 41),
        "checkpoints": [point(41.5, 43), point(84.5, 43), point(120.5, 44),
                        point(141.5, 43), point(183.5, 43), point(273.5, 42)],
        "lights": [
            light(8.5, 41.75, "#ffa468", 0.5, 2.8),
            light(126, 40.5, "#ff8c4b", 0.52, 3.4),
            light(197, 42.5, "#cb8872", 0.5, 3.5),
            light(274.5, 40.75, "#ffb06e", 0.48, 2.5),
            light(294.5, 39, "#ffce87", 0.55, 4.2),
        ],
        "pools": [{**rect(left, 46, right - left, 4), "material": lava_id}
                  for left, right in RIVERS],
        "fireflies": [],
        "pendulums": [{**point(160.5, 23), "length": 14.5, "amplitude": 34, "period": 4.8}],
        "levers": [point(277, 38.75)],
        "hints": [{**rect(41, 40, 5, 3), "kind": "jump"},
                  {**rect(275, 39.5, 4, 2.5), "kind": "lever"},
                  {**rect(292, 39, 5, 2), "kind": "action"}],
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
    path = content / "zones" / "zone3"
    path.mkdir(parents=True, exist_ok=True)
    (path / "layout.png").write_bytes(png_bytes(raster, bytes(palette)))
    (path / "entities.json").write_text(
        json.dumps(entities(ids["lava"]), ensure_ascii=False, indent=2) + "\n", encoding="utf-8",
    )
    print(f"zone3: {raster.width}×{raster.height} blocks")


if __name__ == "__main__":
    main()
