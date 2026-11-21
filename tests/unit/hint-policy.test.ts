import { expect, test } from "vitest";
import { HintEvent, HintPolicy, hintText } from "@app/game/hint-policy";
import type { HintKind, ZoneDefinition } from "@domain/game/zone";

test("the same hint describes the control available in each input mode", () => {
  const plain = (kind: HintKind, touch: boolean): string => hintText(kind, touch)
    .map(part => typeof part === "string" ? part : part.key).join("");
  expect(plain("throw", false)).toBe("ЛКМ или F — бросить огонь");
  expect(plain("throw", true)).toBe("Коснитесь сцены — бросить огонь");
  expect(plain("color", false)).toBe("1–4 или колесо — цвет огня");
  expect(plain("color", true)).toBe("Кнопка Цвет — сменить цвет огня");
  expect(plain("jump", false)).toContain("Пробел");
  expect(plain("jump", true)).toContain("Кнопка Прыжок");
  for (const kind of ["action", "crystal", "lever"] as const) {
    expect(hintText(kind, false)[0]).toEqual({ key: "E" });
    expect(hintText(kind, true)).toEqual(hintText(kind, false));
  }
});

const hints: ZoneDefinition["hints"] = [
  { kind: "throw", x: 0, y: 0, width: 16, height: 12 },
  { kind: "color", x: 100, y: 0, width: 16, height: 12 },
  { kind: "jump", x: 200, y: 0, width: 16, height: 12 },
  { kind: "action", x: 300, y: 0, width: 16, height: 12 },
];

type RecordedStep = readonly [time: number, x: number, events: number, active: HintKind | null, atExit?: boolean];

function replay(policy: HintPolicy, sequence: readonly RecordedStep[]): void {
  for (const [time, x, events, active, atExit = false] of sequence) {
    policy.update(time, x, 4, events, atExit);
    expect(policy.active, `at ${time}s, x = ${x}`).toBe(active);
  }
}

test("starts with a one-second pause, then replaces the throw hint after the first flare has lit the cave", () => {
  const policy = new HintPolicy(hints);
  replay(policy, [
    [0, 8, 0, null],
    [0.99, 8, 0, null],
    [1, 8, 0, "throw"],
    [1.3, 24, HintEvent.move, "throw"],
    [1.5, 24, HintEvent.throw, null],
    [2.5, 24, HintEvent.throw, null],
    [3.49, 24, 0, null],
    [3.5, 24, 0, "color"],
    [3.8, 24, HintEvent.color, null],
    [4.2, 101, HintEvent.move, null],
  ]);
});

test("shows contextual hints inside their rectangles until the relevant action has been used", () => {
  replay(new HintPolicy(hints), [
    [0.7, 16, HintEvent.color, null],
    [0.8, 26, HintEvent.throw, null],
    [3, 199, HintEvent.move, null],
    [3.1, 200, HintEvent.move, "jump"],
    [3.2, 216, HintEvent.move, null],
    [3.3, 215, HintEvent.move, "jump"],
    [3.4, 215, HintEvent.jump, null],
    [4, 302, HintEvent.move, "action"],
    [4.1, 316, HintEvent.move, "action", true],
    [4.2, 316, HintEvent.action, null, true],
    [4.3, 302, 0, null],
  ]);
});

test("shows direction after 20 idle seconds, clears it on input and resets the tutorial for a new run", () => {
  const policy = new HintPolicy(hints);
  const sequence = [
    [19.99, 0, false],
    [20, 0, true],
    [20.1, HintEvent.move, false],
    [20.2, HintEvent.move, false],
    [40.19, 0, false],
    [40.2, 0, true],
    [40.3, HintEvent.throw, false],
    [60.3, 0, true],
  ] as const;
  for (const [time, events, direction] of sequence) {
    policy.update(time, 8, 4, events, false);
    expect(policy.showDirection, `at ${time}s`).toBe(direction);
  }
  expect(policy.active).toBe("color");
  policy.reset();
  expect(policy.showDirection).toBe(false);
  replay(policy, [[0, 8, 0, null], [1, 8, 0, "throw"]]);
});
