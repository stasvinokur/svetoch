"""Regenerate the editable source layout for zone 1."""

from hashlib import blake2b
from pathlib import Path

from level.format import Raster
from level.io import load_materials, png_bytes


WIDTH, HEIGHT = 400, 52

# The y values mark the first air row below the ceiling and the first solid floor row.
CEILING = (
    (0, 34), (15, 33), (27, 35), (38, 31), (43, 25), (47, 19), (53, 15),
    (61, 12), (76, 10), (93, 11), (103, 14), (115, 19), (123, 24), (128, 39),
    (136, 24), (143, 19), (152, 16), (169, 15), (190, 12), (209, 13),
    (225, 18), (233, 25), (241, 32), (246, 37), (257, 38), (272, 39),
    (286, 38), (307, 39), (327, 38), (339, 35), (346, 33), (357, 34),
    (368, 32), (378, 30), (387, 31), (396, 32),
)
FLOOR = (
    (0, 44), (56, 45), (66, 44), (80, 43), (103, 44),
    (165, 45), (173, 46), (225, 45), (235, 44), (350, 43), (358, 42),
    (366, 41), (376, 40), (386, 39),
)


def profile(stops):
    for (start, y), (end, _) in zip(stops, (*stops[1:], (WIDTH, 0))):
        yield from [y] * (end - start)


def moss_patch(x: int, y: int) -> bool:
    sample = blake2b(f"zone1:{x // 6}:{y // 3}".encode("ascii"), digest_size=1).digest()[0]
    return sample < 120


def generate(ids: dict[str, int]) -> Raster:
    air, stone, moss, liquid = (ids[name] for name in ("air", "stone", "moss", "glowing_liquid"))
    glow = ids["glowing_moss"]
    cells = bytearray([air]) * (WIDTH * HEIGHT)
    for x, (ceiling, floor) in enumerate(zip(profile(CEILING), profile(FLOOR))):
        for y in range(HEIGHT):
            side_wall = x < 2 or x >= WIDTH - 2
            if side_wall or y < ceiling or y >= floor:
                at_surface = ceiling - 4 <= y < ceiling or floor <= y < floor + 3
                grown = 43 <= x < 386 and at_surface and not 128 <= x < 136 and moss_patch(x, y)
                cells[y * WIDTH + x] = moss if grown else stone
                if 80 <= x < 394 and not 128 <= x < 136:
                    rim = y == ceiling - 1 or y == floor
                    if rim and (x + 5) % 23 < 4 + (x // 23) % 4:
                        cells[y * WIDTH + x] = glow
            elif 165 <= x < 235 and 44 <= y < floor:
                cells[y * WIDTH + x] = liquid

    # One block of air through an eight-block-thick divider. The player walks underneath.
    crack_y = 31
    cells[crack_y * WIDTH + 128:crack_y * WIDTH + 136] = bytes([air]) * 8
    return Raster(WIDTH, HEIGHT, bytes(cells))


def main() -> None:
    content = Path(__file__).resolve().parents[1] / "content"
    materials = load_materials(content / "materials.json")
    raster = generate({material.name: material.id for material in materials.values()})
    palette = bytearray(256 * 3)
    for material in materials.values():
        start = material.id * 3
        palette[start:start + 3] = bytes.fromhex(material.layout_color[1:])
    path = content / "zones" / "zone1" / "layout.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png_bytes(raster, bytes(palette)))
    print(f"zone1: {raster.width}×{raster.height} blocks")


if __name__ == "__main__":
    main()
