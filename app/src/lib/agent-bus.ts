// In-memory pub/sub for real-time agent activity and file-change events.
// Events are also persisted as AIActivity records where applicable, so a
// client that disconnects can resync via REST (GET /api/projects/[id]/ai)
// and then resume the live stream here. Multi-instance production should
// back this with Redis pub/sub (see DEPLOYMENT.md).
//
// State lives on globalThis so it survives dev-mode module reloads and is
// shared by every route that publishes/subscribes within this process.

export interface AgentStreamEvent {
  id: string;
  projectId: string;
  seq?: number;
  sessionId?: string;
  type: string; // ANALYZING | READING_FILES | CREATING_CODE | EDITING_CODE | RUNNING_COMMANDS | TESTING | COMPLETED | FAILED | FILE_CHANGED | PLAN_UPDATED | TESTS_*
  title: string;
  description?: string;
  status: string; // PENDING | IN_PROGRESS | COMPLETED | FAILED
  path?: string;
  durationMs?: number;
  payload?: Record<string, unknown>;
  createdAt: string;
}

type Listener = (event: AgentStreamEvent) => void;

interface BusState {
  subscribers: Map<string, Set<Listener>>;
  history: Map<string, AgentStreamEvent[]>;
  seqByProject: Map<string, number>;
}

const g = globalThis as unknown as { __mimoxAgentBus?: BusState };
const state: BusState = (g.__mimoxAgentBus ??= {
  subscribers: new Map(),
  history: new Map(),
  seqByProject: new Map(),
});

const MAX_HISTORY = 500;

export function nextSeq(projectId: string): number {
  const next = (state.seqByProject.get(projectId) ?? 0) + 1;
  state.seqByProject.set(projectId, next);
  return next;
}

export function publishAgentEvent(event: AgentStreamEvent) {
  if (typeof event.seq !== "number") event.seq = nextSeq(event.projectId);
  const list = state.history.get(event.projectId) || [];
  list.push(event);
  if (list.length > MAX_HISTORY) list.splice(0, list.length - MAX_HISTORY);
  state.history.set(event.projectId, list);

  const subs = state.subscribers.get(event.projectId);
  if (subs) for (const fn of subs) fn(event);
}

export interface FileChangeInput {
  path: string;
  action: "created" | "updated" | "deleted" | "renamed";
  content?: string | null;
  oldPath?: string;
  origin?: "agent" | "user" | "watcher" | "system";
  sessionId?: string;
  diff?: unknown;
}

export interface ActivityInput {
  type: string;
  title: string;
  status?: string;
  path?: string;
  sessionId?: string;
  durationMs?: number;
  description?: string;
  payload?: Record<string, unknown>;
}

/** Publish one structured activity event (tool lifecycle, plan, tests…). */
export function publishActivity(projectId: string, input: ActivityInput): AgentStreamEvent {
  const event: AgentStreamEvent = {
    id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    projectId,
    seq: nextSeq(projectId),
    sessionId: input.sessionId,
    type: input.type,
    title: input.title,
    description: input.description,
    status: input.status ?? "COMPLETED",
    path: input.path,
    durationMs: input.durationMs,
    payload: input.payload,
    createdAt: new Date().toISOString(),
  };
  publishAgentEvent(event);
  return event;
}

export function publishFileChange(projectId: string, change: FileChangeInput): AgentStreamEvent {
  const payload: Record<string, unknown> = {
    path: change.path,
    action: change.action,
    origin: change.origin ?? "system",
  };
  if (typeof change.content === "string") {
    payload.content = change.content;
    payload.size = change.content.length;
  }
  if (change.oldPath) payload.oldPath = change.oldPath;
  if (change.diff !== undefined) payload.diff = change.diff;
  const event: AgentStreamEvent = {
    id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    projectId,
    seq: nextSeq(projectId),
    sessionId: change.sessionId,
    type: "FILE_CHANGED",
    title: `File ${change.action}: ${change.path}`,
    status: "COMPLETED",
    path: change.path,
    payload,
    createdAt: new Date().toISOString(),
  };
  publishAgentEvent(event);
  return event;
}

export function subscribeAgentEvents(projectId: string, listener: Listener): () => void {
  const set = state.subscribers.get(projectId) || new Set<Listener>();
  set.add(listener);
  state.subscribers.set(projectId, set);
  return () => {
    set.delete(listener);
    if (set.size === 0) state.subscribers.delete(projectId);
  };
}

export function replayAgentEvents(projectId: string, afterSeq = 0): AgentStreamEvent[] {
  const all = state.history.get(projectId) || [];
  return afterSeq > 0 ? all.filter((e) => (e.seq ?? 0) > afterSeq) : [...all];
}

/**
 * Resolve the replay cursor for an SSE connection. Browsers resend the
 * last seen SSE `id:` as the `Last-Event-ID` header on auto-reconnect;
 * our events route also accepts an explicit `?afterSeq=` (used by tests
 * and manual reconnects). The explicit query wins when both are present.
 * Pure + clamped so it is unit-testable and safe on garbage input.
 */
export function resolveAfterSeq(input: { lastEventId?: string | null; queryAfterSeq?: string | null }): number {
  const fromQuery = Number(input.queryAfterSeq ?? "");
  if (Number.isFinite(fromQuery) && fromQuery > 0) return Math.floor(fromQuery);
  const fromHeader = Number(input.lastEventId ?? "");
  if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.floor(fromHeader);
  return 0;
}

/** Format one bus event as an SSE frame carrying its seq as the event id,
 *  so browsers track it for Last-Event-ID reconnect replay. */
export function formatSseEvent(event: AgentStreamEvent): string {
  const idLine = typeof event.seq === "number" ? `id: ${event.seq}\n` : "";
  return `${idLine}data: ${JSON.stringify(event)}\n\n`;
}
