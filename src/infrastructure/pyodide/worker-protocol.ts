import type { ScriptEvent } from "@app/ports/script-runtime";

export type PythonSource = "own" | "cdn";

export type WorkerRequest =
  | { type: "load"; source: PythonSource; indexURL: string }
  | { type: "run"; source: string; firstId: number };

export type WorkerReply =
  | { type: "progress"; loaded: number; total: number }
  | { type: "ready" }
  | { type: "failed"; text: string }
  | { type: "done" }
  | ScriptEvent;
