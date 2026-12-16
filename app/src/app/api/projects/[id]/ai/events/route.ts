import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { subscribeAgentEvents, replayAgentEvents, resolveAfterSeq, formatSseEvent } from "@/lib/agent-bus";

export const dynamic = "force-dynamic";

// SSE subscription for live agent activity. Clients reconnect with
// EventSource (auto-reconnect); on reconnect the server replays the recent
// buffer, and the client additionally resyncs persisted activities via
// GET /api/projects/[id]/ai — so brief network drops never lose events.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
  if (!project) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });

  // Replay cursor: explicit ?afterSeq= wins; otherwise the browser's
  // Last-Event-ID header (sent automatically on EventSource reconnect
  // because every frame carries an `id: <seq>` line) resumes exactly
  // where the client left off instead of replaying the whole buffer.
  const afterSeq = resolveAfterSeq({
    lastEventId: req.headers.get("last-event-id"),
    queryAfterSeq: req.nextUrl.searchParams.get("afterSeq"),
  });
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      for (const event of replayAgentEvents(projectId, afterSeq)) {
        controller.enqueue(encoder.encode(formatSseEvent(event)));
      }
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "connected", status: "IN_PROGRESS", projectId })}\n\n`));
      unsubscribe = subscribeAgentEvents(projectId, (event) => {
        try {
          controller.enqueue(encoder.encode(formatSseEvent(event)));
        } catch {}
      });
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {}
      }, 15000);
    },
    cancel() {
      unsubscribe?.();
      if (heartbeat) clearInterval(heartbeat);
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
