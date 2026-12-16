import { test } from "node:test";
import assert from "node:assert/strict";
import {
  publishAgentEvent,
  publishFileChange,
  replayAgentEvents,
  subscribeAgentEvents,
  resolveAfterSeq,
  formatSseEvent,
} from "./.build/agent-bus.js";
import { isValidFileChange } from "./.build/file-sync.js";

test("file change is published to subscribers immediately with content", () => {
  const projectId = "proj-bus-1";
  const received = [];
  const unsub = subscribeAgentEvents(projectId, (e) => received.push(e));

  const ev = publishFileChange(projectId, {
    path: "index.html",
    action: "updated",
    content: "<h1>live</h1>",
    origin: "watcher",
  });

  assert.equal(received.length, 1);
  assert.equal(received[0].id, ev.id);
  assert.equal(ev.type, "FILE_CHANGED");
  assert.equal(ev.payload.path, "index.html");
  assert.equal(ev.payload.action, "updated");
  assert.equal(ev.payload.content, "<h1>live</h1>");
  assert.ok(isValidFileChange(ev.payload));
  unsub();
});

test("seq is monotonic per project and assigned to legacy events", () => {
  const projectId = "proj-bus-2";
  const a = publishFileChange(projectId, { path: "a.css", action: "created", content: "" });
  const b = publishFileChange(projectId, { path: "a.css", action: "updated", content: "x{}" });
  assert.ok(b.seq > a.seq);

  publishAgentEvent({
    id: "legacy-1",
    projectId,
    type: "ANALYZING",
    title: "Analyzing",
    status: "IN_PROGRESS",
    createdAt: new Date().toISOString(),
  });
  const history = replayAgentEvents(projectId);
  const legacy = history.find((e) => e.id === "legacy-1");
  assert.ok(typeof legacy.seq === "number" && legacy.seq > b.seq);
});

test("history replay supports reconnect resync via afterSeq", () => {
  const projectId = "proj-bus-3";
  const first = publishFileChange(projectId, { path: "x.js", action: "created", content: "1" });
  publishFileChange(projectId, { path: "x.js", action: "updated", content: "2" });
  const after = replayAgentEvents(projectId, first.seq);
  assert.equal(after.length, 1);
  assert.equal(after[0].payload.content, "2");
});

test("events are isolated per project and unsubscribe stops delivery", () => {
  const receivedA = [];
  const receivedB = [];
  const unsubA = subscribeAgentEvents("proj-bus-4a", (e) => receivedA.push(e));
  subscribeAgentEvents("proj-bus-4b", (e) => receivedB.push(e));

  publishFileChange("proj-bus-4a", { path: "a.html", action: "created", content: "" });
  assert.equal(receivedA.length, 1);
  assert.equal(receivedB.length, 0);

  unsubA();
  publishFileChange("proj-bus-4a", { path: "b.html", action: "created", content: "" });
  assert.equal(receivedA.length, 1);
});

test("resolveAfterSeq: query wins, header fallback, garbage clamps to 0", () => {
  assert.equal(resolveAfterSeq({ lastEventId: "7", queryAfterSeq: "12" }), 12);
  assert.equal(resolveAfterSeq({ lastEventId: "7", queryAfterSeq: null }), 7);
  assert.equal(resolveAfterSeq({ lastEventId: "7" }), 7);
  assert.equal(resolveAfterSeq({ queryAfterSeq: "3" }), 3);
  assert.equal(resolveAfterSeq({ lastEventId: "abc", queryAfterSeq: "-2" }), 0);
  assert.equal(resolveAfterSeq({ lastEventId: null, queryAfterSeq: null }), 0);
  assert.equal(resolveAfterSeq({}), 0);
  assert.equal(resolveAfterSeq({ lastEventId: "9.8" }), 9);
});

test("formatSseEvent carries seq as the SSE id for Last-Event-ID replay", () => {
  const ev = publishFileChange("proj-bus-5", { path: "y.js", action: "created", content: "hi" });
  const frame = formatSseEvent(ev);
  assert.ok(frame.startsWith(`id: ${ev.seq}\n`));
  assert.ok(frame.includes("\ndata: "));
  assert.ok(frame.endsWith("\n\n"));
  const parsed = JSON.parse(frame.split("\n").find((l) => l.startsWith("data: ")).slice(6));
  assert.equal(parsed.id, ev.id);
  assert.equal(parsed.seq, ev.seq);
});
