"""Entity placement and reachability on the authored block grid."""

from collections import deque
from math import ceil, cos, floor, radians, sin, sqrt
import re

from .format import Crystal, Entities, LevelError, Material, Pendulum, PlayerPhysics, Point, Pool, Raster, Rect


EPSILON = 1e-8


class CollisionGrid:
    def __init__(self, layout: Raster, materials: dict[int, Material], half_width: float):
        self.width = layout.width
        self.height = layout.height
        flags = bytes(int(index in materials and materials[index].solid) for index in range(256))
        solid = layout.pixels.translate(flags)
        self.rows = tuple(solid[start:start + self.width] for start in range(0, len(solid), self.width))
        self.supports = tuple(self._support_spans(row, half_width) for row in self.rows)
        obstacles = layout.pixels.translate(bytes(
            solid_flag or int(index in materials and materials[index].name == "lava")
            for index, solid_flag in enumerate(flags)
        ))
        self.obstacles = tuple(obstacles[start:start + self.width]
                               for start in range(0, len(obstacles), self.width))

    @staticmethod
    def _support_spans(row: bytes, half_width: float) -> list[tuple[float, float]]:
        spans = []
        for run in re.finditer(b"\x01+", row):
            left, right = run.start() - half_width, run.end() + half_width
            if spans and left <= spans[-1][1] + EPSILON:
                spans[-1] = (spans[-1][0], right)
            else:
                spans.append((left, right))
        return spans

    def _overlaps(self, rows, left: float, top: float, right: float, bottom: float) -> bool:
        x0, x1 = floor(left + EPSILON), ceil(right - EPSILON)
        y0, y1 = floor(top + EPSILON), ceil(bottom - EPSILON)
        return any(rows[y].find(b"\x01", x0, x1) >= 0 for y in range(y0, y1))

    def overlaps_solid(self, left: float, top: float, right: float, bottom: float) -> bool:
        return self._overlaps(self.rows, left, top, right, bottom)

    def fits(self, point: Point, half_width: float, height: float) -> bool:
        left, right, top = point.x - half_width, point.x + half_width, point.y - height
        return (
            left >= -EPSILON and right <= self.width + EPSILON
            and top >= -EPSILON and point.y <= self.height + EPSILON
            and not self._overlaps(self.obstacles, left, top, right, point.y)
        )

    def support_at(self, point: Point) -> tuple[float, float] | None:
        row = round(point.y)
        if abs(point.y - row) > EPSILON or not 0 <= row < self.height:
            return None
        return next((span for span in self.supports[row] if span[0] + EPSILON < point.x < span[1] - EPSILON), None)

    def clears_motion(self, start: Point, end: Point, half_width: float, height: float,
                      curvature: float) -> bool:
        """Sweep the hitbox along y(t) = y0 + dy*t + curvature*t*(t-1), 0 <= t <= 1."""
        dx, dy = end.x - start.x, end.y - start.y
        left = min(start.x, end.x) - half_width
        right = max(start.x, end.x) + half_width

        def foot_y(t: float) -> float:
            return start.y + dy * t - curvature * t * (1 - t)

        apex = (1 - dy / curvature) / 2 if curvature else 0
        if 0 < apex < 1 and foot_y(apex) < height - EPSILON:
            return False
        for col in range(floor(left + EPSILON), ceil(right - EPSILON)):
            # Check each column only over the time interval when it overlaps the hitbox.
            lo, hi = 0, 1
            if dx:
                enter = (col - half_width - start.x) / dx
                leave = (col + 1 + half_width - start.x) / dx
                lo, hi = max(0, min(enter, leave)), min(1, max(enter, leave))
            low, high = sorted((foot_y(lo), foot_y(hi)))
            if lo < apex < hi:
                low = foot_y(apex)
            if self._overlaps(self.obstacles, col, low - height, col + 1, high):
                return False
        return True


def _location(point: Point) -> str:
    return f"block ({point.x:g}, {point.y:g})"


def validate_entities(layout: Raster, materials: dict[int, Material],
                      entities: Entities, player: PlayerPhysics) -> None:
    half_width = player.width / 2
    grid = CollisionGrid(layout, materials, half_width)
    if entities.exit.half_width is not None and entities.exit.half_width > grid.width:
        raise LevelError(f"exit.halfWidth exceeds zone width at {_location(entities.exit)}")
    if entities.pendulums and not any(
        material.name == "iron" and material.occluder and not material.solid for material in materials.values()
    ):
        raise LevelError("pendulums need non-solid, occluding iron")
    named_entities = [
        (f"{key}[{index}]", entity)
        for key, group in entities.groups()
        for index, entity in enumerate(group)
    ]
    required = [("exit", entities.exit)]
    required.extend((f"checkpoints[{index}]", point) for index, point in enumerate(entities.checkpoints))
    markers = {"spawn", *(name for name, _ in required)}
    for name, point in [("spawn", entities.spawn), ("exit", entities.exit), *named_entities]:
        if not (0 <= point.x < grid.width and 0 <= point.y < grid.height):
            raise LevelError(f"{name} outside the zone at {_location(point)}")
        if isinstance(point, Rect):
            right, bottom = point.x + point.width, point.y + point.height
            if right > grid.width or bottom > grid.height:
                raise LevelError(f"{name} rectangle outside the zone at {_location(point)}")
            if grid.overlaps_solid(point.x, point.y, right, bottom):
                raise LevelError(f"{name} rectangle overlaps solid material at {_location(point)}")
            if isinstance(point, Pool):
                material = materials.get(point.material)
                if material is None or material.emissive.strength <= 0:
                    raise LevelError(f"{name} needs an emissive material at {_location(point)}")
        elif name in markers:
            if not grid.fits(point, half_width, player.height):
                raise LevelError(f"{name} player hitbox outside the zone or in solid material or lava at {_location(point)}")
        elif isinstance(point, Crystal) and materials[layout.at(floor(point.x), floor(point.y))].occluder:
            raise LevelError(f"{name} inside occluding material at {_location(point)}")
        elif grid.rows[floor(point.y)][floor(point.x)]:
            raise LevelError(f"{name} inside solid material at {_location(point)}")
        elif isinstance(point, Pendulum):
            # Three blocks cover the rotated hammer head at either end of the sweep.
            angle = radians(point.amplitude)
            side = point.length * sin(angle) + 3
            top = min(point.y - 0.5, point.y + point.length * cos(angle) - 3)
            if top < 0 or point.x < side or point.x + side > grid.width or point.y + point.length + 3 > grid.height:
                raise LevelError(f"{name} sweep outside the zone at {_location(point)}")
        elif name.startswith("levers[") and grid.obstacles[floor(point.y)][floor(point.x)]:
            raise LevelError(f"{name} inside lava at {_location(point)}")

    remaining = _unreachable(grid, player, entities.spawn, {point for _, point in required})
    if remaining:
        errors = [f"{name} unreachable from spawn at {_location(point)}" for name, point in required
                  if point in remaining]
        raise LevelError("\n".join(errors))


def _unreachable(grid: CollisionGrid, player: PlayerPhysics, spawn: Point,
                 goals: set[Point]) -> set[Point]:
    half_width = player.width / 2
    height = player.height
    jump_root = sqrt(player.jump_height)
    max_span = player.jump_length * ((1 + sqrt(player.jump_height + grid.height) / jump_root) / 2)

    ground = [[] for _ in range(grid.width)]
    for y, spans in enumerate(grid.supports):
        if not spans:
            continue
        for col in range(grid.width):
            point = Point(col + 0.5, y)
            if grid.support_at(point) and grid.fits(point, half_width, height):
                ground[col].append(point)

    def can_move(start: Point, end: Point, support: tuple[float, float] | None) -> bool:
        dx, dy = abs(end.x - start.x), end.y - start.y
        if support and abs(dy) <= EPSILON and dx <= 1 + EPSILON and support[0] <= end.x <= support[1]:
            if grid.clears_motion(start, end, half_width, height, 0):
                return True
        # Time is expressed as a fraction of the same-height flight time (jump_length / run_speed).
        # Thus jump_length also measures the fastest horizontal travel in one unit of flight time.
        if support and dy >= -player.jump_height:
            landing_root = sqrt(player.jump_height + dy)
            paths = ((jump_root + landing_root) ** 2,)
            if dy < 0 and end in goals:
                paths += ((dy / (jump_root + landing_root)) ** 2,)
        elif support is None and dy >= 0:
            paths = (dy,)
        else:
            return False
        for curvature in paths:
            span = player.jump_length * (sqrt(curvature) / jump_root / 2)
            if dx <= span + EPSILON and grid.clears_motion(start, end, half_width, height, curvature):
                return True
        return False

    queue = deque([spawn])
    seen = {spawn}
    while queue and goals:
        point = queue.popleft()
        support = grid.support_at(point)
        goals = {goal for goal in goals if not can_move(point, goal, support)}
        reach = max(1, max_span)
        first = ceil(max(0, point.x - reach - 0.5))
        last = floor(min(grid.width - 1, point.x + reach - 0.5))
        for col in range(first, last + 1):
            for target in ground[col]:
                if target not in seen and can_move(point, target, support):
                    seen.add(target)
                    queue.append(target)

        if support:
            # A fall starts where the hitbox stops overlapping its last supporting block.
            for edge in support:
                ledge = Point(edge, point.y)
                if (
                    abs(edge - point.x) <= 1 + EPSILON and ledge not in seen
                    and grid.fits(ledge, half_width, height)
                    and grid.clears_motion(point, ledge, half_width, height, 0)
                ):
                    seen.add(ledge)
                    queue.append(ledge)
    return goals
