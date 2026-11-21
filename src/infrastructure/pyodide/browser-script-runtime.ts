import type { ScriptEvent, ScriptRuntime } from "@app/ports/script-runtime";
import { FallbackScriptRuntime, type PythonLoader } from "./fallback-script-runtime";
import { validateWorkerReply, type WorkerRequest } from "./worker-protocol";

const VERSION = "314.0.8";

const loadWorker: PythonLoader = (progress, signal) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL("./py.worker.ts", import.meta.url), { type: "module" });
  let pending: {
    runId: number;
    emit: (event: ScriptEvent) => void;
    done: () => void;
    fail: (error: Error) => void;
  } | undefined;
  let nextRunId = 1;
  let loading = true;
  let closed = false;

  function close(error = new Error("Воркер остановлен")): void {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", abort);
    worker.terminate();
    reject(error);
    pending?.fail(error);
    pending = undefined;
  }

  function abort(): void {
    close(new Error("Загрузка прервана"));
  }

  function send(message: WorkerRequest): void {
    worker.postMessage(message);
  }

  worker.onmessage = (event: MessageEvent<unknown>) => {
    if (closed) return;
    const active = pending;
    const reply = validateWorkerReply(event.data, active ? { status: "running", runId: active.runId }
      : { status: loading ? "loading" : "idle" });
    if (!reply) return;
    switch (reply.type) {
      case "progress": progress(reply.loaded, reply.total); break;
      case "ready":
        loading = false;
        resolve({
          run(source, firstId, emit) {
            return new Promise((done, fail) => {
              if (closed) {
                fail(new Error("Воркер Python завершился"));
                return;
              }
              if (pending) {
                fail(new Error("Ячейка уже выполняется"));
                return;
              }
              const runId = nextRunId++;
              pending = { runId, emit, done, fail };
              send({ type: "run", runId, source, firstId });
            });
          },
          close,
        });
        break;
      case "failed": close(new Error(reply.text)); break;
      case "done":
        pending = undefined;
        try {
          active?.emit(reply.outcome);
        } finally {
          active?.done();
        }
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

export function createScriptRuntime(): ScriptRuntime {
  return new FallbackScriptRuntime(loadWorker);
}
