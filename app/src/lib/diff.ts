// Pure line-based diff for file-change payloads: stats plus capped hunks
// so editors can show changed lines and before/after comparisons without
// re-fetching old content (which no longer exists once overwritten).

export interface DiffLine {
  type: "context" | "add" | "del";
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface FileDiff {
  added: number;
  removed: number;
  unchanged: number;
  hunks: DiffHunk[];
  truncated: boolean;
}

const MAX_DIFF_LINES = 2000;
const MAX_HUNKS = 30;
const MAX_HUNK_LINES = 60;
const CONTEXT_LINES = 2;

export function countLines(text: string): number {
  if (!text) return 0;
  return text.split("\n").length;
}

/**
 * Compute a line diff between old and new text. Returns null when inputs
 * are identical or too large for an exact LCS diff (stats are still
 * returned by buildFileChangeDiff in that case via the fallback path).
 */
export function diffLines(oldText: string, newText: string): FileDiff | null {
  if (oldText === newText) return null;
  const oldLines = oldText ? oldText.split("\n") : [];
  const newLines = newText ? newText.split("\n") : [];
  if (oldLines.length > MAX_DIFF_LINES || newLines.length > MAX_DIFF_LINES) return null;

  const n = oldLines.length;
  const m = newLines.length;
  // LCS lengths table (m+1) x (n+1) — bounded by MAX_DIFF_LINES guard above.
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = newLines[i] === oldLines[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  while (i < m || j < n) {
    if (i < m && j < n && newLines[i] === oldLines[j]) {
      ops.push({ type: "context", text: newLines[i], oldLine: j + 1, newLine: i + 1 });
      unchanged++;
      i++;
      j++;
    } else if (j < n && (i >= m || dp[i][j + 1] >= dp[i + 1][j])) {
      ops.push({ type: "del", text: oldLines[j], oldLine: j + 1 });
      removed++;
      j++;
    } else if (i < m) {
      ops.push({ type: "add", text: newLines[i], newLine: i + 1 });
      added++;
      i++;
    }
  }

  // Group into hunks with CONTEXT_LINES of surrounding context.
  const hunks: DiffHunk[] = [];
  let truncated = false;
  let k = 0;
  while (k < ops.length) {
    if (ops[k].type === "context") { k++; continue; }
    const start = Math.max(0, k - CONTEXT_LINES);
    let end = k;
    let lastChange = k;
    while (end < ops.length) {
      if (ops[end].type !== "context") lastChange = end;
      else if (end - lastChange > CONTEXT_LINES * 2) break;
      end++;
    }
    const sliceEnd = Math.min(ops.length, lastChange + CONTEXT_LINES + 1);
    const slice = ops.slice(start, sliceEnd);
    const first = slice[0];
    const oldStart = first.oldLine ?? (first.newLine !== undefined ? Math.max(1, first.newLine - 0) : 1);
    const newStart = first.newLine ?? oldStart;
    const hunkLines = slice.slice(0, MAX_HUNK_LINES);
    if (slice.length > MAX_HUNK_LINES) truncated = true;
    const hunkOps = ops.slice(start, sliceEnd);
    hunks.push({
      oldStart,
      oldLines: hunkOps.filter((o) => o.type !== "add").length,
      newStart,
      newLines: hunkOps.filter((o) => o.type !== "del").length,
      lines: hunkLines,
    });
    if (hunks.length >= MAX_HUNKS) { truncated = true; break; }
    k = sliceEnd;
  }

  return { added, removed, unchanged, hunks, truncated };
}

/**
 * Diff payload for a file change. For creations: added-line stats only.
 * For oversized files: stats estimated from line counts of common prefix
 * (honest fallback — hunks omitted, flagged truncated).
 */
export function buildFileChangeDiff(oldContent: string | null, newContent: string): FileDiff | null {
  if (oldContent === null) {
    return { added: countLines(newContent), removed: 0, unchanged: 0, hunks: [], truncated: false };
  }
  const exact = diffLines(oldContent, newContent);
  if (exact) return exact;
  if (oldContent === newContent) return null;
  // Too large for LCS: line-count delta approximation.
  const added = Math.max(0, countLines(newContent) - countLines(oldContent));
  const removed = Math.max(0, countLines(oldContent) - countLines(newContent));
  return { added, removed, unchanged: 0, hunks: [], truncated: true };
}
