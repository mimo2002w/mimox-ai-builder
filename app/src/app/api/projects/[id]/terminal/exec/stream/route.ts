import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { error, success } from "@/lib/response";
import {
  subscribeProcessOutput,
  getTrackedProcess,
  drainProcessOutput,
  killTrackedProcess,
} from "@/lib/kilo-runtime";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * GET /api/projects/[id]/terminal/exec/stream
 * SSE stream for live terminal output of a specific process.
 * Query: ?id=<processId>
 *
 * Sends:
 *   - Initial output tail (drainProcessOutput)
 *   - Live output chunks as they arrive
 *   - Heartbeat (: ping) every 15s
 *   - Exit event when the process ends
 *   - Proper cleanup on disconnect
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  const { searchParams } = new URL(req.url);
  const processId = searchParams.get("id");

  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });

    if (!processId) {
      return NextResponse.json({ ok: false, error: "Process id is required" }, { status: 400 });
    }

    const tracked = getTrackedProcess(processId);
    if (!tracked || tracked.projectId !== projectId) {
      return NextResponse.json({ ok: false, error: "Process not found" }, { status: 404 });
    }

    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    // Send initial output tail.
    const initialOutput = drainProcessOutput(processId);
    const frames: string[] = [];
    for (const line of initialOutput) {
      frames.push(`data: ${JSON.stringify({ type: "output", stream: "stdout", text: line })}\n\n`);
    }

    const stream = new ReadableStream({
      start(controller) {
        for (const frame of frames) {
          try { controller.enqueue(encoder.encode(frame)); } catch {}
        }
        // Send connected event.
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "connected", processId, status: tracked.status, pid: tracked.pid })}\n\n`)); } catch {}

        unsubscribe = subscribeProcessOutput(processId, (chunk) => {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "output", stream: chunk.stream, text: chunk.text })}\n\n`));
          } catch {}
        });

        heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(": ping\n\n"));
          } catch {}
        }, 15000);

        // If process already exited, send exit event and close.
        if (tracked.status === "exited" || tracked.status === "killed" || tracked.status === "error") {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "exit", processId, status: tracked.status, exitCode: tracked.exitCode })}\n\n`));
          } catch {}
          try { controller.close(); } catch {}
        }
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
  } catch (e: any) {
    logger.error("terminal_stream_failed", { projectId, error: e?.message || String(e) });
    return NextResponse.json({ ok: false, error: `Terminal stream failed: ${e?.message || "unknown error"}` }, { status: 500 });
  }
}

/**
 * POST /api/projects/[id]/terminal/exec/stream
 * Kill a running terminal process.
 * Body: { id: <processId> }
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);
    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const body = await req.json().catch(() => ({}));
    const processId = body?.id;
    if (!processId) return error("Process id is required", 400);

    const tracked = getTrackedProcess(processId);
    if (!tracked || tracked.projectId !== projectId) {
      return error("Process not found", 404);
    }

    const killed = killTrackedProcess(processId);
    if (!killed) return error("Process could not be killed", 400);

    logger.info("terminal_process_killed", { projectId, userId: user.id, processId });
    return success({ processId, status: "killed" });
  } catch (e: any) {
    logger.error("terminal_kill_failed", { projectId, error: e?.message || String(e) });
    return error(`Terminal kill failed: ${e?.message || "unknown error"}`, 500);
  }
}
