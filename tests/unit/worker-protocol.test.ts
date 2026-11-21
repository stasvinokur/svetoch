import { expect, test } from "vitest";
import { MAX_SCRIPT_COMMANDS } from "@domain/engine/scripting/script-limits";
import {
  MAX_WORKER_TEXT_LENGTH, TRUNCATED_OUTPUT, validateWorkerReply, type WorkerReplyState,
} from "@infra/pyodide/worker-protocol";

const loading: WorkerReplyState = { status: "loading" };
const idle: WorkerReplyState = { status: "idle" };
const running: WorkerReplyState = { status: "running", runId: 2 };
const progress = { type: "progress", loaded: 12, total: 20 };
const done = { type: "done", runId: 2, outcome: { type: "complete", commands: [{ type: "clear" }], result: "1" } };

test("accepts and sanitizes loading replies only during loading", () => {
  for (const message of [progress, { type: "ready" }, { type: "failed", text: "HTTP 404" }]) {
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
