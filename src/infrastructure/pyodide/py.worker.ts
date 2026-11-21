import type { loadPyodide as loadPyodideType } from "pyodide";
import { MAX_SCRIPT_COMMANDS, MAX_SCRIPT_TIMERS, MIN_SCRIPT_TIMER_SECONDS } from "@domain/engine/scripting/script-limits";
import { SCRIPT_HELP, WORLD_HELP } from "./help";
import { MAX_WORKER_TEXT_LENGTH, TRUNCATED_OUTPUT, readOutcome, validateWorkerRequest, type CellOutcome, type WorkerReply,
  type WorkerRequest } from "./worker-protocol";
import { validateTimers, WorkerTimers } from "./worker-timers";
import svetoch from "./svetoch.py?raw";

const send = (message: WorkerReply) => self.postMessage(message);
const nativeFetch = globalThis.fetch.bind(globalThis);
const nativeStreaming = WebAssembly.instantiateStreaming;
const MAX_OUTPUT_LINES = 256;
let runCell: ((mode: string, argument: string | boolean | number, firstId: number, snapshot: string) => string) | undefined;
let active: { runId: number; timerId?: number } | undefined;
let transaction: { runId: number; timerId?: number; ran: boolean } | undefined;
let loading = false;
let lastCellRun = 0;
const timers = new WorkerTimers((runId, timerId) => send({ type: "timer-due", runId, timerId }));
let outputChars = 0;
let outputLines = 0;
let outputTruncated = false;

function failure(error: unknown): void {
  send({ type: "failed", text: error instanceof Error ? error.message : String(error) });
}

function trackDownloads(sizes: ReadonlyMap<string, number>): void {
  const files = new Map(Array.from(sizes, ([url, total]) => [url, { loaded: 0, total, finished: false }]));
  let remaining = files.size;
  let lastUpdate = 0;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  const progress = (force = false) => {
    const now = performance.now();
    if (!force && now - lastUpdate < 50) {
      scheduled ??= setTimeout(() => progress(true), 50 - (now - lastUpdate));
      return;
    }
    clearTimeout(scheduled);
    scheduled = undefined;
    lastUpdate = now;
    let loaded = 0;
    let total = 0;
    for (const file of files.values()) {
      loaded += file.loaded;
      total += Math.max(file.loaded, file.total);
    }
    send({ type: "progress", loaded, total });
  };
  progress(true);

  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const file = files.get(url);
    if (!file) return nativeFetch(input, init);
    try {
      const response = await nativeFetch(input, init);
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status} (${url})`);
      const length = Number(response.headers.get("Content-Length"));
      if (length > 0 && !response.headers.has("Content-Encoding")) file.total = length;
      const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          if (!file.finished) {
            file.loaded += chunk.byteLength;
            progress();
          }
          controller.enqueue(chunk);
        },
        flush() {
          if (!file.finished) {
            file.finished = true;
            file.total = file.loaded;
            progress(true);
            if (--remaining === 0) send({ type: "initializing" });
          }
        },
      }));
      return new Response(body, { headers: response.headers, status: response.status });
    } catch (error) {
      // The loader can swallow WASM errors and leave its startup promise pending.
      failure(error);
      throw error;
    }
  };
}

async function importTrackedModule<T>(url: string): Promise<T> {
  // Module imports bypass fetch(), so read the same-origin asset through the progress stream first.
  const bytes = await (await fetch(url)).blob();
  const moduleUrl = URL.createObjectURL(bytes.slice(0, bytes.size, "text/javascript"));
  try {
    return await import(/* @vite-ignore */ moduleUrl) as T;
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }
}

const instantiateWasm: typeof WebAssembly.instantiateStreaming = async (source, imports) => {
  try {
    const response = await source;
    if (!response.ok) throw new Error(`WebAssembly: HTTP ${response.status}`);
    if (nativeStreaming && response.headers.get("Content-Type")?.trim().toLowerCase() === "application/wasm") {
      return await nativeStreaming.call(WebAssembly, response, imports);
    }
    return await WebAssembly.instantiate(await response.arrayBuffer(), imports);
  } catch (error) {
    failure(error);
    throw error;
  }
};

class CellOutput {
  private readonly decoder = new TextDecoder();
  private tail = "";

  constructor(private readonly type: "output" | "error") {}

  readonly write = (buffer: Uint8Array): number => {
    if (!active) return buffer.length;
    const remaining = outputLines < MAX_OUTPUT_LINES
      ? Math.max(0, MAX_WORKER_TEXT_LENGTH - outputChars - this.tail.length) : 0;
    const length = Math.min(buffer.length, remaining);
    if (length < buffer.length) outputTruncated = true;
    if (length > 0) {
      this.append(this.decoder.decode(buffer.subarray(0, length), { stream: true }));
    }
    return buffer.length;
  };

  finish(): void {
    this.append(this.decoder.decode());
    if (this.tail) this.line(this.tail);
    this.tail = "";
  }

  private append(text: string): void {
    const lines = (this.tail + text).split("\n");
    this.tail = lines.pop() ?? "";
    for (const line of lines) this.line(line);
  }

  private line(text: string): void {
    if (!active) return;
    if (outputLines === MAX_OUTPUT_LINES || outputChars >= MAX_WORKER_TEXT_LENGTH) {
      outputTruncated = true;
      return;
    }
    const clipped = text.slice(0, MAX_WORKER_TEXT_LENGTH - outputChars);
    if (clipped.length < text.length) outputTruncated = true;
    outputChars += clipped.length;
    outputLines++;
    send({ type: this.type, ...active, text: clipped });
  }
}

const stdout = new CellOutput("output");
const stderr = new CellOutput("error");

async function load(request: Extract<WorkerRequest, { type: "load" }>): Promise<void> {
  const { indexURL } = request;
  const relative = (path: string) => new URL(path, indexURL).href;
  const wasm = relative("pyodide.asm.wasm");
  const stdLibURL = relative("python_stdlib.data");
  const loader = relative("pyodide.js");
  const assembly = relative("pyodide.asm.js");
  const lock = relative("pyodide-lock.json");
  // Fallback sizes for the pinned distribution when Content-Length is absent.
  trackDownloads(new Map([
    [loader, 17_758], [assembly, 1_250_259], [lock, 119_077], [wasm, 9_597_892], [stdLibURL, 2_545_550],
  ]));
  WebAssembly.instantiateStreaming = instantiateWasm;
  try {
    const [{ loadPyodide }, { default: createPyodideModule }, lockFileContents] = await Promise.all([
      importTrackedModule<{ loadPyodide: typeof loadPyodideType }>(loader),
      importTrackedModule<{ default: NonNullable<Parameters<typeof loadPyodideType>[0]>["createPyodideModule"] }>(assembly),
      fetch(lock).then((response) => response.json()),
    ]);
    const pyodide = await loadPyodide({ indexURL, createPyodideModule, stdLibURL, lockFileContents,
      packageBaseUrl: indexURL });
    pyodide.setStdout({ write: stdout.write });
    pyodide.setStderr({ write: stderr.write });
    pyodide.FS.writeFile("svetoch.py", svetoch);
    pyodide.globals.set("_console_help", SCRIPT_HELP);
    pyodide.globals.set("_world_help", WORLD_HELP);
    pyodide.globals.set("_console_limit", MAX_SCRIPT_COMMANDS);
    pyodide.globals.set("_timer_limit", MAX_SCRIPT_TIMERS);
    pyodide.globals.set("_timer_minimum", MIN_SCRIPT_TIMER_SECONDS);
    runCell = pyodide.runPython(
      "from svetoch import create_console\ncreate_console(_console_help, _world_help, _console_limit, _timer_limit, _timer_minimum)",
    );
    send({ type: "ready" });
  } catch (error) {
    failure(error);
  } finally {
    globalThis.fetch = nativeFetch;
    if (nativeStreaming) WebAssembly.instantiateStreaming = nativeStreaming;
    else Reflect.deleteProperty(WebAssembly, "instantiateStreaming");
  }
}

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  const request = validateWorkerRequest(event.data);
  if (!request) return;
  if (request.type === "load") {
    if (!loading && !runCell) {
      loading = true;
      void load(request);
    }
    return;
  }
  if (!runCell) return;
  const { runId } = request;
  if (request.type === "commit") {
    const pending = transaction;
    if (!pending || runId !== pending.runId || request.timerId !== pending.timerId) return;
    transaction = undefined;
    if (pending.ran) timers.reconcile(validateTimers(JSON.parse(runCell("commit", request.accepted, 0, ""))));
    send({ type: "settled", runId, timerId: pending.timerId, timers: timers.activeIds() });
    return;
  }
  if (transaction) return;
  if (request.type === "run") {
    if (runId <= lastCellRun) return;
    lastCellRun = runId;
  }
  const timerId = request.type === "timer-run" ? request.timerId : undefined;
  active = { runId, timerId };
  outputChars = outputLines = 0;
  outputTruncated = false;
  let outcome: CellOutcome;
  const ran = request.type === "run" || timers.take(runId, request.timerId);
  try {
    const { commands, result, error } = ran
      ? JSON.parse(runCell(request.type === "run" ? "cell" : "timer",
        request.type === "run" ? request.source : request.timerId, request.firstId, JSON.stringify(request.snapshot)))
      : { commands: [], result: undefined, error: undefined };
    outcome = typeof error === "string" ? { type: "error", text: error }
      : readOutcome({ type: "complete", commands, result: result ?? undefined })
        ?? { type: "error", text: "Python вернул неверную пачку команд" };
  } catch (error) {
    outcome = { type: "error", text: String(error) };
  }
  stdout.finish();
  stderr.finish();
  active = undefined;
  transaction = { runId, timerId, ran };
  if (outputTruncated) send({ type: "output", runId, timerId, text: TRUNCATED_OUTPUT });
  send({ type: "done", runId, timerId, outcome });
});
