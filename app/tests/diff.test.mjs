import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFileChangeDiff, diffLines } from "./.build/diff.js";

test("identical content produces no diff", () => {
  assert.equal(diffLines("a\nb\n", "a\nb\n"), null);
  assert.equal(buildFileChangeDiff("a\nb", "a\nb"), null);
});

test("creation reports all-added stats with no hunks", () => {
  const d = buildFileChangeDiff(null, "one\ntwo\nthree");
  assert.equal(d.added, 3);
  assert.equal(d.removed, 0);
  assert.deepEqual(d.hunks, []);
});

test("edit produces add/del stats and hunks with line numbers", () => {
  const oldText = ["line1", "line2", "line3", "line4", "line5"].join("\n");
  const newText = ["line1", "line2 changed", "line3", "line4", "line5", "line6"].join("\n");
  const d = diffLines(oldText, newText);
  assert.ok(d);
  assert.equal(d.added, 2);
  assert.equal(d.removed, 1);
  assert.equal(d.unchanged, 4);
  assert.ok(d.hunks.length >= 1);
  const kinds = d.hunks.flatMap((h) => h.lines.map((l) => l.type));
  assert.ok(kinds.includes("add") && kinds.includes("del") && kinds.includes("context"));
  const del = d.hunks.flatMap((h) => h.lines).find((l) => l.type === "del");
  assert.equal(del.text, "line2");
  assert.equal(del.oldLine, 2);
  const add = d.hunks.flatMap((h) => h.lines).find((l) => l.type === "add" && l.text === "line6");
  assert.equal(add.newLine, 6);
});

test("pure deletion and pure insertion", () => {
  const del = diffLines("a\nb\nc", "a\nc");
  assert.equal(del.removed, 1);
  assert.equal(del.added, 0);
  const ins = diffLines("a\nc", "a\nb\nc");
  assert.equal(ins.added, 1);
  assert.equal(ins.removed, 0);
});

test("empty-to-content and content-to-empty", () => {
  const fromEmpty = buildFileChangeDiff("", "hello");
  assert.equal(fromEmpty.added, 1);
  const toEmpty = buildFileChangeDiff("hello", "");
  assert.equal(toEmpty.removed, 1);
});
