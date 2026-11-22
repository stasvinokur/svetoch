"""Source format and deterministic serialization, independent of files and images."""

from dataclasses import asdict, dataclass
import json
import re


BLOCK_SIZE = 8
FORMAT_VERSION = 1
PACK_LIMIT = 500_000
ZONE_ID = re.compile(r"[a-z0-9][a-z0-9_-]*")
HEX_COLOR = re.compile(r"#[0-9a-fA-F]{6}")
HINT_KINDS = {"throw", "color", "jump", "action", "exitApproach", "crystal", "lever"}
MAX_CRYSTALS = 32
MAX_FORGE_ENTITIES = 8


class LevelError(ValueError):
    """Invalid zone content."""


@dataclass(frozen=True)
class Emissive:
    color: str
    strength: float


@dataclass(frozen=True)
class EdgeNoise:
    strength: float
    scale: float


@dataclass(frozen=True)
class Material:
    id: int
    name: str
    layout_color: str
    albedo: str
    emissive: Emissive
    occluder: bool
    solid: bool
    bounce: float
    edge_noise: EdgeNoise


@dataclass(frozen=True)
class PlayerPhysics:
    run_speed: float
    jump_height: float
    jump_length: float
    width: float
    height: float


@dataclass(frozen=True)
class Raster:
    width: int
    height: int
    pixels: bytes

    def __post_init__(self):
        if self.width <= 0 or self.height <= 0 or len(self.pixels) != self.width * self.height:
            raise LevelError("invalid raster dimensions")

    def at(self, x: int, y: int) -> int:
        return self.pixels[y * self.width + x]


@dataclass(frozen=True)
class Point:
    x: float
    y: float

    def in_world_pixels(self) -> dict:
        fields = asdict(self)
        for key in ("x", "y", "width", "height", "radius", "length"):
            if key in fields:
                fields[key] *= BLOCK_SIZE
        return fields


@dataclass(frozen=True)
class Exit(Point):
    half_width: float | None = None

    def in_world_pixels(self) -> dict:
        fields = {"x": self.x * BLOCK_SIZE, "y": self.y * BLOCK_SIZE}
        if self.half_width is not None:
            fields["halfWidth"] = self.half_width * BLOCK_SIZE
        return fields


@dataclass(frozen=True)
class Flicker:
    amount: float
    hz: float


@dataclass(frozen=True)
class Crystal(Point):
    color: str
    radius: float


@dataclass(frozen=True)
class Pendulum(Point):
    length: float
    amplitude: float
    period: float


@dataclass(frozen=True)
class Light(Point):
    color: str
    radius: float
    power: float
    flicker: Flicker


@dataclass(frozen=True)
class Rect(Point):
    width: float
    height: float


@dataclass(frozen=True)
class Pool(Rect):
    material: int


@dataclass(frozen=True)
class Fireflies(Point):
    count: int
    radius: float
    towards_exit: bool


@dataclass(frozen=True)
class Hint(Rect):
    kind: str


@dataclass(frozen=True)
class Entities:
    title: str
    spawn: Point
    exit: Exit
    checkpoints: tuple[Point, ...]
    lights: tuple[Light, ...]
    pools: tuple[Pool, ...]
    fireflies: tuple[Fireflies, ...]
    hints: tuple[Hint, ...]
    crystals: tuple[Crystal, ...] | None = None
    pendulums: tuple[Pendulum, ...] | None = None
    levers: tuple[Point, ...] | None = None

    def groups(self):
        yield "checkpoints", self.checkpoints
        yield "lights", self.lights
        yield "pools", self.pools
        yield "fireflies", self.fireflies
        yield "hints", self.hints
        if self.crystals is not None:
            yield "crystals", self.crystals
        if self.pendulums is not None:
            yield "pendulums", self.pendulums
        if self.levers is not None:
            yield "levers", self.levers


def _object(value, path: str, keys: str, *, optional: str = "") -> dict:
    if not isinstance(value, dict):
        raise LevelError(f"{path}: expected an object")
    required = set(keys.split())
    missing = required - value.keys()
    unknown = value.keys() - required - set(optional.split())
    if missing:
        raise LevelError(f"{path}: missing fields {', '.join(sorted(missing))}")
    if unknown:
        raise LevelError(f"{path}: unknown fields {', '.join(sorted(unknown))}")
    return value


def _array(value, path: str) -> list:
    if not isinstance(value, list):
        raise LevelError(f"{path}: expected an array")
    return value


def _text(value, path: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise LevelError(f"{path}: expected a non-empty string")
    return value


def _color(value, path: str) -> str:
    if not isinstance(value, str) or not HEX_COLOR.fullmatch(value):
        raise LevelError(f"{path}: expected an sRGB color in #rrggbb format")
    return value.lower()


def _number(value, path: str, *, minimum=None, maximum=None, positive=False) -> float:
    # A source coordinate or distance must also be representable in world pixels.
    if type(value) not in (int, float) or not -1e300 <= value <= 1e300:
        raise LevelError(f"{path}: expected a finite number")
    if positive and value <= 0:
        raise LevelError(f"{path}: expected a positive number")
    if minimum is not None and value < minimum:
        raise LevelError(f"{path}: expected a number >= {minimum}")
    if maximum is not None and value > maximum:
        raise LevelError(f"{path}: expected a number <= {maximum}")
    return value


def _integer(value, path: str, *, minimum: int, maximum: int | None = None) -> int:
    if type(value) is not int or value < minimum or (maximum is not None and value > maximum):
        bounds = f"{minimum}..{maximum}" if maximum is not None else f">= {minimum}"
        raise LevelError(f"{path}: expected an integer {bounds}")
    return value


def _bool(value, path: str) -> bool:
    if not isinstance(value, bool):
        raise LevelError(f"{path}: expected a boolean")
    return value


def parse_materials(value) -> dict[int, Material]:
    materials = {}
    colors = set()
    names = set()
    for index, entry in enumerate(_array(value, "materials")):
        path = f"materials[{index}]"
        item = _object(entry, path, "id name layout_color albedo emissive occluder solid bounce edge_noise")
        material_id = _integer(item["id"], f"{path}.id", minimum=0, maximum=255)
        color = _color(item["layout_color"], f"{path}.layout_color")
        name = _text(item["name"], f"{path}.name")
        for label, field, seen in (
            ("id", material_id, materials), ("layout_color", color, colors), ("name", name, names)
        ):
            if field in seen:
                raise LevelError(f"{path}.{label}: duplicate value {field}")
        colors.add(color)
        names.add(name)
        emissive = _object(item["emissive"], f"{path}.emissive", "color strength")
        edge_noise = _object(item["edge_noise"], f"{path}.edge_noise", "strength scale")
        materials[material_id] = Material(
            material_id, name, color, _color(item["albedo"], f"{path}.albedo"),
            Emissive(
                _color(emissive["color"], f"{path}.emissive.color"),
                _number(emissive["strength"], f"{path}.emissive.strength", minimum=0),
            ),
            _bool(item["occluder"], f"{path}.occluder"),
            _bool(item["solid"], f"{path}.solid"),
            _number(item["bounce"], f"{path}.bounce", minimum=0, maximum=1),
            EdgeNoise(
                _number(edge_noise["strength"], f"{path}.edge_noise.strength", minimum=0, maximum=1),
                _number(edge_noise["scale"], f"{path}.edge_noise.scale", minimum=1),
            ),
        )
    if not materials:
        raise LevelError("materials: expected at least one material")
    return materials


def parse_player(value) -> PlayerPhysics:
    player = _object(value, "player", "run_speed jump_height jump_length hitbox")
    hitbox = _object(player["hitbox"], "player.hitbox", "width height")
    return PlayerPhysics(
        _number(player["run_speed"], "player.run_speed", positive=True),
        _number(player["jump_height"], "player.jump_height", positive=True),
        _number(player["jump_length"], "player.jump_length", positive=True),
        _number(hitbox["width"], "player.hitbox.width", positive=True),
        _number(hitbox["height"], "player.hitbox.height", positive=True),
    )


def _point(value, path: str, extra: str = "") -> Point:
    item = _object(value, path, f"x y {extra}")
    return Point(_number(item["x"], f"{path}.x"), _number(item["y"], f"{path}.y"))


def _exit(value, path: str) -> Exit:
    item = _object(value, path, "x y", optional="halfWidth")
    return Exit(
        _number(item["x"], f"{path}.x"),
        _number(item["y"], f"{path}.y"),
        _number(item["halfWidth"], f"{path}.halfWidth", positive=True) if "halfWidth" in item else None,
    )


def _rect(value, path: str, extra: str) -> Rect:
    point = _point(value, path, f"width height {extra}")
    return Rect(
        point.x, point.y,
        _number(value["width"], f"{path}.width", positive=True),
        _number(value["height"], f"{path}.height", positive=True),
    )


def _crystal(value, path: str) -> Crystal:
    point = _point(value, path, "color radius")
    return Crystal(
        point.x, point.y,
        _color(value["color"], f"{path}.color"),
        _number(value["radius"], f"{path}.radius", positive=True, maximum=4096 / BLOCK_SIZE),
    )


def _pendulum(value, path: str) -> Pendulum:
    point = _point(value, path, "length amplitude period")
    return Pendulum(
        point.x, point.y,
        _number(value["length"], f"{path}.length", minimum=4, maximum=24),
        _number(value["amplitude"], f"{path}.amplitude", positive=True, maximum=60),
        _number(value["period"], f"{path}.period", minimum=1, maximum=30),
    )


def _light(value, path: str) -> Light:
    point = _point(value, path, "color radius power flicker")
    flicker = _object(value["flicker"], f"{path}.flicker", "amount hz")
    return Light(
        point.x, point.y,
        _color(value["color"], f"{path}.color"),
        _number(value["radius"], f"{path}.radius", positive=True),
        _number(value["power"], f"{path}.power", minimum=0),
        Flicker(
            _number(flicker["amount"], f"{path}.flicker.amount", minimum=0, maximum=1),
            _number(flicker["hz"], f"{path}.flicker.hz", minimum=0),
        ),
    )


def _pool(value, path: str) -> Pool:
    rect = _rect(value, path, "material")
    return Pool(
        rect.x, rect.y, rect.width, rect.height,
        _integer(value["material"], f"{path}.material", minimum=0, maximum=255),
    )


def _fireflies(value, path: str) -> Fireflies:
    point = _point(value, path, "count radius towards_exit")
    return Fireflies(
        point.x, point.y,
        _integer(value["count"], f"{path}.count", minimum=1),
        _number(value["radius"], f"{path}.radius", positive=True),
        _bool(value["towards_exit"], f"{path}.towards_exit"),
    )


def _hint(value, path: str) -> Hint:
    rect = _rect(value, path, "kind")
    kind = _text(value["kind"], f"{path}.kind")
    if kind not in HINT_KINDS:
        raise LevelError(f"{path}.kind: expected one of {', '.join(sorted(HINT_KINDS))}")
    return Hint(rect.x, rect.y, rect.width, rect.height, kind)


def parse_entities(value) -> Entities:
    item = _object(value, "entities", "title spawn exit checkpoints lights pools fireflies hints",
                   optional="crystals pendulums levers")

    def group(key, parse):
        return tuple(
            parse(entry, f"{key}[{index}]")
            for index, entry in enumerate(_array(item[key], key))
        )

    def optional_group(key, parse, limit):
        if key not in item:
            return None
        if len(_array(item[key], key)) > limit:
            raise LevelError(f"{key}: expected up to {limit} entries")
        return group(key, parse)

    return Entities(
        _text(item["title"], "title"),
        _point(item["spawn"], "spawn"),
        _exit(item["exit"], "exit"),
        group("checkpoints", _point),
        group("lights", _light),
        group("pools", _pool),
        group("fireflies", _fireflies),
        group("hints", _hint),
        optional_group("crystals", _crystal, MAX_CRYSTALS),
        optional_group("pendulums", _pendulum, MAX_FORGE_ENTITIES),
        optional_group("levers", _point, MAX_FORGE_ENTITIES),
    )


def zone_json(zone_id: str, raster: Raster, entities: Entities, materials_path: str) -> bytes:
    data = {
        "version": FORMAT_VERSION,
        "id": zone_id,
        "title": entities.title,
        "width": raster.width,
        "height": raster.height,
        "materials": materials_path,
        "spawn": entities.spawn.in_world_pixels(),
        "exit": entities.exit.in_world_pixels(),
    }
    for name, group in entities.groups():
        data[name] = [entity.in_world_pixels() for entity in group]
    return (json.dumps(data, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False) + "\n").encode("utf-8")
