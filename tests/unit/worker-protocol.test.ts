import { expect, test } from "vitest";
import { EMPTY_SCRIPT_SNAPSHOT } from "@app/dto/script-snapshot";
import { MAX_SCRIPT_COMMANDS } from "@domain/engine/scripting/script-limits";
import {
  MAX_WORKER_TEXT_LENGTH, TRUNCATED_OUTPUT, validateWorkerReply, validateWorkerRequest, type WorkerReplyState,
} from "@infra/pyodide/worker-protocol";

const loading: WorkerReplyState = { status: "loading" };
const idle: WorkerReplyState = { status: "idle" };
const running: WorkerReplyState = { status: "running", runId: 2 };
const progress = { type: "progress", loaded: 12, total: 20 };
const done = { type: "done", runId: 2, outcome: { type: "complete", commands: [{ type: "clear" }], result: "1" } };

test("accepts and sanitizes loading replies only during loading", () => {
  for (const message of [progress, { type: "initializing" }, { type: "ready" }, { type: "failed", text: "HTTP 404" }]) {
    expect(validateWorkerReply({ ...message, extra: "ignored" }, loading)).toEqual(message);
    expect(validateWorkerReply(message, idle)).toBeUndefined();
    expect(validateWorkerReply({ ...message, runId: 2 }, running)).toBeUndefined();
  }
});

test("accepts cell output and terminal replies only for the active run", () => {
  for (const message of [
    { type: "output", runId: 2, text: "Hello" },
    { type: "error", runId: 2, text: "stderr" },
    { type: "done", runId: 2, outcome: { type: "error", text: "NameError" } },
    done,
  ]) {
    expect(validateWorkerReply(message, running)).toEqual(message);
    expect(validateWorkerReply(message, loading)).toBeUndefined();
    expect(validateWorkerReply(message, idle)).toBeUndefined();
    expect(validateWorkerReply({ ...message, runId: 1 }, running)).toBeUndefined();
    expect(validateWorkerReply({ ...message, runId: "2" }, running)).toBeUndefined();
  }
});

test("rejects malformed replies and oversized command batches", () => {
  for (const message of [
    null, undefined, [], "ready", {},
    { ...progress, loaded: -1 }, { ...progress, loaded: NaN }, { ...progress, loaded: 1.5 },
    { ...progress, total: 11 }, { ...progress, total: Infinity }, { ...progress, total: "20" },
    { type: "failed", text: 404 },
  ]) expect(validateWorkerReply(message, loading)).toBeUndefined();
  for (const message of [
    { type: "output", runId: 2, text: ["Hello"] },
    { type: "error", runId: 2 },
    { type: "done", runId: 2 },
    { ...done, outcome: { type: "output", text: "Hello" } },
    { ...done, outcome: { ...done.outcome, commands: "[]" } },
    { ...done, outcome: { ...done.outcome, commands: Array(MAX_SCRIPT_COMMANDS + 1).fill({ type: "clear" }) } },
    { ...done, outcome: { ...done.outcome, result: 1 } },
    { ...done, outcome: { type: "error", text: null } },
  ]) expect(validateWorkerReply(message, running)).toBeUndefined();
});

test("clips every console text field and keeps the truncation marker within the limit", () => {
  const full = "a".repeat(MAX_WORKER_TEXT_LENGTH);
  const long = full + "b";
  const clipped = full.slice(0, -TRUNCATED_OUTPUT.length) + TRUNCATED_OUTPUT;
  for (const type of ["output", "error"]) {
    expect(validateWorkerReply({ type, runId: 2, text: full }, running)).toMatchObject({ text: full });
    expect(validateWorkerReply({ type, runId: 2, text: long }, running)).toMatchObject({ text: clipped });
  }
  expect(validateWorkerReply({ type: "failed", text: long }, loading)).toMatchObject({ text: clipped });
  expect(validateWorkerReply({ ...done, outcome: { ...done.outcome, result: long } }, running))
    .toMatchObject({ outcome: { result: clipped } });
  expect(validateWorkerReply({ ...done, outcome: { type: "error", text: long } }, running))
    .toMatchObject({ outcome: { text: clipped } });
});

test("pairs timer messages with the active tick and its acknowledgement phase", () => {
  const tick = { status: "running", runId: 4, timerId: 3 } as const;
  const settling = { ...tick, settling: true };
  const due = { type: "timer-due", runId: 4, timerId: 3 };
  expect(validateWorkerReply(due, idle)).toEqual(due);
  expect(validateWorkerReply(due, loading)).toBeUndefined();
  expect(validateWorkerReply({ ...due, timerId: 0 }, tick)).toBeUndefined();
  expect(validateWorkerReply({ ...due, runId: -1 }, tick)).toBeUndefined();
  const batch = { ...done, runId: 4, timerId: 3 };
  expect(validateWorkerReply(batch, tick)).toEqual(batch);
  expect(validateWorkerReply({ ...batch, timerId: 2 }, tick)).toBeUndefined();
  expect(validateWorkerReply(batch, settling)).toBeUndefined();
  const settled = { type: "settled", runId: 4, timerId: 3, timers: [2, 3] };
  expect(validateWorkerReply(settled, settling)).toEqual(settled);
  expect(validateWorkerReply(settled, tick)).toBeUndefined();
  expect(validateWorkerReply({ ...settled, timers: [0] }, settling)).toBeUndefined();
  expect(validateWorkerReply({ ...settled, timers: [2, 2] }, settling)).toBeUndefined();
  expect(validateWorkerReply({ ...settled, timers: [1, 2, 3, 4, 5, 6, 7, 8, 9] }, settling)).toBeUndefined();
});

test("rejects malformed snapshots and correlators sent to the worker", () => {
  const tick = { type: "timer-run", runId: 7, timerId: 2, firstId: 501, snapshot: EMPTY_SCRIPT_SNAPSHOT };
  expect(validateWorkerRequest(tick)).toEqual(tick);
  const cell = { type: "run", runId: 4, source: "help()", firstId: 1, snapshot: EMPTY_SCRIPT_SNAPSHOT };
  expect(validateWorkerRequest(cell)).toEqual(cell);
  for (const message of [
    { ...tick, runId: 1.2 }, { ...tick, timerId: "2" }, { ...tick, firstId: Infinity },
    { ...tick, snapshot: null },
    { ...tick, snapshot: { ...tick.snapshot, version: 6 } },
    { ...tick, snapshot: { ...tick.snapshot, cursor: { x: 2, y: NaN } } },
    { ...tick, snapshot: { ...tick.snapshot, gi: { ...tick.snapshot.gi, preset: "constructor" } } },
    { ...cell, source: [] },
    { type: "commit", runId: 0, accepted: true },
    { type: "commit", runId: 7, timerId: -1, accepted: true },
    { type: "commit", runId: 7, accepted: "true" },
  ]) {
    expect(validateWorkerRequest(message)).toBeUndefined();
  }
  expect(validateWorkerRequest({ type: "commit", runId: 7, timerId: 2, accepted: false }))
    .toEqual({ type: "commit", runId: 7, timerId: 2, accepted: false });
});
