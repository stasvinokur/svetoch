import { EMPTY_SCRIPT_SNAPSHOT, type ScriptSnapshot } from "@app/dto/script-snapshot";
import type { ScriptEvent, ScriptRuntime, ScriptRuntimeState } from "@app/ports/script-runtime";
import { MAX_SCRIPT_COMMANDS } from "@domain/engine/scripting/script-limits";
import { runPyLite } from "./py-lite";
import { MAX_SOURCE_LENGTH } from "./worker-protocol";

export interface PythonSession {
  run(source: string, firstId: number, emit: (event: ScriptEvent) => void): Promise<void>;
  onSimulationStep?(): void;
  close(): void;
}

export interface PythonSessionEvents {
  initializing(): void;
  snapshot(): ScriptSnapshot;
  allocateIds(): number;
  emit(event: ScriptEvent): void;
  timers(count: number): void;
  failed(error: Error): void;
}

export type PythonLoader = (
  progress: (loaded: number, total: number) => void, signal: AbortSignal, events: PythonSessionEvents,
) => Promise<PythonSession>;

const LOAD_TIMEOUTS = { downloadIdleMs: 10_000, initializeMs: 20_000 };

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class FallbackScriptRuntime implements ScriptRuntime {
  private state: ScriptRuntimeState = { status: "idle", source: null, loaded: 0, total: 0 };
  private listener?: (state: ScriptRuntimeState) => void;
  private session?: PythonSession;
  private running?: (event: ScriptEvent) => void;
  private nextId = 1;
  private emitTimer?: (event: ScriptEvent) => void;

  constructor(private readonly loader: PythonLoader,
    private readonly snapshot: () => ScriptSnapshot = () => EMPTY_SCRIPT_SNAPSHOT,
    private readonly timeouts = LOAD_TIMEOUTS,
  ) {}

  onSimulationStep(): void { this.session?.onSimulationStep?.(); }

  private allocateIds(): number {
    const firstId = this.nextId;
    this.nextId += MAX_SCRIPT_COMMANDS;
    return firstId;
  }

  watch(listener: (state: ScriptRuntimeState) => void): void {
    this.listener = listener;
    listener(this.state);
  }

  private set(state: ScriptRuntimeState): void {
    this.state = state;
    this.listener?.(state);
  }

  load(): void {
    if (this.state.status === "idle" || this.state.status === "failed") void this.loadOwn();
  }

  private async loadOwn(): Promise<void> {
    this.set({ status: "loading", source: "own", loaded: 0, total: 0 });
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      let rejectDeadline!: (error: Error) => void;
      const deadline = new Promise<never>((_, reject) => { rejectDeadline = reject; });
      const armDeadline = (ms: number, phase: string): void => {
        clearTimeout(timer);
        timer = setTimeout(() => rejectDeadline(new Error(`истекло время ${phase}`)), ms);
      };
      const watchDownload = () => armDeadline(this.timeouts.downloadIdleMs, "ожидания новых данных");
      let initializing = false;
      watchDownload();
      let loadedSession: PythonSession | undefined;
      const incoming = this.loader((loaded, total) => {
        if (controller.signal.aborted || this.state.status !== "loading" || loaded < this.state.loaded) return;
        if (!initializing && loaded > this.state.loaded) watchDownload();
        this.set({ ...this.state, loaded, total });
      }, controller.signal, {
        initializing: () => {
          if (controller.signal.aborted || this.state.status !== "loading" || initializing) return;
          initializing = true;
          armDeadline(this.timeouts.initializeMs, "инициализации Python");
        },
        snapshot: this.snapshot,
        allocateIds: () => this.allocateIds(),
        emit: (event) => { if (loadedSession && this.session === loadedSession) this.emitTimer?.(event); },
        timers: (timers) => {
          if (loadedSession && this.session === loadedSession && this.state.timers !== timers) this.set({ ...this.state, timers });
        },
        failed: (error) => {
          if (!loadedSession || this.session !== loadedSession) return;
          this.session = undefined;
          this.emitTimer?.({ type: "error", text: error.message });
          this.set({ status: "failed", source: "py-lite", loaded: 0, total: 0, error: error.message });
        },
      }).then((session) => {
        loadedSession = session;
        if (controller.signal.aborted) session.close();
        return session;
      });
      this.session = await Promise.race([incoming, deadline]);
      this.set({ ...this.state, status: "ready" });
    } catch (error) {
      controller.abort();
      this.set({ status: "failed", source: "py-lite", loaded: 0, total: 0,
        error: `Не удалось загрузить Python со своего сервера. ${message(error)}` });
    } finally {
      clearTimeout(timer);
    }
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
    const firstId = this.allocateIds();
    const session = this.session;
    if (!session) {
      try {
        const { commands, output, result } = runPyLite(source, firstId, () => this.snapshot().version);
        for (const text of output) emit({ type: "output", text });
        emit({ type: "complete", commands, result });
      } catch (error) {
        emit({ type: "error", text: message(error) });
      }
      return;
    }
    this.emitTimer = this.running = emit;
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
    const session = this.session;
    if (!session || (!this.running && !this.state.timers)) return;
    const emit = this.running ?? this.emitTimer;
    this.running = this.emitTimer = undefined;
    this.session = undefined;
    session.close();
    emit?.({ type: "error", text: "Выполнение остановлено. Python перезапускается, переменные сброшены." });
    void this.loadOwn();
  }
}
