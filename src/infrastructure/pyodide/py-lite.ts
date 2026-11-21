import { MAX_SCRIPT_COMMANDS } from "@domain/engine/scripting/script-limits";
import { SCRIPT_HELP } from "./help";

const LIGHT_ARGS = ["x", "y", "color", "radius", "power"];
const tokens = /[ \t\r]+|#[^\n]*|\n|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[(),.;=]|[a-z_][a-z_0-9]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|./giy;

interface LiteCell {
  commands: unknown[];
  output: string[];
  result?: string;
}

function unavailable(): never {
  throw new Error("Этот синтаксис доступен после загрузки Python. В py-lite вызовите help().");
}

function decodeString(token: string): string {
  return token.slice(1, -1).replace(/\\(?:x[\da-fA-F]{2}|u[\da-fA-F]{4}|[\\'"nrt])/g, (escape) => {
    switch (escape) {
      case "\\n": return "\n";
      case "\\r": return "\r";
      case "\\t": return "\t";
      case "\\\\": case "\\'": case '\\"': return escape[1];
      default: return String.fromCharCode(Number.parseInt(escape.slice(2), 16));
    }
  });
}

export function runPyLite(source: string, firstId: number): LiteCell {
  const stream = (source.match(tokens) ?? []).filter((token) => !/^[ \t\r#]/.test(token));
  const cell: LiteCell = { commands: [], output: [] };
  let index = 0;
  let nextId = firstId;

  function take(token: string): boolean {
    if (stream[index] !== token) return false;
    index++;
    return true;
  }

  function need(token: string): void {
    if (!take(token)) throw new Error(`py-lite: ожидается «${token}»`);
  }

  function newlines(): void {
    while (take("\n")) { /* continue */ }
  }

  function value(colorFunction: boolean): unknown {
    newlines();
    const token = stream[index++];
    if (token === "None") return null;
    if (token && /^[+-]?(?:\d|\.\d)/.test(token)) {
      const number = Number(token);
      if (!Number.isFinite(number)) throw new Error("Ожидается конечное число");
      return number;
    }
    if (token?.startsWith('"') || token?.startsWith("'")) {
      if (token.length < 2) throw new Error("py-lite: незакрытая строка");
      return decodeString(token);
    }
    if (colorFunction && token === "hsv") return ["hsv", ...args("hsv", ["h", "s", "v"], [], false)];
    if (colorFunction && token === "kelvin") return ["kelvin", ...args("kelvin", ["k"], [], false)];
    return unavailable();
  }

  function args(name: string, keys: readonly string[], defaults: unknown[], colorFunction = true): unknown[] {
    need("(");
    newlines();
    const assigned = new Set<number>();
    let position = 0;
    let keywords = false;
    while (!take(")")) {
      let slot = position;
      if (stream[index + 1] === "=") {
        const key = stream[index];
        index += 2;
        slot = keys.indexOf(key);
        if (slot === -1) throw new Error(`${name}(): неизвестный аргумент «${key}»`);
        keywords = true;
      } else {
        if (keywords) throw new Error(`${name}(): позиционный аргумент после именованного`);
        if (slot >= keys.length) throw new Error(`${name}(): слишком много аргументов`);
        position++;
      }
      if (assigned.has(slot)) throw new Error(`${name}(): «${keys[slot]}» задан дважды`);
      assigned.add(slot);
      defaults[slot] = value(colorFunction);
      newlines();
      if (!take(",")) {
        need(")");
        break;
      }
      newlines();
    }
    for (let slot = 0; slot < keys.length; slot++) {
      if (!Object.hasOwn(defaults, slot)) throw new Error(`${name}(): нужен аргумент «${keys[slot]}»`);
    }
    return defaults;
  }

  function push(command: unknown): void {
    if (cell.commands.length === MAX_SCRIPT_COMMANDS) {
      throw new Error(`В ячейке допустимо до ${MAX_SCRIPT_COMMANDS} команд`);
    }
    cell.commands.push(command);
  }

  newlines();
  while (index < stream.length) {
    delete cell.result;
    if (take("help")) {
      args("help", [], []);
      if (cell.output.length < 50) cell.output.push(SCRIPT_HELP);
    } else {
      if (!take("world") || !take(".")) return unavailable();
      if (take("light")) {
        const [x, y, color, radius, power] = args("world.light", LIGHT_ARGS, [null, null, "orange", 1.25, 1]);
        push({ type: "light", x, y, color, radius, power });
        cell.result = String(nextId++);
      } else if (take("flare")) {
        const [color] = args("world.flare", ["color"], ["cyan"]);
        push({ type: "flare", color });
      } else if (take("clear")) {
        args("world.clear", [], []);
        push({ type: "clear" });
      } else {
        return unavailable();
      }
    }
    if (index < stream.length && !take(";") && !take("\n")) return unavailable();
    newlines();
  }
  return cell;
}
