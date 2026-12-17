import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { error, success } from "@/lib/response";
import {
  subscribeTerminalOutput,
  getTerminalProcess,
  drainTerminalOutput,
  killTerminalSession,
} from "@/lib/terminal";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/projects/[id]/terminal/sessions/[sessionId]/stream
 * SSE stream for live terminal output of a specific session.
 * Query: ?tail=100 (optional, number of lines to send initially)
 *
 * Sends:
 *   - Initial output tail (drainTerminalOutput)
 *   - Live output chunks as they arrive
 *   - Heartbeat (: ping) every 15s
 *   - Exit event when the process ends
 *   - Proper cleanup on disconnect
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id: projectId, sessionId } = await params;
  const { searchParams } = new URL(req.url);
  const tailLines = Math.max(0, Math.min(5000, Number(searchParams.get("tail")) || 100));

  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });

    const session = await prisma.terminalSession.findFirst({
      where: { id: sessionId, userId: user.id, projectId },
    });
    if (!session) {
      return NextResponse.json({ ok: false, error: "Session not found" }, { status: 404 });
    }

    // --- Three recovery states distinguished ---
    // 1. Session data exists in DB (always checked above).
    // 2. In-memory registry entry exists? If not, shell process was lost (server restart).
    // 3. Shell process (shellProc) alive? If not, process exited.
    const tracked = getTerminalProcess(sessionId);

    const encoder = new TextEncoder();

    // Case A: No registry entry at all — session data exists but shell process is gone.
    // Return a disconnected stream so the UI knows the session exists but is not active.
    if (!tracked || tracked.projectId !== projectId) {
      const stream = new ReadableStream({
        start(controller) {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({
              type: "connected",
              sessionId,
              status: "disconnected",
              pid: null,
              cols: session.cols,
              rows: session.rows,
              workingDir: session.workingDir,
              shell: session.shell,
              reason: "shell_process_lost",
              message: "Terminal session data exists but the shell process is not running. Send a command to start a new shell.",
            })}\n\n`));
          } catch {}
          try { controller.close(); } catch {}
        },
        cancel() {},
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

    // Case B: Registry entry exists. Check if shell process is actually alive.
    const shellAlive = tracked.status === "running" || tracked.status === "idle";

    // Send initial output tail.
    const initialOutput = drainTerminalOutput(sessionId).slice(-tailLines);
    const frames: string[] = [];
    for (const line of initialOutput) {
      frames.push(`data: ${JSON.stringify({ type: "output", stream: "stdout", text: line })}\n\n`);
    }

    // Subscribe and heartbeat handles (declared outside for cancel() access).
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream({
      start(controller) {
        // Send initial output
        for (const frame of frames) {
          try { controller.enqueue(encoder.encode(frame)); } catch {}
        }

        // Send connected event with accurate status
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({
            type: "connected",
            sessionId,
            status: shellAlive ? tracked.status : "exited",
            pid: tracked.pid ?? null,
            exitCode: shellAlive ? null : tracked.exitCode,
            cols: tracked.cols,
            rows: tracked.rows,
            workingDir: tracked.workingDir,
            shell: tracked.shell,
          })}\n\n`));
        } catch {}

        // If process already exited, send exit event and close — do NOT show as running.
        if (!shellAlive) {
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({
              type: "exit",
              sessionId,
              status: tracked.status,
              exitCode: tracked.exitCode,
            })}\n\n`));
          } catch {}
          try { controller.close(); } catch {}
          return;
        }

        unsubscribe = subscribeTerminalOutput(sessionId, (chunk) => {
          try {
            if (chunk.stream === "exit") {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "exit", sessionId, exitCode: Number(chunk.text) || 0 })}\n\n`));
              return;
            }
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "output", stream: chunk.stream, text: chunk.text })}\n\n`));
          } catch {}
        });

        // Heartbeat
        heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(": ping\n\n"));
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
  } catch (e: any) {
    logger.error("terminal_session_stream_failed", { projectId, sessionId, error: e?.message || String(e) });
    return NextResponse.json({ ok: false, error: `Terminal stream failed: ${e?.message || "unknown error"}` }, { status: 500 });
  }
}

/**
 * POST /api/projects/[id]/terminal/sessions/[sessionId]/stream
 * Kill a running terminal session process.
 * Body: { action: "kill" }
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id: projectId, sessionId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const session = await prisma.terminalSession.findFirst({
      where: { id: sessionId, userId: user.id, projectId },
    });
    if (!session) return error("Session not found", 404);

    const body = await req.json().catch(() => ({}));
    const action = body?.action;

    if (action === "kill") {
      const killed = await killTerminalSession(sessionId, user.id);
      if (!killed) return error("Process could not be killed", 400);

      logger.info("terminal_session_killed", { projectId, userId: user.id, sessionId });
      return success({ sessionId, status: "killed" });
    }

    return error("Unknown action", 400);
  } catch (e: any) {
    logger.error("terminal_session_stream_post_failed", { projectId, sessionId, error: e?.message || String(e) });
    return error(`Terminal stream action failed: ${e?.message || "unknown error"}`, 500);
  }
}