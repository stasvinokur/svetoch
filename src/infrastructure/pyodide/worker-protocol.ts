import type { ScriptSnapshot } from "@app/dto/script-snapshot";
import type { ScriptEvent } from "@app/ports/script-runtime";
import { LIGHTING_PRESETS } from "@domain/engine/lighting/cascade-config";
import { SCRIPT_VIEWS } from "@domain/engine/scripting/script-command";
import { MAX_SCRIPT_COMMANDS, MAX_SCRIPT_TIMERS } from "@domain/engine/scripting/script-limits";

export const MAX_WORKER_TEXT_LENGTH = 65_536;
export const MAX_SOURCE_LENGTH = 32_768;
export const TRUNCATED_OUTPUT = "…обрезано";

export type WorkerRequest =
  | { type: "load"; indexURL: string }
  | { type: "run"; runId: number; source: string; firstId: number; snapshot: ScriptSnapshot }
  | { type: "timer-run"; runId: number; timerId: number; firstId: number; snapshot: ScriptSnapshot }
  | { type: "commit"; runId: number; timerId?: number; accepted: boolean };

export type CellOutcome =
  | Omit<Extract<ScriptEvent, { type: "complete" }>, "accept">
  | { type: "error"; text: string };

export type WorkerReply =
  | { type: "progress"; loaded: number; total: number }
  | { type: "initializing" }
  | { type: "ready" }
  | { type: "failed"; text: string }
  | { type: "output" | "error"; runId: number; timerId?: number; text: string }
  | { type: "done"; runId: number; timerId?: number; outcome: CellOutcome }
  | { type: "timer-due"; runId: number; timerId: number }
  | { type: "settled"; runId: number; timerId?: number; timers: readonly number[] };

export type WorkerReplyState =
  | { status: "loading" | "idle" }
  | { status: "running"; runId: number; timerId?: number; settling?: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function id(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function number(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function point(value: unknown): boolean {
  return isRecord(value) && number(value.x) && number(value.y);
}

function metric(value: unknown): boolean {
  return value === null || (number(value) && value >= 0);
}

function snapshot(value: unknown): value is ScriptSnapshot {
  if (!isRecord(value) || typeof value.version !== "string" || !point(value.player) || !point(value.cam)
      || !(value.cursor === null || point(value.cursor)) || !metric(value.lavaY)
      || !number(value.speed) || value.speed < 0.25 || value.speed > 2 || !isRecord(value.gi)) return false;
  const gi = value.gi;
  return typeof gi.preset === "string" && Object.hasOwn(LIGHTING_PRESETS, gi.preset)
    && (gi.format === null || gi.format === "RGBA8" || gi.format === "RGBA16F")
    && metric(gi.rc_ms) && metric(gi.fps) && (gi.emitters === 0 || id(gi.emitters))
    && typeof gi.bounce === "boolean" && SCRIPT_VIEWS.some((view) => view === gi.view);
}

export function validateWorkerRequest(value: unknown): WorkerRequest | undefined {
  if (!isRecord(value)) return;
  if (value.type === "load" && typeof value.indexURL === "string" && value.indexURL.length > 0) {
    return { type: "load", indexURL: value.indexURL };
  }
  if (!id(value.runId)) return;
  const { runId } = value;
  if (value.type === "commit" && typeof value.accepted === "boolean"
      && (value.timerId === undefined || id(value.timerId))) {
    return { type: "commit", runId, timerId: value.timerId, accepted: value.accepted };
  }
  if (!id(value.firstId) || !snapshot(value.snapshot)) return;
  if (value.type === "run" && typeof value.source === "string" && value.source.length <= MAX_SOURCE_LENGTH) {
    return { type: "run", runId, source: value.source, firstId: value.firstId, snapshot: value.snapshot };
  }
  if (value.type === "timer-run" && id(value.timerId)) {
    return { type: "timer-run", runId, timerId: value.timerId, firstId: value.firstId, snapshot: value.snapshot };
  }
}

function limitText(text: string): string {
  if (text.length <= MAX_WORKER_TEXT_LENGTH) return text;
  return text.slice(0, MAX_WORKER_TEXT_LENGTH - TRUNCATED_OUTPUT.length) + TRUNCATED_OUTPUT;
}

export function readOutcome(value: unknown): CellOutcome | undefined {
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
    if (value.type === "initializing") return { type: "initializing" };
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
  if (!id(value.runId)) return;
  if (value.type === "timer-due" && id(value.timerId)) {
    return { type: "timer-due", runId: value.runId, timerId: value.timerId };
  }
  if (state.status !== "running" || value.runId !== state.runId || value.timerId !== state.timerId) return;
  const identity = state.timerId === undefined ? { runId: state.runId } : { runId: state.runId, timerId: state.timerId };
  if (state.settling) {
    if (value.type === "settled" && Array.isArray(value.timers) && value.timers.length <= MAX_SCRIPT_TIMERS
        && value.timers.every(id) && new Set(value.timers).size === value.timers.length) {
      return { type: "settled", ...identity, timers: value.timers };
    }
    return;
  }
  if ((value.type === "output" || value.type === "error") && typeof value.text === "string") {
    return { type: value.type, ...identity, text: limitText(value.text) };
  }
  if (value.type === "done") {
    const outcome = readOutcome(value.outcome);
    if (outcome) return { type: "done", ...identity, outcome };
  }
}
