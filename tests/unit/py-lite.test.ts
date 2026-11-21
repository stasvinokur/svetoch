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
