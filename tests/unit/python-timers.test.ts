import { expect, test, vi } from "vitest";
import { loadPyodide } from "pyodide";
import { EMPTY_SCRIPT_SNAPSHOT } from "@app/dto/script-snapshot";
import { MAX_SCRIPT_COMMANDS, MAX_SCRIPT_TIMERS, MIN_SCRIPT_TIMER_SECONDS } from "@domain/engine/scripting/script-limits";
import { validateTimers, WorkerTimers } from "@infra/pyodide/worker-timers";
import svetoch from "../../src/infrastructure/pyodide/svetoch.py?raw";

test("CPython stages timers and clears them only when their command batch is accepted", async () => {
  const python = await loadPyodide();
  python.FS.writeFile("svetoch.py", svetoch);
  const run = python.runPython(`from svetoch import create_console
create_console("all", "world", ${MAX_SCRIPT_COMMANDS}, ${MAX_SCRIPT_TIMERS}, ${MIN_SCRIPT_TIMER_SECONDS})`);
  const state = JSON.stringify({ ...EMPTY_SCRIPT_SNAPSHOT, version: "0.6.0" });
  const exec = (source: string) => JSON.parse(run("cell", source, 1, state));
  const commit = (accepted: boolean) => validateTimers(JSON.parse(run("commit", accepted, 0, "")));
  try {
    expect(exec("world.version").result).toBe("'0.6.0'");
    expect(exec('world.version = "0.7.0"').error).toContain("AttributeError");
    expect(exec("every(0.099, lambda: None)").error).toContain("от 0.1");
    expect(commit(false)).toEqual([]);
    expect(exec("after(0.1, 5)").error).toContain("функцией");
    expect(commit(false)).toEqual([]);
    expect(exec("for _ in range(9): every(0.1, lambda: None)").error).toContain("до 8");
    expect(commit(false)).toEqual([]);
    expect(exec("for _ in range(8): every(0.1, lambda: None)").commands).toEqual([]);
    expect(commit(true)).toHaveLength(MAX_SCRIPT_TIMERS);

    expect(exec("clear()").commands).toEqual([{ type: "clear" }]);
    expect(commit(false)).toHaveLength(MAX_SCRIPT_TIMERS);
    expect(exec("world.clear()").commands).toEqual([{ type: "clear" }]);
    expect(commit(true)).toEqual([]);

    expect(exec("after(0.2, lambda: world.dig(player.x, cam.y, 1))").commands).toEqual([]);
    const [[timer]] = commit(true);
    const next = JSON.stringify({ ...EMPTY_SCRIPT_SNAPSHOT, player: { x: 21, y: 1 }, cam: { x: 0, y: 6 } });
    expect(JSON.parse(run("timer", timer, 501, next)).commands)
      .toEqual([{ type: "dig", x: 21, y: 6, radius: 1 }]);
    expect(commit(true)).toEqual([]);
  } finally {
    run.destroy();
  }
});

test("worker timer clock waits, correlates ticks and cancels pending and repeating callbacks", () => {
  vi.useFakeTimers();
  try {
    const due: number[][] = [];
    const clock = new WorkerTimers((runId, id) => due.push([runId, id]));
    expect(() => validateTimers([[1, 0.099, true]])).toThrow();
    expect(() => validateTimers(Array.from({ length: 9 }, (_, i) => [i + 1, 0.1, true]))).toThrow();
    const specs = validateTimers([[1, 0.1, true], [2, 0.2, false]]);
    clock.reconcile(specs);
    vi.advanceTimersByTime(99);
    expect(due).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(due).toEqual([[1, 1]]);
    expect(clock.take(2, 1)).toBe(false);
    expect(clock.take(1, 1)).toBe(true);
    clock.reconcile(specs);
    vi.advanceTimersByTime(100);
    expect(due).toContainEqual([2, 2]);
    expect(due).toContainEqual([3, 1]);
    expect(clock.take(2, 2)).toBe(true);
    clock.reconcile([]);
    expect(clock.activeIds()).toEqual([]);
    expect(clock.take(3, 1)).toBe(false);
    vi.advanceTimersByTime(500);
    expect(due).toHaveLength(3);
  } finally {
    vi.useRealTimers();
  }
});
