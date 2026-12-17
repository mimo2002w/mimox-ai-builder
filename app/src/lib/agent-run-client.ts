// Client-side agent run streaming with engine fallback.
//
// Primary engine: POST /kilo/run (Kilo server, live tool/text/file frames).
// If that engine is unavailable on the deployment (binary missing, server
// failed to start) the run would otherwise die instantly with an error
// frame and no work done. In that case — and only when no real frame
// (delta/tool/file) has been seen yet, so nothing is ever run twice — we
// transparently fall back to the Gateway engine
// (POST /ai/generate?stream=1), whose frames are project-bus shaped.
// The page's frame handler already folds both shapes (run-stream frames
// via applyAgentEvent, bus frames via applyActivityEvent /
// applyAgentBusFrame), so callers just render whatever arrives.

export interface AgentRunResult {
  engine: "kilo" | "gateway";
  frames: number;
}

type Frame = { type?: string; [key: string]: unknown };

async function readFrames(
  res: Response,
  signal: AbortSignal,
  onFrame: (ev: Frame) => void,
  isRealFrame: (ev: Frame) => boolean,
  suppressEarlyError: boolean,
): Promise<{ frames: number; sawReal: boolean; failedEarly: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) return { frames: 0, sawReal: false, failedEarly: true };
  const dec = new TextDecoder();
  let buf = "";
  let frames = 0;
  let sawReal = false;
  let failedEarly = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n\n");
      buf = lines.pop() || "";
      for (const l of lines) {
        if (!l.startsWith("data: ")) continue;
        let ev: Frame;
        try {
          ev = JSON.parse(l.slice(6));
        } catch {
          continue;
        }
        frames++;
        if (isRealFrame(ev)) sawReal = true;
        if (ev.type === "error" && !sawReal && suppressEarlyError) {
          // Early engine failure: suppress the error frame — the caller
          // falls back to Gateway next and explains the switch there.
          failedEarly = true;
          try { await reader.cancel(); } catch {}
          return { frames, sawReal, failedEarly };
        }
        onFrame(ev);
      }
    }
  } catch (e) {
    if (signal.aborted) throw e;
    if (!sawReal) failedEarly = true;
    else throw e;
  }
  return { frames, sawReal, failedEarly };
}

export async function streamAgentRun(opts: {
  projectId: string;
  prompt: string;
  conversationId?: string;
  model?: string;
  signal: AbortSignal;
  onFrame: (ev: Frame) => void;
}): Promise<AgentRunResult> {
  const { projectId, prompt, signal, onFrame } = opts;
  const isReal = (ev: Frame) => ev.type === "delta" || ev.type === "message" || ev.type === "tool" || ev.type === "file" || ev.type === "completed";

  let kiloFrames = 0;
  try {
    const res = await fetch(`/api/projects/${projectId}/kilo/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, model: opts.model, ...(opts.conversationId ? { conversationId: opts.conversationId } : {}) }),
      signal,
    });
    if (!res.ok) throw new Error(`kilo/run failed (${res.status})`);
    const r = await readFrames(res, signal, onFrame, isReal, true);
    kiloFrames = r.frames;
    if (!r.failedEarly) return { engine: "kilo", frames: kiloFrames };
    // Engine failed before producing any real work — fall through to Gateway.
  } catch (e) {
    if (signal.aborted) throw e;
    if (kiloFrames > 0) throw e; // work already streamed; never double-run
  }

  onFrame({ type: "tool", name: "gateway", target: "Kilo engine unavailable — switched to Kilo Gateway", status: "completed" });

  const res = await fetch(`/api/projects/${projectId}/ai/generate?stream=1`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, model: opts.model, ...(opts.conversationId ? { conversationId: opts.conversationId } : {}) }),
    signal,
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    if (res.status === 401) {
      throw new Error(detail?.error || "Session expired (401) — please reload and sign in again.");
    }
    throw new Error(detail?.error || `Agent engine request failed (${res.status}). The platform server may be down or another app took its port — reload the page, and if it persists restart MIMOX.`);
  }
  const r = await readFrames(res, signal, onFrame, () => false, false);
  return { engine: "gateway", frames: kiloFrames + r.frames };
}
