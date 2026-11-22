"""Regenerate the editable block layout for the Crystal Grotto."""

from pathlib import Path

from level.format import Raster
from level.io import load_materials, png_bytes


WIDTH, HEIGHT = 300, 52

# First air row and first solid row of the cave profile.
CEILING = (
    (0, 38), (16, 37), (25, 35), (33, 28), (42, 21), (48, 14),
    (60, 9), (73, 6), (87, 8), (99, 11), (108, 16), (118, 23),
    (127, 31), (134, 37), (151, 38), (169, 36), (177, 32),
    (185, 28), (195, 23), (208, 19), (222, 17), (232, 20),
    (246, 23), (258, 26), (270, 28), (282, 30), (290, 29),
)
FLOOR = (
    (0, 46), (62, 47), (91, 46), (114, 45), (181, 44),
    (205, 43), (215, 42), (228, 41), (243, 40), (255, 39),
    (264, 38), (273, 37), (282, 36),
)

# Small, uneven facets on the cave shell and along the ascending ledges.
VEINS = (
    (48, 14, 47, 5), (62, 12, 47, 7), (83, 12, 47, 5),
    (102, 17, 46, 7), (126, 34, 45, 5), (137, 39, 45, 4),
    (150, 40, 45, 5), (161, 40, 45, 4), (173, 37, 45, 5),
    (195, 26, 44, 6), (207, 24, 43, 4), (216, 23, 42, 6),
    (229, 23, 41, 5), (244, 28, 40, 5), (264, 31, 38, 4),
)


def profile(stops):
    for (start, y), (end, _) in zip(stops, (*stops[1:], (WIDTH, 0))):
        yield from [y] * (end - start)


def generate(ids: dict[str, int]) -> Raster:
    air, stone, crystal, glow = (ids[name] for name in ("air", "stone", "crystal", "glowing_moss"))
    cells = bytearray([air]) * (WIDTH * HEIGHT)
    for x, (ceiling, floor) in enumerate(zip(profile(CEILING), profile(FLOOR))):
        if x < 2 or x >= WIDTH - 2:
            ceiling = HEIGHT
        for y in range(HEIGHT):
            if y < ceiling or y >= floor:
                cells[y * WIDTH + x] = stone
    for left, upper, lower, span in VEINS:
        for dx in range(span):
            depth = min(dx + 1, span - dx, 3)
            for y in range(upper - 4, upper):
                if cells[y * WIDTH + left + dx] == stone and y >= upper - 5 + depth:
                    cells[y * WIDTH + left + dx] = crystal
            for y in range(lower, min(HEIGHT, lower + depth)):
                if cells[y * WIDTH + left + dx] == stone:
                    cells[y * WIDTH + left + dx] = crystal

    # Mark the landing lip of each upward step with a patch visible in the dark.
    for (_, previous), (x, floor) in zip(FLOOR, FLOOR[1:]):
        if floor < previous:
            edge = floor * WIDTH + x
            cells[edge:edge + 3] = bytes([glow]) * 3

    # Trace the exit alcove on the existing rock, from its threshold to the canopy.
    for x in range(289, 299):
        ceiling_edge = 29 if x == 289 else 28
        cells[ceiling_edge * WIDTH + x] = glow
        cells[36 * WIDTH + x] = glow
    for y in range(29, 36):
        cells[y * WIDTH + 298] = glow

    # A hanging stone divider shadows the first crystal from the entrance.
    for x in range(18, 22):
        for y in range(37, 42):
            cells[y * WIDTH + x] = stone
    return Raster(WIDTH, HEIGHT, bytes(cells))


def main() -> None:
    content = Path(__file__).resolve().parents[1] / "content"
    materials = load_materials(content / "materials.json")
    raster = generate({material.name: material.id for material in materials.values()})
    palette = bytearray(256 * 3)
    for material in materials.values():
        start = material.id * 3
        palette[start:start + 3] = bytes.fromhex(material.layout_color[1:])
    path = content / "zones" / "zone2" / "layout.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png_bytes(raster, bytes(palette)))
    print(f"zone2: {raster.width}×{raster.height} blocks")


if __name__ == "__main__":
    main()
