import { expect, test, vi } from "vitest";
import { EMPTY_SCRIPT_SNAPSHOT } from "@app/dto/script-snapshot";
import type { ScriptEvent, ScriptRuntimeState } from "@app/ports/script-runtime";
import { FallbackScriptRuntime, type PythonLoader, type PythonSession, type PythonSessionEvents } from "@infra/pyodide/fallback-script-runtime";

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

function observe(loader: PythonLoader, timeout?: number) {
  const events: ScriptEvent[] = [];
  const states: ScriptRuntimeState[] = [];
  const timeouts = timeout === undefined ? undefined : { downloadIdleMs: timeout, initializeMs: 20_000 };
  const runtime = new FallbackScriptRuntime(loader, () => ({ ...EMPTY_SCRIPT_SNAPSHOT, version: "0.6.0" }), timeouts);
  runtime.watch((state) => states.push(state));
  return {
    runtime, states, events,
    run(source: string) { runtime.run(source, (event) => events.push(event)); },
    state: () => states.at(-1),
  };
}

test("uses py-lite during own loading, then runs full Python", async () => {
  let attempts = 0;
  const session = new FakePython();
  const observed = observe(async (progress) => {
    attempts++;
    progress(23, 42);
    return session;
  });
  expect(attempts).toBe(0);
  observed.runtime.load();
  expect(observed.state()).toMatchObject({ status: "loading", source: "own", loaded: 23, total: 42 });
  observed.run("world.light(color='red')");
  expect(observed.events.at(-1)).toMatchObject({ type: "complete", result: "1" });
  observed.run("world.version");
  expect(observed.events.at(-1)).toMatchObject({ type: "complete", result: '"0.6.0"' });

  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "ready", source: "own" }));
  observed.run("1+1");
  await vi.waitFor(() => expect(observed.state()?.status).toBe("ready"));
  expect(observed.events.slice(-2)).toEqual([
    { type: "output", text: "1+1" }, { type: "complete", result: "2", commands: [] },
  ]);
  expect(attempts).toBe(1);
});

test("a slow transfer with new bytes survives beyond the idle timeout", async () => {
  vi.useFakeTimers();
  try {
    const observed = observe(async (progress, _signal, events) => {
      for (let i = 1; i <= 3; i++) {
        await new Promise((resolve) => setTimeout(resolve, 9_000));
        progress(i * 4, 12);
      }
      events.initializing();
      await new Promise((resolve) => setTimeout(resolve, 12_000));
      return new FakePython();
    });
    observed.runtime.load();
    await vi.advanceTimersByTimeAsync(27_000);
    expect(observed.state()).toMatchObject({ status: "loading", loaded: 12 });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(observed.state()?.status).toBe("ready");
  } finally {
    vi.useRealTimers();
  }
});

test("unchanged byte counts do not extend the download deadline", async () => {
  vi.useFakeTimers();
  try {
    let aborted = false;
    let report!: Parameters<PythonLoader>[0];
    const observed = observe((progress, signal) => {
      report = progress;
      signal.addEventListener("abort", () => { aborted = true; });
      return new Promise(() => {});
    });
    observed.runtime.load();
    await vi.advanceTimersByTimeAsync(8_000);
    report(1, 2);
    await vi.advanceTimersByTimeAsync(9_999);
    report(1, 3);
    expect(observed.state()?.status).toBe("loading");
    await vi.advanceTimersByTimeAsync(1);
    expect(observed.state()).toMatchObject({ status: "failed", source: "py-lite", error: expect.stringContaining("новых данных") });
    expect(aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test("initialization has its own deadline after the final byte", async () => {
  vi.useFakeTimers();
  try {
    let signal!: AbortSignal;
    let events!: PythonSessionEvents;
    const observed = observe((progress, abortSignal, channel) => {
      signal = abortSignal;
      events = channel;
      progress(42, 42);
      channel.initializing();
      return new Promise(() => {});
    });
    observed.runtime.load();
    await vi.advanceTimersByTimeAsync(19_999);
    events.initializing();
    expect(observed.state()?.status).toBe("loading");
    await vi.advanceTimersByTimeAsync(1);
    expect(observed.state()).toMatchObject({ status: "failed", source: "py-lite", error: expect.stringContaining("инициализации") });
    expect(signal.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test("falls back on network error and timeout, then retries own on request", async () => {
  let attempts = 0;
  const delayed = new FakePython();
  let resolveDelayed!: (session: PythonSession) => void;
  const observed = observe(async () => {
    attempts++;
    if (attempts === 1) throw new Error("HTTP 404");
    if (attempts === 2) return new Promise((resolve) => { resolveDelayed = resolve; });
    return new FakePython();
  }, 15);
  observed.runtime.load();
  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "failed", source: "py-lite" }));
  expect(observed.state()?.error).toContain("HTTP 404");
  expect(attempts).toBe(1);
  observed.run("world.clear()");
  expect(observed.events.at(-1)).toMatchObject({ type: "complete", commands: [{ type: "clear" }] });

  observed.runtime.load();
  await vi.waitFor(() => expect(observed.state()?.error).toContain("истекло время"));
  expect(observed.state()).toMatchObject({ status: "failed", source: "py-lite" });
  expect(attempts).toBe(2);

  observed.runtime.load();
  resolveDelayed(delayed);
  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "ready", source: "own" }));
  expect(delayed.closed).toBe(true);
  expect(attempts).toBe(3);
  expect(observed.states.map(({ source }) => source)).toEqual([
    null, "own", "py-lite", "own", "py-lite", "own", "own",
  ]);
});

test("restarts the interrupted worker and keeps game commands available during loading", async () => {
  const busy = new FakePython(true);
  const clean = new FakePython();
  const sessions = [busy, clean];
  const observed = observe(async () => sessions.shift()!);
  observed.runtime.load();
  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "ready", source: "own" }));
  observed.run("while True: pass");
  expect(observed.state()?.status).toBe("running");
  observed.runtime.interrupt();
  expect(busy.closed).toBe(true);
  expect(observed.events.at(-1)).toMatchObject({ type: "error", text: expect.stringContaining("остановлено") });
  observed.run("world.clear()");
  expect(observed.events.at(-1)?.type).toBe("complete");
  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "ready", source: "own" }));
  expect(sessions).toEqual([]);
});

test("Stop clears active timers even between callbacks and drops events from the old worker", async () => {
  const active = new FakePython();
  const replacement = new FakePython();
  const sessions = [active, replacement];
  const channels: PythonSessionEvents[] = [];
  const observed = observe(async (_progress, _signal, events) => {
    channels.push(events);
    return sessions.shift()!;
  });
  observed.runtime.load();
  await vi.waitFor(() => expect(observed.state()?.status).toBe("ready"));
  observed.run("timer setup");
  channels[0].timers(3);
  await vi.waitFor(() => expect(observed.state()).toMatchObject({ status: "ready", timers: 3 }));
  observed.runtime.interrupt();
  expect(active.closed).toBe(true);
  const length = observed.events.length;
  channels[0].emit({ type: "output", text: "late callback" });
  expect(observed.events).toHaveLength(length);
  await vi.waitFor(() => expect(observed.state()?.status).toBe("ready"));
  expect(observed.state()?.timers ?? 0).toBe(0);
  expect(replacement.closed).toBe(false);
});
