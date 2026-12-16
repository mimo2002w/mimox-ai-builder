export type AgentChatMessage = {
  role: "user" | "assistant";
  content: string;
  kind?: "text" | "tool" | "done";
  toolName?: string;
  toolStatus?: "running" | "completed" | "error";
  callId?: string;
};

export type AgentStreamEvent = {
  type?: string;
  content?: string;
  name?: string;
  target?: string;
  message?: string;
  callID?: string;
  status?: string;
  path?: string;
  sessionId?: string;
  durationMs?: number;
  /** Real tool output captured by the engine (e.g. bash stdout/stderr). */
  output?: string;
  todos?: Array<{ content: string; status: string }>;
  payload?: Record<string, unknown>;
};

const TOOL_VERBS: Record<string, string> = {
  read: "Read",
  write: "Wrote",
  edit: "Edited",
  bash: "Ran",
  grep: "Searched",
  glob: "Found",
  todowrite: "Todo",
  task: "Task",
  webfetch: "Fetched",
  question: "Asked",
};

/**
 * Folds one normalized agent stream event into the chat messages.
 * Raw Kilo global events (session.*, server.*, indexing.*, sync, ...)
 * never reach here — the server filters them — and unknown event types
 * are ignored defensively so they can never render as raw JSON again.
 *
 * Tool events carry a lifecycle: a "running" event opens a live step
 * (spinner) and the matching "completed" event updates that same step
 * in place (check) instead of appending a duplicate line.
 */
export function applyAgentEvent(messages: AgentChatMessage[], ev: AgentStreamEvent): AgentChatMessage[] {
  if (!ev || typeof ev.type !== "string") return messages;

  switch (ev.type) {
    case "delta": {
      const text = ev.content ?? "";
      if (!text) return messages;
      const last = messages[messages.length - 1];
      if (last?.role === "assistant" && last.kind === undefined) {
        return [...messages.slice(0, -1), { ...last, content: last.content + text }];
      }
      return [...messages, { role: "assistant", content: text }];
    }
    case "message": {
      const text = ev.content ?? "";
      if (!text) return messages;
      const last = messages[messages.length - 1];
      if (last?.role === "assistant" && last.kind === undefined && (!last.content || text.startsWith(last.content))) {
        return [...messages.slice(0, -1), { ...last, content: text }];
      }
      return [...messages, { role: "assistant", content: text }];
    }
    case "tool": {
      const verb = TOOL_VERBS[ev.name ?? ""] ?? ev.name ?? "Tool";
      const content = ev.target ? `${verb} ${ev.target}` : verb;
      const status = ev.status === "error" ? "error" : ev.status === "running" ? "running" : "completed";
      if (ev.callID) {
        for (let i = messages.length - 1; i >= 0; i--) {
          if (messages[i].callId === ev.callID) {
            const next = messages.slice();
            next[i] = { ...next[i], content, toolName: ev.name, toolStatus: status };
            return next;
          }
        }
      } else {
        const last = messages[messages.length - 1];
        if (last?.kind === "tool" && last.content === content && last.toolStatus !== "running") return messages;
      }
      return [...messages, { role: "assistant", content, kind: "tool", toolName: ev.name, toolStatus: status, callId: ev.callID }];
    }
    case "completed": {
      const last = messages[messages.length - 1];
      if (last?.kind === "done") return messages;
      return [...messages, { role: "assistant", content: "Done — task executed successfully.", kind: "done" }];
    }
    case "error":
      return [...messages, { role: "assistant", content: `Error: ${ev.message ?? "Unknown error"}` }];
    default:
      return messages;
  }
}

/**
 * Folds one Gateway-engine stream frame (POST /ai/generate?stream=1) into
 * chat messages. Those frames are project-bus shaped
 * ({type:"ANALYZING"|"SEARCHING"|..., title, ...} plus terminal
 * {type:"done", summary} / {type:"error", message}) — the activity
 * reducer renders the timeline from them; this converter only surfaces
 * the final summary / error as chat text. Used by the workspace/studio
 * fallback when the Kilo server engine is unavailable.
 */
export function applyAgentBusFrame(messages: AgentChatMessage[], ev: AgentStreamEvent): AgentChatMessage[] {
  if (!ev || typeof ev.type !== "string") return messages;
  if (ev.type === "done") {
    const raw = (ev as unknown as { summary?: unknown }).summary ?? ev.payload?.summary;
    const summary = typeof raw === "string" ? raw : "";
    const withSummary = summary ? [...messages, { role: "assistant" as const, content: summary }] : messages;
    if (messages.some((m) => m.kind === "done")) return withSummary;
    return applyAgentEvent(withSummary, { type: "completed" });
  }
  if (ev.type === "error") {
    return applyAgentEvent(messages, { type: "error", message: ev.message });
  }
  return messages;
}
