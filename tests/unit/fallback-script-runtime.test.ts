import { expect, test, vi } from "vitest";
import type { ScriptEvent, ScriptRuntimeState } from "@app/ports/script-runtime";
import { FallbackScriptRuntime, type PythonLoader, type PythonSession } from "@infra/pyodide/fallback-script-runtime";
import type { PythonSource } from "@infra/pyodide/worker-protocol";

class FakePython implements PythonSession {
  closed = false;
  private finish?: () => void;
  constructor(readonly hang = false) {}

  run(source: string, _firstId: number, emit: (event: ScriptEvent) => void): Promise<void> {
    if (this.hang) return new Promise((resolve) => { this.finish = resolve; });
    emit({ type: "output", text: source });
    emit({ type: "complete", commands: [], result: "2" });
    return Promise.resolve();
  }

  close(): void {
    this.closed = true;
    this.finish?.();
  }
}

function observe(loader: PythonLoader, timeout = 8000) {
  const events: ScriptEvent[] = [];
  const states: ScriptRuntimeState[] = [];
  const runtime = new FallbackScriptRuntime(loader, timeout);
  runtime.watch((state) => states.push(state));
  return {
    runtime, states, events,
    run(source: string) { runtime.run(source, (event) => events.push(event)); },
    state: () => states.at(-1),
  };
}

test("uses py-lite during own loading, then runs full Python without requesting the CDN", async () => {
  const requested: PythonSource[] = [];
  const session = new FakePython();
  const observed = observe(async (source, progress) => {
    requested.push(source);
    progress(23, 42);
    return session;
  });
  expect(requested).toEqual([]);
  observed.runtime.load();
  expect(observed.state()).toMatchObject({ status: "loading", source: "own", loaded: 23, total: 42 });
  observed.run("world.light(color='red')");
  expect(observed.events.at(-1)).toMatchObject({ type: "complete", result: "1" });

  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "ready", source: "own" }));
  observed.run("1+1");
  await vi.waitFor(() => expect(observed.state()?.status).toBe("ready"));
  expect(observed.events.slice(-2)).toEqual([
    { type: "output", text: "1+1" }, { type: "complete", result: "2", commands: [] },
  ]);
  expect(requested).toEqual(["own"]);
});

test("falls back on network error and timeout, then retries own on request", async () => {
  const requested: PythonSource[] = [];
  const delayed = new FakePython();
  let resolveDelayed!: (session: PythonSession) => void;
  const observed = observe(async (source) => {
    requested.push(source);
    if (requested.length === 1) throw new Error("HTTP 404");
    if (source === "cdn") return new Promise((resolve) => { resolveDelayed = resolve; });
    return new FakePython();
  }, 15);
  observed.runtime.load();
  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "failed", source: "py-lite" }));
  expect(observed.state()?.error).toContain("истекло время");
  expect(requested).toEqual(["own", "cdn"]);
  observed.run("world.clear()");
  expect(observed.events.at(-1)).toMatchObject({ type: "complete", commands: [{ type: "clear" }] });
  observed.runtime.load();
  resolveDelayed(delayed);
  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "ready", source: "own" }));
  expect(delayed.closed).toBe(true);
  expect(requested).toEqual(["own", "cdn", "own"]);
});

test("restarts the interrupted worker and keeps game commands available during loading", async () => {
  const busy = new FakePython(true);
  const clean = new FakePython();
  const requested: PythonSource[] = [];
  const observed = observe(async (source) => {
    requested.push(source);
    if (requested.length === 1) throw new Error("own failed");
    return requested.length === 2 ? busy : clean;
  });
  observed.runtime.load();
  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "ready", source: "cdn" }));
  observed.run("while True: pass");
  expect(observed.state()?.status).toBe("running");
  observed.runtime.interrupt();
  expect(busy.closed).toBe(true);
  expect(observed.events.at(-1)).toMatchObject({ type: "error", text: expect.stringContaining("остановлено") });
  observed.run("world.clear()");
  expect(observed.events.at(-1)?.type).toBe("complete");
  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "ready", source: "own" }));
  expect(requested).toEqual(["own", "cdn", "own"]);
});
