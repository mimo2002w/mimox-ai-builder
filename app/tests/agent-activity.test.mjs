import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyActivityEvent,
  createAgentActivityState,
  planProgress,
} from "./.build/agent-activity.js";

test("tool frames build plan and lifecycle entries updated by callID", () => {
  let s = createAgentActivityState();
  s = applyActivityEvent(s, {
    type: "tool", callID: "c1", name: "todowrite", target: "", status: "running", sessionId: "s1",
    todos: [
      { content: "Inspect project", status: "completed" },
      { content: "Edit auth flow", status: "in_progress" },
      { content: "Run tests", status: "pending" },
    ],
  });
  assert.equal(s.plan.length, 3);
  assert.deepEqual(planProgress(s.plan), { done: 1, total: 3 });
  assert.equal(s.activities.length, 1);
  assert.equal(s.activities[0].status, "running");

  s = applyActivityEvent(s, {
    type: "tool", callID: "c1", name: "todowrite", target: "", status: "completed", sessionId: "s1", durationMs: 42,
    todos: [
      { content: "Inspect project", status: "completed" },
      { content: "Edit auth flow", status: "completed" },
      { content: "Run tests", status: "in_progress" },
    ],
  });
  assert.equal(s.activities.length, 1); // same callID updated, not duplicated
  assert.equal(s.activities[0].status, "completed");
  assert.equal(s.activities[0].durationMs, 42);
  assert.equal(s.plan[1].status, "completed");
});

test("bus tool activity dedupes against run-stream frames by callID", () => {
  let s = createAgentActivityState();
  s = applyActivityEvent(s, { type: "tool", callID: "c9", name: "read", target: "a.ts", status: "running", sessionId: "s1", path: "src/a.ts" });
  s = applyActivityEvent(s, {
    id: "evt-1", type: "READING_FILES", title: "a.ts", status: "COMPLETED", sessionId: "s1", path: "src/a.ts",
    payload: { tool: "read", callID: "c9" },
  });
  assert.equal(s.activities.length, 1);
  assert.equal(s.activities[0].status, "completed");
  assert.equal(s.activePath, "src/a.ts");
});

test("FILE_CHANGED populates changed files with diff stats and dedupes by id", () => {
  let s = createAgentActivityState();
  const ev = {
    id: "evt-2", type: "FILE_CHANGED", title: "File updated: src/a.ts", status: "COMPLETED", sessionId: "s1",
    payload: { path: "src/a.ts", action: "updated", diff: { added: 3, removed: 1, unchanged: 5, hunks: [], truncated: false } },
  };
  s = applyActivityEvent(s, ev);
  s = applyActivityEvent(s, ev); // replay duplicate
  assert.equal(s.changedFiles.length, 1);
  assert.equal(s.changedFiles[0].added, 3);
  assert.equal(s.changedFiles[0].removed, 1);
  assert.equal(s.activePath, "src/a.ts");
});

test("TESTING records only terminal results; skipped is honest", () => {
  let s = createAgentActivityState();
  s = applyActivityEvent(s, { id: "t1", type: "TESTING", title: "Running build checks", status: "IN_PROGRESS", sessionId: "s1", payload: { script: "build" } });
  assert.equal(s.tests.length, 0);
  s = applyActivityEvent(s, { id: "t2", type: "TESTING", title: "build checks failed (exit 1)", status: "FAILED", sessionId: "s1", payload: { script: "build", exitCode: 1, tail: "error TS1234" } });
  assert.equal(s.tests.length, 1);
  assert.equal(s.tests[0].ok, false);
  assert.equal(s.tests[0].script, "build");
  assert.equal(s.tests[0].tail, "error TS1234");

  s = applyActivityEvent(s, { id: "t3", type: "TESTING", title: "No verification script available", status: "COMPLETED", sessionId: "s1", payload: { skipped: true } });
  assert.equal(s.tests.length, 2);
  assert.equal(s.tests[1].skipped, true);
  assert.equal(s.tests[1].ok, false);
});

test("session isolation: foreign plan ignored, file changes still applied", () => {
  let s = createAgentActivityState();
  s = applyActivityEvent(s, { id: "p1", type: "PLAN_UPDATED", title: "plan", status: "COMPLETED", sessionId: "s1", payload: { steps: [{ content: "mine", status: "in_progress" }] } });
  assert.equal(s.plan[0].content, "mine");
  s = applyActivityEvent(s, { id: "p2", type: "PLAN_UPDATED", title: "plan", status: "COMPLETED", sessionId: "s2", payload: { steps: [{ content: "foreign", status: "completed" }] } });
  assert.equal(s.plan[0].content, "mine");
  s = applyActivityEvent(s, { id: "f2", type: "FILE_CHANGED", title: "x", status: "COMPLETED", sessionId: "s2", payload: { path: "src/b.ts", action: "created" } });
  assert.ok(s.changedFiles.some((f) => f.path === "src/b.ts"));
});

test("bash output is captured from the run-stream and preserved across the SSE duplicate", () => {
  let s = createAgentActivityState();
  s = applyActivityEvent(s, { type: "tool", callID: "b1", name: "bash", target: "ls -la", status: "running", sessionId: "s1" });
  assert.equal(s.activities[0].output, undefined);
  s = applyActivityEvent(s, { type: "tool", callID: "b1", name: "bash", target: "ls -la", status: "completed", durationMs: 441, output: "total 8\ndrwxr-xr-x src", sessionId: "s1" });
  assert.equal(s.activities[0].output, "total 8\ndrwxr-xr-x src");
  assert.equal(s.activities[0].durationMs, 441);
  // SSE bus duplicate arrives without output — must not erase the captured one.
  s = applyActivityEvent(s, {
    id: "evt-b1", type: "RUNNING_COMMANDS", title: "ls -la", status: "COMPLETED", sessionId: "s1",
    payload: { tool: "bash", callID: "b1" },
  });
  assert.equal(s.activities.length, 1);
  assert.equal(s.activities[0].output, "total 8\ndrwxr-xr-x src");
  assert.equal(s.activities[0].durationMs, 441);
});

test("unknown and malformed events are ignored safely", () => {
  const s0 = createAgentActivityState();
  assert.equal(applyActivityEvent(s0, null), s0);
  assert.equal(applyActivityEvent(s0, { type: "delta", content: "hi" }), s0);
  assert.equal(applyActivityEvent(s0, "nope"), s0);
});
