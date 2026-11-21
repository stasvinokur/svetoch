"""Decode layout colors, upscale material seams, and validate raster thickness."""

from hashlib import blake2b, sha256

from .format import BLOCK_SIZE, LevelError, Material, Raster


def decode_layout(width: int, height: int, rgba: bytes, materials: dict[int, Material]) -> Raster:
    if width <= 0 or height <= 0 or len(rgba) != width * height * 4:
        raise LevelError("invalid layout dimensions")
    palette = {
        bytes.fromhex(material.layout_color[1:]) + b"\xff": material.id
        for material in materials.values()
    }
    ids = bytearray()
    for offset in range(0, len(rgba), 4):
        color = rgba[offset:offset + 4]
        if color not in palette:
            x, y = (offset // 4) % width, (offset // 4) // width
            description = f"unknown layout color #{color[:3].hex()}"
            if color[3] != 255:
                description += f" (alpha {color[3]})"
            raise LevelError(f"{description} at block ({x}, {y})")
        ids.append(palette[color])
    return Raster(width, height, bytes(ids))


def upscale(layout: Raster, materials: dict[int, Material], zone_id: str) -> Raster:
    size = BLOCK_SIZE
    width = layout.width * size
    rows = bytearray()
    block_bytes = [bytes([i]) * size for i in range(256)]
    for y in range(layout.height):
        row = layout.pixels[y * layout.width:(y + 1) * layout.width]
        rows.extend(b"".join(block_bytes[index] for index in row) * size)

    seed = sha256(zone_id.encode("utf-8")).digest()

    def move_seam(a: int, b: int, x: int, y: int, vertical: bool) -> None:
        if a == b:
            return
        first, second = materials[a], materials[b]
        if first.solid != second.solid or first.occluder != second.occluder:
            return
        strength = (first.edge_noise.strength + second.edge_noise.strength) / 2
        max_shift = round(strength * ((size - 1) // 2))
        if max_shift == 0:
            return
        scale = round((first.edge_noise.scale + second.edge_noise.scale) / 2)
        # Keep the seam endpoints fixed.
        for along in range(1, size - 1):
            distance = (y if vertical else x) + along
            key = f"{int(vertical)}:{x if vertical else y}:{distance // scale}".encode("ascii")
            sample = blake2b(key, key=seed, digest_size=2).digest()
            shift = int.from_bytes(sample, "little") % (2 * max_shift + 1) - max_shift
            start = (y + along) * width + x if vertical else y * width + x + along
            stride = 1 if vertical else width
            for delta in range(min(0, shift), max(0, shift)):
                target = start + stride * delta
                # A perpendicular seam can meet this one already displaced. Keep its material.
                if rows[target] == (a if shift < 0 else b):
                    rows[target] = b if shift < 0 else a

    for y in range(layout.height):
        for x in range(layout.width):
            current = layout.at(x, y)
            if x > 0:
                move_seam(layout.at(x - 1, y), current, x * size, y * size, True)
            if y > 0:
                move_seam(layout.at(x, y - 1), current, x * size, y * size, False)
    return Raster(width, layout.height * size, bytes(rows))


def validate_thickness(raster: Raster, materials: dict[int, Material]) -> None:
    """Every occupied horizontal and vertical run must be at least one block thick."""
    width, height = raster.width, raster.height
    masks = bytes(
        int(materials[index].solid) | (int(materials[index].occluder) << 1)
        if index in materials else 0
        for index in range(256)
    )
    occupied = raster.pixels.translate(masks)

    for mask, label in ((1, "solid wall"), (2, "light occluder")):
        for vertical in (False, True):
            lines, length = (width, height) if vertical else (height, width)
            step = width if vertical else 1
            for line in range(lines):
                start = line if vertical else line * width
                run = 0
                for along, value in enumerate(occupied[start:start + length * step:step], start=1):
                    if value & mask:
                        run += 1
                        continue
                    if 0 < run < BLOCK_SIZE:
                        _thin_wall(line, along - run - 1, vertical, run, label)
                    run = 0
                if 0 < run < BLOCK_SIZE:
                    _thin_wall(line, length - run, vertical, run, label)


def _thin_wall(line: int, start: int, vertical: bool, thickness: int, label: str) -> None:
    x, y = (line, start) if vertical else (start, line)
    axis = "vertical" if vertical else "horizontal"
    raise LevelError(
        f"{label} too thin at world pixel ({x}, {y}), block ({x // BLOCK_SIZE}, {y // BLOCK_SIZE}): "
        f"{thickness} px {axis}, minimum {BLOCK_SIZE} px"
    )
