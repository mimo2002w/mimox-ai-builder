import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAgentEvent, applyAgentBusFrame } from "./.build/agent-stream.js";

test("run-stream tool lifecycle still folds by callID", () => {
  let m = [];
  m = applyAgentEvent(m, { type: "tool", callID: "c1", name: "read", target: "index.html", status: "running" });
  assert.equal(m.length, 1);
  assert.equal(m[0].toolStatus, "running");
  m = applyAgentEvent(m, { type: "tool", callID: "c1", name: "read", target: "index.html", status: "completed" });
  assert.equal(m.length, 1);
  assert.equal(m[0].toolStatus, "completed");
});

test("gateway done frame surfaces summary then a single done marker", () => {
  let m = [{ role: "user", content: "build me a site" }];
  m = applyAgentBusFrame(m, { type: "ANALYZING", title: "Analyzing request", status: "IN_PROGRESS" });
  assert.equal(m.length, 1); // bus activity frames do not become chat text
  m = applyAgentBusFrame(m, { type: "done", status: "COMPLETED", summary: "Created index.html.", engine: "kilogateway" });
  assert.equal(m.length, 3);
  assert.equal(m[1].content, "Created index.html.");
  assert.equal(m[2].kind, "done");
});

test("gateway done frame without summary still completes exactly once", () => {
  let m = applyAgentBusFrame([], { type: "done", status: "COMPLETED" });
  assert.equal(m.length, 1);
  assert.equal(m[0].kind, "done");
  m = applyAgentBusFrame(m, { type: "done", status: "COMPLETED", summary: "late" });
  // Summary appends, but the done marker is not duplicated.
  assert.equal(m.filter((x) => x.kind === "done").length, 1);
});

test("gateway error frame becomes one error message; garbage is ignored", () => {
  let m = applyAgentBusFrame([], { type: "error", message: "gateway down" });
  assert.equal(m[0].content, "Error: gateway down");
  assert.deepEqual(applyAgentBusFrame(m, null), m);
  assert.deepEqual(applyAgentBusFrame(m, { type: 42 }), m);
});
