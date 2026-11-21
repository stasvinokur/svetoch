import type { ScriptEvent } from "@app/ports/script-runtime";
import { MAX_SCRIPT_COMMANDS } from "@domain/engine/scripting/script-limits";

export const MAX_WORKER_TEXT_LENGTH = 65_536;
export const TRUNCATED_OUTPUT = "…обрезано";

export type WorkerRequest =
  | { type: "load"; indexURL: string }
  | { type: "run"; runId: number; source: string; firstId: number };

export type CellOutcome =
  | Extract<ScriptEvent, { type: "complete" }>
  | { type: "error"; text: string };

export type WorkerReply =
  | { type: "progress"; loaded: number; total: number }
  | { type: "ready" }
  | { type: "failed"; text: string }
  | { type: "output" | "error"; runId: number; text: string }
  | { type: "done"; runId: number; outcome: CellOutcome };

export type WorkerReplyState =
  | { status: "loading" | "idle" }
  | { status: "running"; runId: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function limitText(text: string): string {
  if (text.length <= MAX_WORKER_TEXT_LENGTH) return text;
  return text.slice(0, MAX_WORKER_TEXT_LENGTH - TRUNCATED_OUTPUT.length) + TRUNCATED_OUTPUT;
}

function readOutcome(value: unknown): CellOutcome | undefined {
  if (!isRecord(value)) return;
  if (value.type === "error" && typeof value.text === "string") {
    return { type: "error", text: limitText(value.text) };
  }
  // The application validates each command against the current world.
  if (value.type === "complete" && Array.isArray(value.commands) && value.commands.length <= MAX_SCRIPT_COMMANDS
      && (value.result === undefined || typeof value.result === "string")) {
    return { type: "complete", commands: value.commands,
      result: value.result === undefined ? undefined : limitText(value.result) };
  }
}

export function validateWorkerReply(value: unknown, state: WorkerReplyState): WorkerReply | undefined {
  if (!isRecord(value)) return;
  if (state.status === "loading") {
    if (value.type === "ready") return { type: "ready" };
    if (value.type === "failed" && typeof value.text === "string") {
      return { type: "failed", text: limitText(value.text) };
    }
    if (value.type === "progress" && typeof value.loaded === "number" && typeof value.total === "number"
        && Number.isSafeInteger(value.loaded) && Number.isSafeInteger(value.total)
        && value.loaded >= 0 && value.total >= value.loaded) {
      return { type: "progress", loaded: value.loaded, total: value.total };
    }
    return;
  }
  if (state.status !== "running" || value.runId !== state.runId) return;
  if ((value.type === "output" || value.type === "error") && typeof value.text === "string") {
    return { type: value.type, runId: state.runId, text: limitText(value.text) };
  }
  if (value.type === "done") {
    const outcome = readOutcome(value.outcome);
    if (outcome) return { type: "done", runId: state.runId, outcome };
  }
}
