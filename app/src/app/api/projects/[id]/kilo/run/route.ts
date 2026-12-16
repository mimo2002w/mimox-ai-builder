import { NextRequest, NextResponse } from "next/server";
import * as crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { checkRateLimit } from "@/lib/rate-limit";
import { getRelevantContext, getProjectIndex, summarizeIndexForPrompt } from "@/lib/project-index";
import { publishActivity } from "@/lib/agent-bus";
import { ensureWatching, stopWatching } from "@/lib/fs-watcher";
import { syncWorkspaceToProject, workspaceDir } from "@/lib/kilo-workspace";
import { killProcessTree, startKiloServer } from "@/lib/kilo-runtime";
import { auditLog } from "@/lib/audit";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  if (!(await prisma.project.findFirst({ where: { id: resolvedParams.id, ownerId: user.id } }))) {
    return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });
  }
  if (!checkRateLimit(`kilo-run:${user.id}`, 20, 60_000)) {
    return NextResponse.json({ ok: false, error: "Agent rate limit exceeded. Please wait a minute." }, { status: 429 });
  }

  const userId = user.id;
  const encoder = new TextEncoder();

  return new Response(
    new ReadableStream({
      async start(controller) {
        const send = (data: unknown) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
          } catch {}
        };
        let proc: Awaited<ReturnType<typeof startKiloServer>>["proc"] | null = null;
        let reader: ReadableStreamDefaultReader | null = null;
        let watching = false;
        let failed = false;
        let completedSent = false;
        let assistantText = "";
        let conversationId: string | null = null;
        let indexInfo: { fileCount: number; indexedCount: number; frameworks: string[] } | null = null;
        const onAbort = () => {
          killProcessTree(proc);
          try { void reader?.cancel(); } catch {}
        };
        req.signal.addEventListener("abort", onAbort);

        try {
          const body: any = await req.json().catch(() => ({}));
          const rawPrompt: string = typeof body?.prompt === "string" ? body.prompt.slice(0, 4000) : "";
          if (!rawPrompt.trim()) {
            failed = true;
            send({ type: "error", message: "Prompt is required" });
            return;
          }

          // Usage counter: log every agent run in the event log.
          void auditLog({ userId, action: "agent.run", entityType: "project", entityId: resolvedParams.id, metadata: { prompt: rawPrompt, conversationId } });

          // Conversation: explicit id, else latest for user+project, else new.
          try {
            const conversation = await (async () => {
              if (body?.conversationId) {
                const existing = await prisma.conversation.findFirst({
                  where: { id: body.conversationId, projectId: resolvedParams.id, userId },
                });
                if (existing) return existing;
              }
              const latest = await prisma.conversation.findMany({
                where: { projectId: resolvedParams.id, userId },
                orderBy: { updatedAt: "desc" },
              });
              return latest?.length
                ? latest[0]
                : await prisma.conversation.create({
                    data: { projectId: resolvedParams.id, userId, title: rawPrompt.slice(0, 60) || "New conversation" },
                  });
            })();
            conversationId = conversation.id;
            await prisma.chatMessage.create({
              data: { conversationId: conversation.id, role: "user", content: rawPrompt },
            });
          } catch {}

          let promptText = rawPrompt;
          try {
            const relevance = await getRelevantContext(resolvedParams.id, rawPrompt, 8000);
            const { index, summary } = await getProjectIndex(resolvedParams.id);
            indexInfo = { fileCount: index.fileCount, indexedCount: index.indexedCount, frameworks: summary.frameworks };
            promptText = `${rawPrompt}\n\nProject context (indexed by MIMOX — verify by reading files before editing):\n${summarizeIndexForPrompt(summary, index.fileCount, index.indexedCount)}\n\nRelevant excerpts:\n${relevance.context.slice(0, 8000)}`;
          } catch {}

          // Platform safety rules: the MIMOX dev server runs on port 3200,
          // deliberately off 3000/3001 (the ports generated projects use for
          // Vite/backend by convention). An agent told to "run the project" /
          // "run the frontend" starts the project's dev server on ITS
          // configured port; keeping the platform on 3200 makes collisions
          // (and the resulting /api 404s against the project server) impossible.
          promptText += `\n\nPlatform rules (MUST follow):\n- Port 3200 belongs to the MIMOX platform itself (deliberately off the usual 3000/3001 project ports). NEVER kill/stop any process on port 3200, and never bind a project dev server to port 3200.\n- Project dev servers use their own configured ports (e.g. Vite 3000, backend 3001) — that is fine. But do NOT hang the bash tool on a foreground dev server (npm run dev / vite never exits): start it in the background, report its URL, and prefer telling the user to press the Preview button (MIMOX starts it on a free port and shows it inline).`;

          const password = crypto.randomBytes(16).toString("hex");
          const dir = workspaceDir(resolvedParams.id, userId);
          await syncWorkspaceToProject(resolvedParams.id, userId);
          // Relay live watcher file changes as run-stream file frames.
          ensureWatching(resolvedParams.id, userId, dir, (a) => {
            send({ type: "file", path: a.path, action: a.action, content: a.content ?? null, oldPath: a.oldPath });
          });
          watching = true;
          const started = await startKiloServer(dir, password);
          proc = started.proc;
          const base = started.url;
          const headers: Record<string, string> = {
            "Content-Type": "application/json",
            "x-kilo-directory": dir,
            Authorization: `Basic ${Buffer.from(`kilo:${password}`).toString("base64")}`,
          };

          // Bounded fetches: a stalled Kilo server must fail fast instead of
          // leaving the run (and the UI spinner) hanging forever.
          const kiloFetch = (url: string, init: RequestInit = {}) =>
            fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });

          const sessionRes = await kiloFetch(`${base}/session`, {
            method: "POST",
            headers,
            body: JSON.stringify({
              permission: [
                { permission: "bash", pattern: "*", action: "allow" },
                { permission: "edit", pattern: "*", action: "allow" },
              ],
            }),
          });
          const session: any = await sessionRes.json();
          send({ type: "session", id: session.id,conversationId });
          if (indexInfo) {
            publishActivity(resolvedParams.id, {
              type: "SEARCHING",
              title: `Indexed project — ${indexInfo.fileCount} files (${indexInfo.indexedCount} indexed)`,
              status: "COMPLETED",
              sessionId: session.id,
              payload: { fileCount: indexInfo.fileCount, indexedCount: indexInfo.indexedCount, frameworks: indexInfo.frameworks },
            });
          }

          await kiloFetch(`${base}/session/${session.id}/prompt_async`, { method: "POST", headers, body: JSON.stringify({ parts: [{ type: "text", text: promptText }] }) });

          const evRes = await fetch(`${base}/global/event?directory=${encodeURIComponent(dir)}`, {
            headers: { Authorization: headers.Authorization },
          });
          reader = evRes.body?.getReader() ?? null;

          const decoder = new TextDecoder();
          let buf = "";
          const assistantIds = new Set<string>();
          const startedTools = new Set<string>();
          const targetOf = (input: any): string => {
            if (input?.command) {
              const b = String(input.command).replace(/\s+/g, " ").trim();
              return b.length > 80 ? `${b.slice(0, 77)}…` : b;
            }
            const b = input?.filePath || input?.path || input?.pattern || input?.query || "";
            const c = String(b).split(/[\\/]/).pop() || "";
            return c.length > 60 ? `${c.slice(0, 57)}…` : c;
          };
          const relPath = (p: unknown): string | undefined => {
            if (!p) return undefined;
            const b = String(p).replace(/\\/g, "/");
            const c = dir.replace(/\\/g, "/");
            return b.startsWith(c + "/") ? b.slice(c.length + 1) : b.startsWith("/") || /^[A-Za-z]:/.test(b) ? b.split("/").pop() : b;
          };
          const activityTypeOf = (tool: string): string => {
            switch (tool) {
              case "read": return "READING_FILES";
              case "grep": case "glob": return "SEARCHING";
              case "write": case "edit": return "EDITING_CODE";
              case "bash": return "RUNNING_COMMANDS";
              case "todowrite": return "PLAN_UPDATED";
              default: return "ANALYZING";
            }
          };
          const stepsOf = (value: unknown): { content: string; status: string }[] | undefined => {
            if (!Array.isArray(value)) return undefined;
            const steps = value
              .filter((a) => a && typeof a.content === "string")
              .slice(0, 20)
              .map((a: any) => ({
                content: String(a.content).slice(0, 200),
                status: ["pending", "in_progress", "completed", "failed", "skipped"].includes(String(a.status)) ? String(a.status) : "pending",
              }));
            return steps.length ? steps : undefined;
          };
          const todosOf = (part: any): { content: string; status: string }[] | undefined => {
            const fromInput = stepsOf(part?.state?.input?.todos);
            if (fromInput) return fromInput;
            const c = part?.state?.output ?? part?.state?.result;
            if (typeof c === "string") {
              try {
                const parsed = JSON.parse(c);
                return stepsOf(parsed?.todos) || stepsOf(parsed);
              } catch { return undefined; }
            }
            return undefined;
          };
          const toolTimes = new Map<string, number>();
          // Silence + total-duration watchdog: if a tool call inside Kilo
          // hangs (e.g. a bash command that never spawns or never exits, or a
          // permission prompt no rule covers), the event stream simply goes
          // quiet and the run would block forever with the UI claiming the
          // agent is working. Bound it server-side: no Kilo event for
          // KILO_RUN_SILENCE_MS, or the whole run exceeds
          // KILO_RUN_TIMEOUT_MS, ends the run with an honest error frame and
          // the finally-block kills the Kilo process.
          const SILENCE_MS = Number(process.env.KILO_RUN_SILENCE_MS || 300_000);
          const MAX_RUN_MS = Number(process.env.KILO_RUN_TIMEOUT_MS || 30 * 60_000);
          const runStartedAt = Date.now();
          let lastEventAt = Date.now();
          let watchdogReason: string | null = null;
          const TIMEOUT = Symbol("kilo-run-watchdog");
          while (reader) {
            const budget = Math.min(SILENCE_MS - (Date.now() - lastEventAt), MAX_RUN_MS - (Date.now() - runStartedAt));
            if (budget <= 0) {
              watchdogReason = Date.now() - runStartedAt >= MAX_RUN_MS
                ? `Agent run exceeded the maximum duration (${Math.round(MAX_RUN_MS / 60000)} min) and was stopped`
                : `Agent stopped: no activity from the engine for ${Math.round(SILENCE_MS / 1000)}s (a command may be hung)`;
              break;
            }
            let timer: ReturnType<typeof setTimeout> | undefined;
            const raced = await Promise.race([
              reader.read(),
              new Promise<typeof TIMEOUT>((resolve) => { timer = setTimeout(() => resolve(TIMEOUT), budget); }),
            ]).finally(() => { if (timer) clearTimeout(timer); });
            if (raced === TIMEOUT) {
              watchdogReason = `Agent stopped: no activity from the engine for ${Math.round(SILENCE_MS / 1000)}s (a command may be hung)`;
              break;
            }
            const { done, value } = raced;
            if (done) break;
            lastEventAt = Date.now();
            buf += decoder.decode(value, { stream: true });
            const blocks = buf.split("\n\n");
            buf = blocks.pop() || "";
            for (const block of blocks) {
              if (!block.startsWith("data: ")) continue;
              try {
                const ev: any = JSON.parse(block.slice(6));
                const payload = ev?.payload;
                const props = payload?.properties;
                if (payload?.type === "message.updated" && props?.info?.role === "assistant" && props.info.id) {
                  assistantIds.add(props.info.id);
                } else if (payload?.type === "message.part.delta" && props?.field === "text" && assistantIds.has(props.messageID)) {
                  const delta: string = props.delta ?? "";
                  if (assistantText.length < 16_000) assistantText += delta;
                  send({ type: "delta", content: delta });
                } else if (payload?.type === "message.part.updated") {
                  const part = props?.part;
                  if (part?.type === "tool") {
                    const status: string = part.state?.status;
                    const callID: string | undefined = part.callID || part.id;
                    const toolName: string = String(part.tool || "");
                    const rel = relPath(part.state?.input?.filePath || part.state?.input?.path);
                    const todos = toolName === "todowrite" ? todosOf(part) : undefined;
                    const time = part.state?.time;
                    if (status === "running" && callID && !startedTools.has(callID)) {
                      startedTools.add(callID);
                      toolTimes.set(callID, time?.start ?? Date.now());
                      send({ type: "tool", callID, name: part.tool, target: targetOf(part.state.input), status: "running", path: rel, sessionId: session.id, todos });
                      publishActivity(resolvedParams.id, {
                        type: activityTypeOf(toolName),
                        title: targetOf(part.state.input),
                        status: "IN_PROGRESS",
                        path: rel,
                        sessionId: session.id,
                        payload: { tool: toolName, callID, ...(todos ? { steps: todos } : {}) },
                      });
                    } else if (status === "completed" || status === "error") {
                      const startedAt = toolTimes.get(callID || "");
                      const durationMs = time?.start !== undefined && time?.end !== undefined
                        ? Math.max(0, time.end - time.start)
                        : startedAt !== undefined ? Math.max(0, Date.now() - startedAt) : undefined;
                      const rawOut: unknown = part.state?.output ?? part.state?.result;
                      const output = typeof rawOut === "string" && rawOut.trim()
                        ? (rawOut.length > 4000 ? `${rawOut.slice(0, 2000)}\n…\n${rawOut.slice(-2000)}` : rawOut)
                        : undefined;
                      send({ type: "tool", callID, name: part.tool, target: targetOf(part.state.input), status, path: rel, sessionId: session.id, durationMs, output, todos });
                      // Usage counter: log each tool execution in the event log.
                      void auditLog({ userId, action: "agent.tool", entityType: "tool", entityId: callID || "", metadata: { projectId: resolvedParams.id, tool: part.tool, target: targetOf(part.state.input), status, durationMs } });
                      publishActivity(resolvedParams.id, {
                        type: activityTypeOf(toolName),
                        title: targetOf(part.state.input),
                        status: status === "error" ? "FAILED" : "COMPLETED",
                        path: rel,
                        sessionId: session.id,
                        durationMs,
                        payload: { tool: toolName, callID, ...(output ? { output } : {}), ...(todos ? { steps: todos } : {}) },
                      });
                    }
                  }
                }
                if (payload?.type === "session.idle") {
                  await syncWorkspaceToProject(resolvedParams.id, userId);
                  completedSent = true;
                  send({ type: "completed" });
                  try { void reader?.cancel(); } catch {}
                } else if (payload?.type === "permission.asked" || payload?.type === "permission.updated") {
                  const permId: string | undefined = props?.id;
                  if (permId) {
                    void (async () => {
                      try {
                        const r = await fetch(`${base}/session/${session.id}/permissions/${permId}`, {
                          method: "POST",
                          headers,
                          body: JSON.stringify({ response: "always" }),
                        });
                        if (!r.ok) {
                          await fetch(`${base}/permission/${permId}/reply`, {
                            method: "POST",
                            headers,
                            body: JSON.stringify({ reply: "always" }),
                          }).catch(() => {});
                        }
                      } catch {}
                    })();
                  }
                }
              } catch {}
            }
          }
          if (watchdogReason) {
            failed = true;
            try { void reader?.cancel(); } catch {}
            send({ type: "error", message: watchdogReason });
          }
        } catch (e: any) {
          failed = true;
          if (!req.signal.aborted) send({ type: "error", message: e?.message || "Unknown" });
        } finally {
          req.signal.removeEventListener("abort", onAbort);
          if (watching) stopWatching(resolvedParams.id);
          // Persist the assistant turn (final text if the engine finished,
          // partial text if the user stopped mid-run) — never fabricate one.
          if (conversationId && assistantText.trim()) {
            try {
              await (prisma as any).chatMessage.create({
                data: { conversationId, role: "assistant", content: assistantText.slice(0, 8000) },
              });
              await (prisma as any).conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
            } catch {}
          }
          try { await syncWorkspaceToProject(resolvedParams.id, userId); } catch (e: any) { failed = true; try { send({ type: "error", message: e?.message || "sync failed" }); } catch {} }
          // Honest completion: only claim success when the session actually
          // went idle (or no error occurred) — never after a failure.
          if (!failed && !completedSent && !req.signal.aborted) {
            completedSent = true;
            try { send({ type: "completed" }); } catch {}
          }
          killProcessTree(proc);
          try { controller.close(); } catch {}
        }
      },
    }),
    { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } },
  );
}
