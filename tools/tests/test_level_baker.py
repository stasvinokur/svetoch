from dataclasses import replace
import json
from pathlib import Path

from PIL import Image
import pytest

from tools.level.format import PACK_LIMIT, LevelError, Point, Raster, parse_entities, parse_player, zone_json
from tools.level.io import bake_directory, load_materials
from tools.level.raster import upscale, validate_thickness
from tools.level.validate import validate_entities


ROOT = Path(__file__).resolve().parents[2]
CONTENT = ROOT / "content"
ZONE1 = CONTENT / "zones" / "zone1"


@pytest.fixture
def materials():
    return load_materials(CONTENT / "materials.json")


@pytest.fixture
def player():
    return parse_player(json.loads((CONTENT / "player.json").read_text(encoding="utf-8")))


def entities(spawn, exit, **overrides):
    return {
        "title": "Fixture",
        "spawn": {"x": spawn[0], "y": spawn[1]},
        "exit": {"x": exit[0], "y": exit[1]},
        "checkpoints": [],
        "lights": [],
        "pools": [],
        "fireflies": [],
        "hints": [],
        **overrides,
    }


def terrain(width, height, solid):
    return Raster(width, height, bytes(solid(x, y) for y in range(height) for x in range(width)))


def test_jumps_across_a_gap_then_onto_an_acceptable_ledge(materials, player):
    layout = terrain(17, 14, lambda x, y: y >= (9 if x < 4 else 14 if x < 8 else 9 if x < 12 else 7))
    markers = entities((2.5, 9), (15.5, 7), checkpoints=[{"x": 9.5, "y": 9}])
    validate_entities(layout, materials, parse_entities(markers), player)


def test_rejects_unreachable_exit_and_checkpoints_with_coordinates(materials, player):
    layout = terrain(15, 11, lambda x, y: y >= 8 or x == 7)
    markers = entities((2.5, 8), (13.5, 8), checkpoints=[{"x": 11.5, "y": 8}])
    with pytest.raises(LevelError) as error:
        validate_entities(layout, materials, parse_entities(markers), player)
    assert "exit unreachable from spawn at block (13.5, 8)" in str(error.value)
    assert "checkpoints[0] unreachable from spawn at block (11.5, 8)" in str(error.value)


def test_rejects_a_ledge_above_maximum_jump_height(materials, player):
    layout = terrain(15, 13, lambda x, y: y >= (10 if x < 7 else 6))
    markers = parse_entities(entities((3.5, 10), (12.5, 6)))
    with pytest.raises(LevelError, match="exit unreachable"):
        validate_entities(layout, materials, markers, player)
    validate_entities(layout, materials, markers, replace(player, jump_height=4.5))


def test_caps_horizontal_jump_distance_and_checks_ceiling_clearance(materials, player):
    layout = terrain(15, 14, lambda x, y: y >= (8 if x < 4 or x >= 9 else 13))
    markers = parse_entities(entities((2.5, 8), (12.5, 8)))
    validate_entities(layout, materials, markers, player)
    with pytest.raises(LevelError, match="exit unreachable"):
        validate_entities(layout, materials, markers, replace(player, jump_length=5))
    roof = terrain(15, 14, lambda x, y: y < 6 or layout.at(x, y))
    with pytest.raises(LevelError, match="exit unreachable"):
        validate_entities(roof, materials, markers, player)


def test_falls_from_a_height_greater_than_jump_height(materials, player):
    layout = terrain(12, 35, lambda x, y: y >= 31)
    markers = parse_entities(entities((3.5, 5), (10.5, 31), checkpoints=[{"x": 3.5, "y": 18}]))
    validate_entities(layout, materials, markers, player)
    with pytest.raises(LevelError, match="checkpoints\\[0\\] unreachable"):
        validate_entities(layout, materials, replace(markers, spawn=Point(3.5, 31)), player)


def test_walks_off_a_ledge_and_falls_even_without_headroom_to_jump(materials, player):
    layout = terrain(12, 21, lambda x, y: y < 4 or y >= (6 if x < 4 else 18))
    markers = parse_entities(entities((2.5, 6), (10.5, 18)))
    validate_entities(layout, materials, markers, player)
    with pytest.raises(LevelError, match="checkpoints\\[0\\] unreachable"):
        validate_entities(layout, materials, replace(markers, checkpoints=(Point(4.5, 6),)), player)


@pytest.mark.parametrize(("fields", "message"), [
    ({"exit": {"x": 3.5, "y": 7}}, "exit player hitbox outside the zone or in solid material"),
    ({"spawn": {"x": 3.5, "y": 0.5}}, "spawn player hitbox outside the zone"),
    ({"lights": [{"x": 2.5, "y": 7, "color": "#ffffff", "radius": 1, "power": 1,
                  "flicker": {"amount": 0, "hz": 0}}]}, "lights\\[0\\] inside solid material"),
    ({"hints": [{"x": 3, "y": 4, "width": 2, "height": 3, "kind": "jump"}]},
     "hints\\[0\\] rectangle overlaps solid material"),
    ({"hints": [{"x": 9, "y": 4, "width": 2, "height": 1, "kind": "jump"}]},
     "hints\\[0\\] rectangle outside the zone"),
    ({"exit": {"x": 8.5, "y": 6, "halfWidth": 11}}, "exit.halfWidth exceeds zone width"),
])
def test_rejects_entities_outside_or_in_solid_material(materials, player, fields, message):
    layout = terrain(10, 9, lambda x, y: y >= 6)
    source = entities((1.5, 6), (8.5, 6))
    source.update(fields)
    with pytest.raises(LevelError, match=message):
        validate_entities(layout, materials, parse_entities(source), player)


@pytest.mark.parametrize(("material", "vertical", "label"), [(1, False, "solid wall"), (4, True, "light occluder")])
def test_detects_a_seven_pixel_wall_or_occluder(materials, material, vertical, label):
    def index(x, y):
        u, v = (y, x) if vertical else (x, y)
        return material if 3 <= u < 10 and 8 <= v < 16 else 0

    raster = terrain(16, 16, index)
    location = "(8, 3)" if vertical else "(3, 8)"
    with pytest.raises(LevelError, match=f"{label} too thin") as error:
        validate_thickness(raster, materials)
    assert f"world pixel {location}" in str(error.value)
    assert "7 px" in str(error.value)


def test_seeded_seam_noise_preserves_a_thin_wall_and_deliberate_crack(materials):
    layout = Raster(5, 5, bytes([
        0, 1, 2, 1, 0,
        0, 1, 1, 2, 0,
        0, 0, 0, 0, 0,
        0, 2, 1, 2, 0,
        0, 4, 5, 4, 0,
    ]))
    raster = upscale(layout, materials, "seams")
    assert raster == upscale(layout, materials, "seams")
    assert raster != upscale(layout, materials, "another-zone")
    assert (raster.width, raster.height) == (40, 40)
    changes = 0
    for y in range(raster.height):
        for x in range(raster.width):
            original = materials[layout.at(x // 8, y // 8)]
            baked = materials[raster.at(x, y)]
            assert baked.solid == original.solid
            assert baked.occluder == original.occluder
            changes += original.id != baked.id
    assert changes > 0
    validate_thickness(raster, materials)


def test_zone1_bakes_twice_identically_and_matches_the_checked_in_pack(tmp_path):
    left, right = tmp_path / "left", tmp_path / "right"
    # Give each pack the same relative path to its shared materials table.
    source = tmp_path / "content" / "zones" / "zone1"
    source.mkdir(parents=True)
    for name in ("materials.json", "player.json"):
        (source.parent.parent / name).write_bytes((CONTENT / name).read_bytes())
    for name in ("layout.png", "entities.json"):
        (source / name).write_bytes((ZONE1 / name).read_bytes())

    first = left / "zones" / "zone1"
    second = right / "zones" / "zone1"
    assert bake_directory(source, first) == bake_directory(source, second)
    files = {path.name: path.read_bytes() for path in first.iterdir()}
    assert set(files) == {"material.png", "zone.json"}
    assert sum(map(len, files.values())) <= PACK_LIMIT
    for name, data in files.items():
        assert data == (second / name).read_bytes()
        assert data == (ROOT / "assets" / "zones" / "zone1" / name).read_bytes()

    with Image.open(first / "material.png") as image:
        assert image.mode == "L"
        assert image.size == (3200, 416)
        assert not image.info
        assert image.getpixel((128 * 8, 31 * 8)) == 0
        assert image.getpixel((128 * 8, 30 * 8)) == 1
    meta = json.loads(files["zone.json"])
    assert meta["version"] == 1
    assert meta["spawn"] == {"x": 60, "y": 352}
    assert meta["lights"][0]["radius"] == 4
    assert meta["pools"][0]["width"] == 416
    assert (first / meta["materials"]).resolve() == source.parent.parent / "materials.json"


@pytest.fixture
def zone_files(tmp_path, materials):
    content = tmp_path / "content"
    source = content / "zones" / "sample"
    source.mkdir(parents=True)
    for name in ("materials.json", "player.json"):
        (content / name).write_bytes((CONTENT / name).read_bytes())
    layout = Image.new("RGB", (10, 9), materials[0].layout_color)
    layout.paste(materials[1].layout_color, (0, 6, 10, 9))
    data = entities((1.5, 6), (8.5, 6))
    (source / "entities.json").write_text(json.dumps(data), encoding="utf-8")
    layout.save(source / "layout.png")
    return source, tmp_path / "assets" / "zones" / source.name


def test_reports_unknown_layout_color_with_block_coordinates(zone_files):
    source, output = zone_files
    with Image.open(source / "layout.png") as image:
        edited = image.copy()
    edited.putpixel((3, 4), (0xFE, 0x12, 0x34))
    edited.save(source / "layout.png")
    with pytest.raises(LevelError, match=r"unknown layout color #fe1234 at block \(3, 4\)"):
        bake_directory(source, output)
    assert not output.exists()


def test_refuses_oversize_pack_without_replacing_existing_output(zone_files):
    source, output = zone_files
    bake_directory(source, output)
    old_files = {path.name: path.read_bytes() for path in output.iterdir()}
    path = source / "entities.json"
    data = json.loads(path.read_bytes())
    data["title"] = "x" * PACK_LIMIT
    path.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(LevelError, match="zone pack is .* limit is 500,000 bytes"):
        bake_directory(source, output)
    assert {path.name: path.read_bytes() for path in output.iterdir()} == old_files


@pytest.mark.parametrize(("value", "message"), [
    ({"x": True, "y": 4}, r"spawn.x: expected a finite number"),
    ({"x": float("nan"), "y": 4}, r"spawn.x: expected a finite number"),
    ({"x": 1, "y": 4, "z": 2}, r"spawn: unknown fields z"),
])
def test_rejects_invalid_entity_fields(value, message):
    data = entities((1.5, 6), (8.5, 6))
    data["spawn"] = value
    with pytest.raises(LevelError, match=message):
        parse_entities(data)


@pytest.mark.parametrize("half_width", [0, -1, True, "4.5", None, float("inf"), float("nan")])
def test_rejects_invalid_exit_half_width(half_width):
    source = entities((1.5, 6), (8.5, 6))
    source["exit"]["halfWidth"] = half_width
    with pytest.raises(LevelError, match=r"exit\.halfWidth"):
        parse_entities(source)


@pytest.mark.parametrize("half_width", [None, 4.5])
def test_serializes_optional_exit_width_and_approach_hint(half_width):
    source = entities((1.5, 6), (8.5, 6),
                      hints=[{"x": 6, "y": 4, "width": 2, "height": 2, "kind": "exitApproach"}])
    if half_width is not None:
        source["exit"]["halfWidth"] = half_width
    parsed = parse_entities(source)
    assert parsed.exit.half_width == half_width
    raster = Raster(80, 72, bytes(80 * 72))
    manifest = json.loads(zone_json("sample", raster, parsed, "materials.json"))
    expected = {"x": 68, "y": 48}
    if half_width is not None:
        expected["halfWidth"] = 36
    assert manifest["exit"] == expected
    assert manifest["hints"] == [{"x": 48, "y": 32, "width": 16, "height": 16, "kind": "exitApproach"}]


def test_validates_approach_hints_on_the_authored_grid(materials, player):
    layout = terrain(10, 9, lambda x, y: y >= 6)
    hint = {"x": 6, "y": 4, "width": 2, "height": 2, "kind": "exitApproach"}
    source = entities((1.5, 6), (8.5, 6), hints=[hint])
    source["exit"]["halfWidth"] = 4.5
    validate_entities(layout, materials, parse_entities(source), player)
    hint["height"] = 3
    with pytest.raises(LevelError, match=r"hints\[0\] rectangle overlaps solid material"):
        validate_entities(layout, materials, parse_entities(source), player)


@pytest.mark.parametrize(("crystal", "message"), [
    ({"x": 4.5, "y": 10, "color": "#a04dff", "radius": 0.5}, r"crystals\[0\] outside the zone"),
    ({"x": 4.5, "y": 7, "color": "#a04dff", "radius": 0.5}, r"crystals\[0\] inside occluding material"),
    ({"x": 6.5, "y": 4.5, "color": "#a04dff", "radius": 0.5}, r"crystals\[0\] inside occluding material"),
    ({"x": 4.5, "y": 5, "color": "#a04dff", "radius": 0}, r"crystals\[0\].radius"),
    ({"x": 4.5, "y": 5, "color": "purple", "radius": 0.5}, r"crystals\[0\].color"),
])
def test_rejects_invalid_crystal_centers_colors_and_radii(materials, player, crystal, message):
    layout = terrain(10, 10, lambda x, y: 1 if y >= 7 else 4 if (x, y) == (6, 4) else 0)
    with pytest.raises(LevelError, match=message):
        source = parse_entities(entities((1.5, 7), (8.5, 7), crystals=[crystal]))
        validate_entities(layout, materials, source, player)


def test_bakes_grotto_crystals_to_world_pixels(tmp_path):
    source = tmp_path / "content" / "zones" / "zone2"
    source.mkdir(parents=True)
    for name in ("materials.json", "player.json"):
        (source.parent.parent / name).write_bytes((CONTENT / name).read_bytes())
    for name in ("layout.png", "entities.json"):
        (source / name).write_bytes((CONTENT / "zones" / "zone2" / name).read_bytes())
    out = tmp_path / "assets" / "zones" / "zone2"
    bake_directory(source, out)
    for path in out.iterdir():
        assert path.read_bytes() == (ROOT / "assets" / "zones" / "zone2" / path.name).read_bytes()
    manifest = json.loads((out / "zone.json").read_text(encoding="utf-8"))
    expected = json.loads((source / "entities.json").read_text(encoding="utf-8"))
    assert (manifest["width"], manifest["height"]) == (2400, 416)
    assert manifest["crystals"] == [
        {**crystal, **{key: crystal[key] * 8 for key in ("x", "y", "radius")}}
        for crystal in expected["crystals"]
    ]
    assert any(hint["kind"] == "crystal" for hint in manifest["hints"])
    assert manifest["exit"] == {"x": 2348, "y": 288, "halfWidth": 36}
    assert any(hint["kind"] == "exitApproach" for hint in manifest["hints"])
    assert sum(path.stat().st_size for path in out.iterdir()) <= PACK_LIMIT


@pytest.mark.parametrize(("fields", "message"), [
    ({"pendulums": [{"x": 8, "y": 3, "length": 4, "amplitude": 65, "period": 4}]}, r"pendulums\[0\].amplitude"),
    ({"pendulums": [{"x": 8, "y": 3, "length": 4, "amplitude": 35, "period": 0}]}, r"pendulums\[0\].period"),
    ({"pendulums": [{"x": 1, "y": 3, "length": 4, "amplitude": 35, "period": 4}]},
     r"pendulums\[0\] sweep outside"),
    ({"pendulums": [{"x": 8, "y": 12, "length": 4, "amplitude": 35, "period": 4}]},
     r"pendulums\[0\] inside solid"),
    ({"levers": [{"x": 8, "y": 12}]}, r"levers\[0\] inside solid"),
    ({"levers": [{"x": 10, "y": 10}]}, r"levers\[0\] inside lava"),
    ({"levers": [{"x": 18, "y": 10}]}, r"levers\[0\] outside"),
])
def test_rejects_invalid_forge_entities(materials, player, fields, message):
    layout = terrain(18, 16, lambda x, y: 1 if y >= 12 else 5 if (x, y) == (10, 10) else 0)
    with pytest.raises(LevelError, match=message):
        source = parse_entities(entities((2.5, 12), (16.5, 12), **fields))
        validate_entities(layout, materials, source, player)


def test_lava_is_not_a_walkable_shortcut_in_the_reachability_graph(materials, player):
    layout = terrain(18, 14, lambda x, y: 1 if y >= 12 else 5 if 4 <= x < 14 and y >= 11 else 0)
    source = parse_entities(entities((2.5, 12), (16.5, 12)))
    with pytest.raises(LevelError, match="exit unreachable"):
        validate_entities(layout, materials, source, player)


def test_bakes_forge_entities_and_matches_the_playable_pack(tmp_path):
    source = tmp_path / "content" / "zones" / "zone3"
    source.mkdir(parents=True)
    for name in ("materials.json", "player.json"):
        (source.parent.parent / name).write_bytes((CONTENT / name).read_bytes())
    for name in ("layout.png", "entities.json"):
        (source / name).write_bytes((CONTENT / "zones" / "zone3" / name).read_bytes())
    out = tmp_path / "assets" / "zones" / "zone3"
    bake_directory(source, out)
    for path in out.iterdir():
        assert path.read_bytes() == (ROOT / "assets" / "zones" / "zone3" / path.name).read_bytes()
    manifest = json.loads((out / "zone.json").read_text(encoding="utf-8"))
    expected = json.loads((source / "entities.json").read_text(encoding="utf-8"))
    assert (manifest["width"], manifest["height"]) == (2400, 416)
    for group, pixels in (("pendulums", {"x", "y", "length"}), ("levers", {"x", "y"})):
        assert manifest[group] == [
            {key: value * 8 if key in pixels else value for key, value in entry.items()}
            for entry in expected[group]
        ]
    assert any(hint["kind"] == "lever" for hint in manifest["hints"])
    assert sum(path.stat().st_size for path in out.iterdir()) <= PACK_LIMIT
