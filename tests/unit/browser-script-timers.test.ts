import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { EMPTY_SCRIPT_SNAPSHOT } from "@app/dto/script-snapshot";
import { ApplyScriptCommands } from "@app/engine/apply-script-commands";
import { GameSession } from "@app/engine/game-session";
import type { ScriptCommand } from "@domain/engine/scripting/script-command";
import { createScriptRuntime } from "@infra/pyodide/browser-script-runtime";
import type { WorkerReply, WorkerRequest } from "@infra/pyodide/worker-protocol";
import { WorkerTimers } from "@infra/pyodide/worker-timers";

class MemoryWorker {
  static current: MemoryWorker;
  onmessage?: (event: { data: WorkerReply }) => void;
  readonly requests: WorkerRequest[] = [];
  readonly timers = new WorkerTimers((runId, timerId) => this.reply({ type: "timer-due", runId, timerId }));
  terminated = false;

  constructor() { MemoryWorker.current = this; }

  postMessage(request: WorkerRequest): void { this.requests.push(request); }

  terminate(): void {
    this.terminated = true;
    this.timers.reconcile([]);
  }

  reply(data: WorkerReply): void { this.onmessage?.({ data }); }

  get ticks() { return this.requests.filter((message) => message.type === "timer-run"); }

  finishTick(): void {
    const { runId, timerId } = this.ticks.at(-1)!;
    expect(this.timers.take(runId, timerId)).toBe(true);
    this.reply({ type: "done", runId, timerId, outcome: { type: "complete", commands: [{ type: "speed", value: 0.5 }] } });
    expect(this.requests.at(-1)).toEqual({ type: "commit", runId, timerId, accepted: true });
    this.timers.reconcile([[timerId, 0.1, true]]);
    this.reply({ type: "settled", runId, timerId, timers: [timerId] });
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", MemoryWorker);
  vi.stubGlobal("location", new URL("https://example.org/game/"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function setup() {
  const session = new GameSession();
  const applied: ScriptCommand[] = [];
  const runtime = createScriptRuntime(() => EMPTY_SCRIPT_SNAPSHOT);
  const commands = new ApplyScriptCommands(runtime, 80, 80, 8, (command) => applied.push(command));
  runtime.load();
  const worker = MemoryWorker.current;
  worker.reply({ type: "ready" });
  await vi.advanceTimersByTimeAsync(0);
  commands.run("every(0.1, callback)", () => {});
  const cell = worker.requests.at(-1);
  if (cell?.type !== "run") throw new Error("Expected a cell request");
  worker.reply({ type: "done", runId: cell.runId, outcome: { type: "complete", commands: [] } });
  worker.timers.reconcile([[1, 0.1, true]]);
  worker.reply({ type: "settled", runId: cell.runId, timers: [1] });
  const step = async () => {
    if (session.simulation) commands.beginStep();
    await Promise.resolve();
  };
  return { session, commands, worker, applied, step };
}

test("a repeating timer waits through a long menu and tab pause and resumes without catch-up", async () => {
  const { session, worker, applied, step } = await setup();
  session.handle("menu-opened");
  session.handle("tab-hidden");
  await vi.advanceTimersByTimeAsync(60_000);
  session.handle("menu-closed");
  await step();
  expect(worker.ticks).toHaveLength(0);

  session.handle("tab-visible");
  await step();
  expect(worker.ticks).toHaveLength(1);
  worker.finishTick();
  await step();
  expect(applied).toEqual([{ type: "speed", value: 0.5 }]);
  expect(worker.ticks).toHaveLength(1);
});

test("context loss holds a batch already in flight and leaves only one callback due", async () => {
  const { session, commands, worker, applied, step } = await setup();
  await vi.advanceTimersByTimeAsync(100);
  await step();
  session.handle("context-lost");
  worker.finishTick();

  await vi.advanceTimersByTimeAsync(60_000);
  await step();
  expect(commands.hasPending).toBe(true);
  expect(applied).toEqual([]);
  expect(worker.ticks).toHaveLength(1);

  session.handle("context-restored");
  await step();
  expect(applied).toEqual([{ type: "speed", value: 0.5 }]);
  expect(worker.ticks).toHaveLength(2);
  expect(commands.hasPending).toBe(false);
});

test("Stop cancels the worker and discards a timer batch before the next step", async () => {
  const { session, commands, worker, applied, step } = await setup();
  await vi.advanceTimersByTimeAsync(100);
  await step();
  session.handle("context-lost");
  worker.finishTick();
  expect(commands.hasPending).toBe(true);
  commands.interrupt();
  expect(worker.terminated).toBe(true);
  session.handle("context-restored");
  await step();
  expect(commands.hasPending).toBe(false);
  expect(applied).toEqual([]);
});
