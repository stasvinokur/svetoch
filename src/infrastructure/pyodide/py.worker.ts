import type { loadPyodide as loadPyodideType } from "pyodide";
import { MAX_SCRIPT_COMMANDS } from "@domain/engine/scripting/script-limits";
import { SCRIPT_HELP } from "./help";
import type { WorkerReply, WorkerRequest } from "./worker-protocol";
import svetoch from "./svetoch.py?raw";

const send = (message: WorkerReply) => self.postMessage(message);
const nativeFetch = globalThis.fetch.bind(globalThis);
const nativeStreaming = WebAssembly.instantiateStreaming;
const MAX_OUTPUT_CHARS = 65_536;
const MAX_OUTPUT_LINES = 256;
let runCell: ((source: string, firstId: number) => string) | undefined;
let outputChars = 0;
let outputLines = 0;

function failure(error: unknown): void {
  send({ type: "failed", text: error instanceof Error ? error.message : String(error) });
}

function trackDownloads(wasm: string, stdlib: string): void {
  // Fallback sizes for the pinned distribution when Content-Length is absent.
  const files = new Map([
    [wasm, { loaded: 0, total: 9_597_892 }],
    [stdlib, { loaded: 0, total: 2_545_550 }],
  ]);
  let lastUpdate = 0;
  const progress = (force = false) => {
    const now = performance.now();
    if (!force && now - lastUpdate < 50) return;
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
          file.loaded += chunk.byteLength;
          progress();
          controller.enqueue(chunk);
        },
        flush() {
          file.total = file.loaded;
          progress(true);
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
    const remaining = MAX_OUTPUT_CHARS - outputChars - this.tail.length;
    if (remaining > 0 && outputLines < MAX_OUTPUT_LINES) {
      this.append(this.decoder.decode(buffer.subarray(0, remaining), { stream: true }));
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
    if (outputLines === MAX_OUTPUT_LINES || outputChars >= MAX_OUTPUT_CHARS) return;
    const clipped = text.slice(0, MAX_OUTPUT_CHARS - outputChars);
    outputChars += clipped.length;
    outputLines++;
    send({ type: this.type, text: clipped });
  }
}

const stdout = new CellOutput("output");
const stderr = new CellOutput("error");

async function load(request: Extract<WorkerRequest, { type: "load" }>): Promise<void> {
  const { source, indexURL } = request;
  const own = source === "own";
  const relative = (path: string) => new URL(path, indexURL).href;
  const wasm = relative("pyodide.asm.wasm");
  const stdLibURL = relative(own ? "python_stdlib.data" : "python_stdlib.zip");
  trackDownloads(wasm, stdLibURL);
  WebAssembly.instantiateStreaming = instantiateWasm;
  try {
    const loader = relative(own ? "pyodide.js" : "pyodide.mjs");
    const assembly = relative(own ? "pyodide.asm.js" : "pyodide.asm.mjs");
    const [{ loadPyodide }, { default: createPyodideModule }, lockFileContents] = await Promise.all([
      import(/* @vite-ignore */ loader) as Promise<{ loadPyodide: typeof loadPyodideType }>,
      import(/* @vite-ignore */ assembly),
      nativeFetch(relative("pyodide-lock.json")).then((response) => {
        if (!response.ok) throw new Error(`Файл Pyodide lock: HTTP ${response.status}`);
        return response.json();
      }),
    ]);
    const pyodide = await loadPyodide({ indexURL, createPyodideModule, stdLibURL, lockFileContents,
      packageBaseUrl: indexURL });
    pyodide.setStdout({ write: stdout.write });
    pyodide.setStderr({ write: stderr.write });
    pyodide.FS.writeFile("svetoch.py", svetoch);
    pyodide.globals.set("_console_help", SCRIPT_HELP);
    pyodide.globals.set("_console_limit", MAX_SCRIPT_COMMANDS);
    runCell = pyodide.runPython(
      "from svetoch import create_console\ncreate_console(_console_help, _console_limit)",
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

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === "load") {
    void load(request);
    return;
  }
  outputChars = outputLines = 0;
  let reply: WorkerReply;
  try {
    if (!runCell) throw new Error("Python ещё загружается");
    const { commands, result, error } = JSON.parse(runCell(request.source, request.firstId));
    reply = typeof error === "string" ? { type: "error", text: error }
      : { type: "complete", commands, result: result ?? undefined };
  } catch (error) {
    reply = { type: "error", text: String(error) };
  }
  stdout.finish();
  stderr.finish();
  send(reply);
  send({ type: "done" });
});
