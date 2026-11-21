import { expect, test } from "vitest";
import { runPyLite } from "@infra/pyodide/py-lite";

test("interprets positional and named arguments, colors, comments and multiline calls", () => {
  const cell = runPyLite(`# a cell
world.clear(); help()
world.flare(color=kelvin(k=4700))
world.light(
  2.5, -.5, hsv(1.2e2, s=.75, v=1), 1,
  power=2,
)
world.light(y=None, color='\\x72ed')`, 501);
  expect(cell.commands).toEqual([
    { type: "clear" },
    { type: "flare", color: ["kelvin", 4700] },
    { type: "light", x: 2.5, y: -0.5, color: ["hsv", 120, 0.75, 1], radius: 1, power: 2 },
    { type: "light", x: null, y: null, color: "red", radius: 1.25, power: 1 },
  ]);
  expect(cell.result).toBe("502");
  expect(cell.output.join("")).toContain("1 блок = 8 пикселей");
});

test.each([
  ["a = 2", "после загрузки Python"],
  ["while True: pass", "после загрузки Python"],
  ["world.ligth()", "после загрузки Python"],
  ["world.light(radius=1e999)", "конечное число"],
  ["world.light(1, x=2)", "дважды"],
  ["world.light(yy=2)", "неизвестный аргумент"],
  ["world.light(y=2, 1)", "позиционный"],
  ["world.light(color=hsv(2, 1))", "нужен аргумент"],
  ["world.flare('red', 'blue')", "слишком много"],
  ["world.light(color='red", "незакрытая строка"],
  ["world.light(color='red'", "ожидается"],
  ["world.clear()\n".repeat(501), "500"],
])("reports errors for %s", (source, message) => {
  expect(() => runPyLite(source, 1)).toThrow(message);
});

test("supports literal world and control commands with scoped help", () => {
  const cell = runPyLite(`help(world)
world.spawn("spark", 2)
world.dig(3, 4, 1)
world.fill(2, 3, 4, 5)
world.material("stone", glow="red")
world.sky("blue")
player.teleport(2, 3)
game.speed = 1.5
gi.bounce = False
gi.preset = "low"
gi.view = "normals"
clear()`, 1);
  expect(cell.commands).toEqual([
    { type: "spawn", kind: "spark", count: 2, x: null, y: null },
    { type: "dig", x: 3, y: 4, radius: 1 },
    { type: "fill", x: 2, y: 3, width: 4, height: 5, material: "stone" },
    { type: "material", name: "stone", color: null, glow: "red" },
    { type: "sky", color: "blue" },
    { type: "teleport", x: 2, y: 3 },
    { type: "speed", value: 1.5 },
    { type: "bounce", value: false },
    { type: "preset", value: "low" },
    { type: "view", value: "normals" },
    { type: "clear" },
  ]);
  expect(cell.output[0]).toContain("world.material");
  expect(cell.output[0]).not.toContain("gi.stats");
});
