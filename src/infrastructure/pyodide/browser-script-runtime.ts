import type { ScriptEvent, ScriptRuntime } from "@app/ports/script-runtime";
import { FallbackScriptRuntime, type PythonLoader } from "./fallback-script-runtime";
import type { WorkerReply, WorkerRequest } from "./worker-protocol";

const VERSION = "314.0.8";
const CDN = `https://cdn.jsdelivr.net/pyodide/v${VERSION}/full/`;

const loadWorker: PythonLoader = (source, progress, signal) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL("./py.worker.ts", import.meta.url), { type: "module" });
  let pending: { emit: (event: ScriptEvent) => void; done: () => void; fail: (error: Error) => void } | undefined;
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

  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    switch (reply.type) {
      case "progress": progress(reply.loaded, reply.total); break;
      case "ready":
        resolve({
          run(source, firstId, emit) {
            return new Promise((done, fail) => {
              if (closed) {
                fail(new Error("Воркер Python завершился"));
                return;
              }
              pending = { emit, done, fail };
              send({ type: "run", source, firstId });
            });
          },
          close,
        });
        break;
      case "failed": close(new Error(reply.text)); break;
      case "done": pending?.done(); pending = undefined; break;
      default: pending?.emit(reply);
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    close(new Error(event.message || "Не удалось запустить воркер Python"));
  };
  worker.onmessageerror = () => close(new Error("Не удалось прочитать ответ воркера Python"));
  signal.addEventListener("abort", abort, { once: true });
  const indexURL = source === "own" ? new URL(`./py/${VERSION}/`, document.baseURI).href : CDN;
  send({ type: "load", source, indexURL });
});

export function createScriptRuntime(): ScriptRuntime {
  return new FallbackScriptRuntime(loadWorker);
}
