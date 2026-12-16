// Pure reducer folding both agent event channels (run-stream tool frames
// and project SSE bus events) into UI-ready state: execution plan,
// activity timeline, changed files with diffs, and test results.
// Deduplication: bus events by id, tool activities by callID — the Kilo
// route publishes the same tool lifecycle to both channels on purpose so
// other tabs stay in sync, and this reducer collapses them into one entry.

import type { FileDiff } from "./diff";

export interface PlanStep {
  content: string;
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
}

export interface ActivityEntry {
  id: string;
  callId?: string;
  type: string;
  title: string;
  status: "running" | "completed" | "failed" | "pending";
  path?: string;
  sessionId?: string;
  durationMs?: number;
  /** Real captured tool output (e.g. bash stdout/stderr), when the engine sent it. */
  output?: string;
  /** Wall-clock time (epoch ms) the event was applied — real receipt time. */
  at?: number;
}

export interface ChangedFile {
  path: string;
  action: string;
  added?: number;
  removed?: number;
  diff: FileDiff | null;
  sessionId?: string;
}

export interface TestResult {
  id: string;
  script: string | null;
  ok: boolean;
  skipped: boolean;
  exitCode?: number;
  tail?: string;
}

export interface AgentActivityState {
  plan: PlanStep[];
  activities: ActivityEntry[];
  changedFiles: ChangedFile[];
  tests: TestResult[];
  activeSessionId: string | null;
  activePath: string | null;
  seenIds: string[];
}

export function createAgentActivityState(): AgentActivityState {
  return { plan: [], activities: [], changedFiles: [], tests: [], activeSessionId: null, activePath: null, seenIds: [] };
}

const PLAN_STATUSES = new Set(["pending", "in_progress", "completed", "failed", "skipped"]);

function normalizeSteps(raw: unknown): PlanStep[] | null {
  if (!Array.isArray(raw)) return null;
  const steps = raw
    .filter((s: any) => s && typeof s.content === "string")
    .slice(0, 20)
    .map((s: any) => ({
      content: String(s.content).slice(0, 200),
      status: (PLAN_STATUSES.has(String(s.status)) ? String(s.status) : "pending") as PlanStep["status"],
    }));
  return steps.length ? steps : null;
}

function statusOf(raw: unknown): ActivityEntry["status"] {
  const s = String(raw ?? "").toUpperCase();
  if (s === "IN_PROGRESS" || s === "RUNNING") return "running";
  if (s === "FAILED" || s === "ERROR") return "failed";
  if (s === "PENDING") return "pending";
  return "completed";
}

type AnyEvent = Record<string, any>;

export function applyActivityEvent(state: AgentActivityState, ev: AnyEvent): AgentActivityState {
  if (!ev || typeof ev !== "object") return state;

  // --- Run-stream tool frame ---------------------------------------------
  if (ev.type === "tool") {
    const sessionId: string | undefined = ev.sessionId;
    if (state.activeSessionId && sessionId && sessionId !== state.activeSessionId) return state;
    let next: AgentActivityState = { ...state, activeSessionId: sessionId ?? state.activeSessionId };
    if (Array.isArray(ev.todos) && ev.todos.length) {
      const steps = normalizeSteps(ev.todos);
      if (steps) next = { ...next, plan: steps };
    }
    const status = statusOf(ev.status);
    const title = String(ev.target || ev.name || "Tool");
    const callId: string | undefined = ev.callID || ev.callId;
    const activities = next.activities.slice();
    const idx = callId ? activities.findIndex((a) => a.callId === callId) : -1;
    const entry: ActivityEntry = {
      id: callId || `tool-${activities.length}`,
      callId,
      type: String(ev.name || "TOOL"),
      title,
      status,
      path: ev.path,
      sessionId,
      durationMs: typeof ev.durationMs === "number" ? ev.durationMs : undefined,
      output: typeof ev.output === "string" && ev.output ? ev.output.slice(0, 4000) : undefined,
      at: Date.now(),
    };
    if (idx >= 0) {
      const merged: ActivityEntry = { ...activities[idx], ...entry, title: entry.title || activities[idx].title };
      // Never erase captured output/duration with a later bare frame.
      if (entry.output === undefined) merged.output = activities[idx].output;
      if (entry.durationMs === undefined) merged.durationMs = activities[idx].durationMs;
      activities[idx] = merged;
    } else {
      activities.push(entry);
    }
    return {
      ...next,
      activities: activities.slice(-60),
      activePath: ev.path || next.activePath,
    };
  }

  // --- Bus events ---------------------------------------------------------
  const isBus = typeof ev.id === "string" && typeof ev.type === "string";
  if (!isBus) return state;
  if (state.seenIds.includes(ev.id)) return state;
  const seenIds = [...state.seenIds.slice(-199), ev.id];

  const payload: AnyEvent = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
  const sessionId: string | undefined = typeof ev.sessionId === "string" ? ev.sessionId : undefined;
  const scoped = !state.activeSessionId || !sessionId || sessionId === state.activeSessionId;

  // FILE_CHANGED is project truth and applies regardless of session.
  if (ev.type === "FILE_CHANGED" && typeof payload.path === "string") {
    const diff = (payload.diff as FileDiff) || null;
    const changed: ChangedFile = {
      path: payload.path,
      action: String(payload.action || "updated"),
      added: diff?.added,
      removed: diff?.removed,
      diff,
      sessionId,
    };
    const idx = state.changedFiles.findIndex((f) => f.path === changed.path);
    const changedFiles = state.changedFiles.slice();
    if (idx >= 0) changedFiles[idx] = changed;
    else changedFiles.push(changed);
    return { ...state, seenIds, changedFiles, activePath: payload.path, activeSessionId: sessionId ?? state.activeSessionId };
  }

  if (!scoped) return { ...state, seenIds };

  if (ev.type === "PLAN_UPDATED") {
    const steps = normalizeSteps(payload.steps);
    return steps ? { ...state, seenIds, plan: steps, activeSessionId: sessionId ?? state.activeSessionId } : { ...state, seenIds };
  }

  if (ev.type === "TESTING" || ev.type === "TESTS_COMPLETED") {
    const status = statusOf(ev.status);
    const skipped = Boolean(payload.skipped);
    const result: TestResult = {
      id: ev.id,
      script: typeof payload.script === "string" ? payload.script : null,
      ok: status === "completed" && !skipped,
      skipped,
      exitCode: typeof payload.exitCode === "number" ? payload.exitCode : undefined,
      tail: typeof payload.tail === "string" ? payload.tail : undefined,
    };
    // Only record terminal results, not the IN_PROGRESS start event.
    const tests = status === "running" ? state.tests : [...state.tests, result].slice(-10);
    return {
      ...state,
      seenIds,
      tests,
      activeSessionId: sessionId ?? state.activeSessionId,
      activities: upsertActivity(state.activities, {
        id: ev.id,
        type: "TESTING",
        title: String(ev.title || "Running checks"),
        status,
        sessionId,
        durationMs: typeof ev.durationMs === "number" ? ev.durationMs : undefined,
        at: Date.now(),
      }),
    };
  }

  // Generic activity (tool lifecycle published by kilo/run, gateway emits).
  const callId = typeof payload.callID === "string" ? payload.callID : typeof payload.callId === "string" ? payload.callId : undefined;
  if (typeof ev.title === "string" && ev.title) {
    const steps = normalizeSteps(payload.steps);
    return {
      ...state,
      seenIds,
      plan: steps && ev.type === "PLAN_UPDATED" ? steps : state.plan,
      activeSessionId: sessionId ?? state.activeSessionId,
      activePath: typeof ev.path === "string" ? ev.path : typeof payload.path === "string" ? payload.path : state.activePath,
      activities: upsertActivity(state.activities, {
        id: callId || ev.id,
        callId,
        type: String(ev.type),
        title: ev.title,
        status: statusOf(ev.status),
        path: typeof ev.path === "string" ? ev.path : typeof payload.path === "string" ? payload.path : undefined,
        sessionId,
        durationMs: typeof ev.durationMs === "number" ? ev.durationMs : undefined,
        output: typeof payload.output === "string" && payload.output ? String(payload.output).slice(0, 4000) : undefined,
        at: Date.now(),
      }),
    };
  }

  return { ...state, seenIds };
}

function upsertActivity(activities: ActivityEntry[], entry: ActivityEntry): ActivityEntry[] {
  const next = activities.slice();
  const idx = entry.callId ? next.findIndex((a) => a.callId === entry.callId) : next.findIndex((a) => a.id === entry.id);
  if (idx >= 0) {
    const merged: ActivityEntry = { ...next[idx], ...entry, title: entry.title || next[idx].title };
    // A duplicate frame from the other channel may arrive without
    // output/duration — never erase what was already captured.
    if (entry.output === undefined) merged.output = next[idx].output;
    if (entry.durationMs === undefined) merged.durationMs = next[idx].durationMs;
    next[idx] = merged;
    return next;
  }
  next.push(entry);
  return next.slice(-60);
}

export function planProgress(plan: PlanStep[]): { done: number; total: number } {
  return {
    done: plan.filter((s) => s.status === "completed" || s.status === "skipped").length,
    total: plan.length,
  };
}
