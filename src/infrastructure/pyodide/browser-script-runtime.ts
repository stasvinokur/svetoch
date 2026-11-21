import type { ScriptSnapshot } from "@app/dto/script-snapshot";
import type { ScriptEvent } from "@app/ports/script-runtime";
import { MAX_SCRIPT_TIMERS } from "@domain/engine/scripting/script-limits";
import { FallbackScriptRuntime, type PythonLoader } from "./fallback-script-runtime";
import { validateWorkerReply, type WorkerReply, type WorkerRequest } from "./worker-protocol";

const VERSION = "314.0.8";

const loadWorker: PythonLoader = (progress, signal, events) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL("./py.worker.ts", import.meta.url), { type: "module" });
  let pending: {
    runId: number;
    timerId?: number;
    settling?: boolean;
    emit: (event: ScriptEvent) => void;
    done?: () => void;
    fail?: (error: Error) => void;
  } | undefined;
  const due: Extract<WorkerReply, { type: "timer-due" }>[] = [];
  let lastDue = 0;
  let nextRunId = 1;
  let loading = true;
  let closed = false;
  let pumpQueued = false;

  function close(error = new Error("Воркер остановлен")): void {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", abort);
    worker.terminate();
    due.length = 0;
    reject(error);
    if (pending?.fail) pending.fail(error);
    else if (!loading) events.failed(error);
    pending = undefined;
  }

  function abort(): void {
    close(new Error("Загрузка прервана"));
  }

  function send(message: WorkerRequest): void {
    worker.postMessage(message);
  }

  function pump(): void {
    pumpQueued = false;
    if (pending || closed) return;
    const next = due.shift();
    if (!next) return;
    const { runId, timerId } = next;
    pending = { runId, timerId, emit: events.emit };
    send({ type: "timer-run", runId, timerId, firstId: events.allocateIds(), snapshot: events.snapshot() });
  }

  function onSimulationStep(): void {
    if (closed || pending || pumpQueued || due.length === 0) return;
    pumpQueued = true;
    // Capture and send the snapshot outside the fixed step.
    queueMicrotask(pump);
  }

  worker.onmessage = (event: MessageEvent<unknown>) => {
    if (closed) return;
    const active = pending;
    const reply = validateWorkerReply(event.data, active ? { status: "running", ...active }
      : { status: loading ? "loading" : "idle" });
    if (!reply) return;
    switch (reply.type) {
      case "progress": progress(reply.loaded, reply.total); break;
      case "initializing": events.initializing(); break;
      case "ready":
        loading = false;
        resolve({
          run(source, firstId, emit) {
            return new Promise((done, fail) => {
              if (closed) {
                fail(new Error("Воркер Python завершился"));
                return;
              }
              if (pending && pending.timerId === undefined) {
                fail(new Error("Ячейка уже выполняется"));
                return;
              }
              const runId = nextRunId++;
              const run = () => {
                pending = { runId, emit, done, fail };
                send({ type: "run", runId, source, firstId, snapshot: events.snapshot() });
              };
              if (!pending) run();
              else {
                // The timer has already started. Finish its transaction before the cell.
                pending.done = run;
                pending.fail = fail;
              }
            });
          },
          onSimulationStep,
          close,
        });
        break;
      case "failed": close(new Error(reply.text)); break;
      case "timer-due":
        if (reply.runId > lastDue && due.length < MAX_SCRIPT_TIMERS) {
          lastDue = reply.runId;
          due.push(reply);
        }
        break;
      case "done": {
        if (!active) break;
        active.settling = true;
        let accepted = false;
        try {
          active.emit(reply.outcome.type === "complete"
            ? { ...reply.outcome, accept: () => { accepted = true; } } : reply.outcome);
        } finally {
          send({ type: "commit", runId: reply.runId, timerId: reply.timerId, accepted });
        }
        break;
      }
      case "settled":
        pending = undefined;
        for (let i = due.length - 1; i >= 0; i--) {
          if (!reply.timers.includes(due[i].timerId)) due.splice(i, 1);
        }
        events.timers(reply.timers.length);
        active?.done?.();
        break;
      default: active?.emit({ type: reply.type, text: reply.text });
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    close(new Error(event.message || "Не удалось запустить воркер Python"));
  };
  worker.onmessageerror = () => close(new Error("Не удалось прочитать ответ воркера Python"));
  signal.addEventListener("abort", abort, { once: true });
  const indexURL = new URL(`./py/${VERSION}/`, location.href).href;
  send({ type: "load", indexURL });
});

export function createScriptRuntime(snapshot: () => ScriptSnapshot): FallbackScriptRuntime {
  return new FallbackScriptRuntime(loadWorker, snapshot);
}
