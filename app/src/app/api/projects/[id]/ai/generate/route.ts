import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { getCurrentUser } from "@/lib/auth-db";
import { agentGenerateSchema } from "@/lib/validate";
import { runAgent, persistActivity, AgentUnavailableError, type AgentEmit } from "@/lib/agent";
import { publishAgentEvent, type AgentStreamEvent } from "@/lib/agent-bus";
import { checkRateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

async function ownedProject(projectId: string, userId: string) {
  return prisma.project.findFirst({ where: { id: projectId, ownerId: userId } });
}

async function ensureConversation(projectId: string, userId: string, conversationId: string | undefined, prompt: string) {
  if (conversationId) {
    const existing = await (prisma as any).conversation.findFirst({
      where: { id: conversationId, projectId, userId },
    });
    if (existing) return existing;
  }
  const recent = await (prisma as any).conversation.findMany({
    where: { projectId, userId },
    orderBy: { updatedAt: "desc" },
  });
  if (recent && recent.length > 0) return recent[0];
  return (prisma as any).conversation.create({
    data: { projectId, userId, title: prompt.slice(0, 60) || "New conversation" },
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;

  const user = await getCurrentUser();
  if (!user) return error("Unauthorized", 401);

  if (!checkRateLimit(`agent:${user.id}`, 20, 60 * 1000)) {
    return error("Agent rate limit exceeded. Please wait a minute.", 429);
  }

  const project = await ownedProject(projectId, user.id);
  if (!project) return error("Project not found", 404);

  const body = await req.json().catch(() => ({}));
  const parsed = agentGenerateSchema.safeParse(body);
  if (!parsed.success) return error("Prompt is required (max 4000 characters)", 400);
  const { prompt, conversationId } = parsed.data;

  const conversation = await ensureConversation(projectId, user.id, conversationId, prompt);
  await (prisma as any).chatMessage.create({
    data: { conversationId: conversation.id, role: "user", content: prompt },
  });
  const historyRows = await (prisma as any).chatMessage.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: "asc" },
  });
  const history = (historyRows || []).slice(0, -1).map((m: any) => ({ role: m.role, content: m.content }));

  const encoder = new TextEncoder();
  let seq = 0;
  const emit = async (event: Omit<AgentStreamEvent, "id" | "projectId" | "createdAt">): Promise<AgentStreamEvent> => {
    const full: AgentStreamEvent = {
      id: `evt_${Date.now()}_${seq++}`,
      projectId,
      sessionId: (event as AgentStreamEvent).sessionId || conversation.id,
      createdAt: new Date().toISOString(),
      ...event,
    };
    try {
      await persistActivity(projectId, user.id, event);
    } catch (e) {
      logger.error("activity_persist_failed", { projectId, error: e instanceof Error ? e.message : "unknown" });
    }
    publishAgentEvent(full);
    return full;
  };

  const wantsStream =
    req.nextUrl.searchParams.get("stream") === "1" ||
    (req.headers.get("accept") || "").includes("text/event-stream");

  const runAndPersistAssistant = async () => {
    const emitForStream: AgentEmit = async (event) => {
      const full = await emit(event);
      controller?.enqueue(encoder.encode(`data: ${JSON.stringify(full)}\n\n`));
    };
    const result = await runAgent({ projectId, userId: user.id, prompt, history, sessionId: conversation.id, signal: req.signal, model: parsed.data.model }, emitForStream);
    await (prisma as any).chatMessage.create({
      data: { conversationId: conversation.id, role: "assistant", content: result.summary },
    });
    await (prisma as any).conversation.update({
      where: { id: conversation.id },
      data: { updatedAt: new Date() },
    });
    return result;
  };

  let controller: ReadableStreamDefaultController | null = null;

  if (!wantsStream) {
    try {
      const result = await runAndPersistAssistant();
      return success({ summary: result.summary, engine: result.engine, conversationId: conversation.id });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Agent run failed";
      logger.error("agent_run_failed", { projectId, userId: user.id, error: message });
      await (prisma as any).chatMessage.create({
        data: { conversationId: conversation.id, role: "assistant", content: `Agent could not complete this task: ${message}` },
      });
      const status = e instanceof AgentUnavailableError ? 503 : 500;
      return error(message, status);
    }
  }

  const stream = new ReadableStream({
    start(c) {
      controller = c;
      c.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "ANALYZING", title: "Connected to agent stream", status: "IN_PROGRESS", projectId, conversationId: conversation.id })}\n\n`));
      runAndPersistAssistant()
        .then((result) => {
          c.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "done", status: "COMPLETED", summary: result.summary, engine: result.engine, conversationId: conversation.id })}\n\n`));
          c.close();
        })
        .catch(async (e) => {
          const message = e instanceof Error ? e.message : "Agent run failed";
          logger.error("agent_run_failed", { projectId, userId: user.id, error: message });
          try {
            await (prisma as any).chatMessage.create({
              data: { conversationId: conversation.id, role: "assistant", content: `Agent could not complete this task: ${message}` },
            });
          } catch {}
          c.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", status: "FAILED", message })}\n\n`));
          c.close();
        });
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
