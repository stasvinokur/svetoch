export type ScriptSource = "own" | "py-lite";

export interface ScriptRuntimeState {
  readonly status: "idle" | "loading" | "ready" | "running" | "failed";
  readonly source: ScriptSource | null;
  readonly loaded: number;
  readonly total: number;
  readonly error?: string;
  readonly timers?: number;
}

export type ScriptEvent =
  | { readonly type: "output" | "error"; readonly text: string }
  | { readonly type: "complete"; readonly commands: unknown; readonly result?: string;
      readonly accept?: () => void };

export interface ScriptRuntime {
  watch(listener: (state: ScriptRuntimeState) => void): void;
  load(): void;
  run(source: string, emit: (event: ScriptEvent) => void): void;
  interrupt(): void;
}
