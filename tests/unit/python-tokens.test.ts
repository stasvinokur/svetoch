import { expect, test } from "vitest";
import { tokenizePython } from "@ui/console/python-tokens";

test("highlights a Python cell and prefixes each line without altering its indentation", () => {
  const source = 'for i in range(2):\n    world.light(color="red")';
  const tokens = tokenizePython(source);
  expect(tokens.filter(({ kind }) => kind !== "text")).toEqual([
    { kind: "prompt", text: ">>> " },
    { kind: "keyword", text: "for" },
    { kind: "keyword", text: "in" },
    { kind: "call", text: "range" },
    { kind: "number", text: "2" },
    { kind: "continuation", text: "... " },
    { kind: "call", text: "light" },
    { kind: "string", text: '"red"' },
  ]);
  expect(tokens.map(({ text }) => text).join("")).toBe('>>> for i in range(2):\n...     world.light(color="red")');
});

test("keeps multiline strings, escapes and comments as literal text", () => {
  const source = 'value = r"""<b>\nfor 12 # text</b>"""\nprint("a\\\"b")  # if 42';
  const tokens = tokenizePython(source);
  expect(tokens.filter(({ kind }) => ["string", "call", "comment", "keyword", "number"].includes(kind))).toEqual([
    { kind: "string", text: 'r"""<b>\n' },
    { kind: "string", text: 'for 12 # text</b>"""' },
    { kind: "call", text: "print" },
    { kind: "string", text: '"a\\\"b"' },
    { kind: "comment", text: "# if 42" },
  ]);
});

test("recognizes Python numeric forms and does not split Unicode identifiers", () => {
  const tokens = tokenizePython("печать(0x_dead, 1_000.25e-2, .5j, for2, ...)");
  expect(tokens.filter(({ kind }) => kind === "number").map(({ text }) => text)).toEqual(["0x_dead", "1_000.25e-2", ".5j"]);
  expect(tokens.filter(({ kind }) => kind === "call").map(({ text }) => text)).toEqual(["печать"]);
  expect(tokens.some(({ kind }) => kind === "keyword" || kind === "continuation")).toBe(false);
});
