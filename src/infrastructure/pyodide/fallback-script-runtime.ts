import type { ScriptEvent, ScriptRuntime, ScriptRuntimeState } from "@app/ports/script-runtime";
import { MAX_SCRIPT_COMMANDS } from "@domain/engine/scripting/script-limits";
import { runPyLite } from "./py-lite";
import type { PythonSource } from "./worker-protocol";

export interface PythonSession {
  run(source: string, firstId: number, emit: (event: ScriptEvent) => void): Promise<void>;
  close(): void;
}

export type PythonLoader = (
  source: PythonSource, progress: (loaded: number, total: number) => void, signal: AbortSignal,
) => Promise<PythonSession>;

const SOURCES: readonly PythonSource[] = ["own", "cdn"];
const MAX_SOURCE_LENGTH = 32_768;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class FallbackScriptRuntime implements ScriptRuntime {
  private state: ScriptRuntimeState = { status: "idle", source: null, loaded: 0, total: 0 };
  private listener?: (state: ScriptRuntimeState) => void;
  private session?: PythonSession;
  private running?: (event: ScriptEvent) => void;
  private nextId = 1;

  constructor(private readonly loader: PythonLoader, private readonly timeoutMs = 8_000) {}

  watch(listener: (state: ScriptRuntimeState) => void): void {
    this.listener = listener;
    listener(this.state);
  }

  private set(state: ScriptRuntimeState): void {
    this.state = state;
    this.listener?.(state);
  }

  load(): void {
    if (this.state.status === "idle" || this.state.status === "failed") void this.loadFrom(SOURCES);
  }

  private async loadFrom(sources: readonly PythonSource[]): Promise<void> {
    const errors: string[] = [];
    for (const source of sources) {
      let loaded = 0;
      let total = 0;
      this.set({ status: "loading", source, loaded, total, error: errors.at(-1) });
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error("истекло время загрузки"));
            controller.abort();
          }, this.timeoutMs);
        });
        const incoming = this.loader(source, (bytes, size) => {
          if (controller.signal.aborted) return;
          loaded = bytes;
          total = size;
          this.set({ ...this.state, loaded, total });
        }, controller.signal).then((session) => {
          if (controller.signal.aborted) session.close();
          return session;
        });
        this.session = await Promise.race([incoming, deadline]);
        this.set({ status: "ready", source, loaded, total });
        return;
      } catch (error) {
        controller.abort();
        errors.push(`${source}: ${message(error)}`);
      } finally {
        clearTimeout(timer);
      }
    }
    this.set({ status: "failed", source: "py-lite", loaded: 0, total: 0,
      error: `Не удалось загрузить Python. ${errors.join(" · ")}` });
  }

  run(source: string, emit: (event: ScriptEvent) => void): void {
    if (this.running) {
      emit({ type: "error", text: "Ячейка уже выполняется. Для остановки нажмите Ctrl+C." });
      return;
    }
    if (source.length > MAX_SOURCE_LENGTH) {
      emit({ type: "error", text: `Ячейка длиннее ${MAX_SOURCE_LENGTH} символов` });
      return;
    }
    const firstId = this.nextId;
    this.nextId += MAX_SCRIPT_COMMANDS;
    const session = this.session;
    if (!session) {
      try {
        const { commands, output, result } = runPyLite(source, firstId);
        for (const text of output) emit({ type: "output", text });
        emit({ type: "complete", commands, result });
      } catch (error) {
        emit({ type: "error", text: message(error) });
      }
      return;
    }
    this.running = emit;
    this.set({ ...this.state, status: "running" });
    void session.run(source, firstId, (event) => {
      if (this.session === session) emit(event);
    }).catch((error: unknown) => {
      if (this.session === session) {
        emit({ type: "error", text: message(error) });
        this.session = undefined;
        session.close();
        this.set({ status: "failed", source: "py-lite", loaded: 0, total: 0, error: message(error) });
      }
    }).finally(() => {
      if (this.running === emit) this.running = undefined;
      if (this.session === session) this.set({ ...this.state, status: "ready" });
    });
  }

  interrupt(): void {
    if (!this.running || !this.session) return;
    const emit = this.running;
    this.running = undefined;
    const session = this.session;
    this.session = undefined;
    session.close();
    emit({ type: "error", text: "Выполнение остановлено. Python перезапускается, переменные сброшены." });
    void this.loadFrom(SOURCES);
  }
}
