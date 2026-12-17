import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { error, success } from "@/lib/response";
import {
  getTerminalSession,
  updateTerminalSession,
  closeTerminalSession,
  deleteTerminalSession,
  killTerminalSession,
  sendTerminalInput,
  resizeTerminalSession,
  clearTerminalOutput,
  drainTerminalOutput,
  getTerminalProcess,
  subscribeTerminalOutput,
} from "@/lib/terminal";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * GET /api/projects/[id]/terminal/sessions/[sessionId]
 * Get terminal session details
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id: projectId, sessionId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const session = await getTerminalSession(sessionId, user.id);
    if (!session || session.projectId !== projectId) {
      return error("Session not found", 404);
    }

    // Include live process info if available
    const processInfo = getTerminalProcess(sessionId);
    const output = drainTerminalOutput(sessionId);

    return success({
      session: {
        ...session,
        process: processInfo ? {
          pid: processInfo.pid,
          status: processInfo.status,
          exitCode: processInfo.exitCode,
          startedAt: processInfo.startedAt,
          finishedAt: processInfo.finishedAt,
        } : null,
        outputTail: output.slice(-50).join("\n"),
      },
    });
  } catch (e: any) {
    logger.error("terminal_session_get_failed", { projectId, sessionId, error: e?.message || String(e) });
    return error(`Failed to get terminal session: ${e?.message || "unknown error"}`, 500);
  }
}

/**
 * PATCH /api/projects/[id]/terminal/sessions/[sessionId]
 * Update terminal session (name, workingDir, size)
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id: projectId, sessionId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const session = await getTerminalSession(sessionId, user.id);
    if (!session || session.projectId !== projectId) {
      return error("Session not found", 404);
    }

    const body = await req.json().catch(() => ({}));
    const updates: any = {};

    if (typeof body.name === "string" && body.name.trim()) updates.name = body.name.trim();
    if (typeof body.workingDir === "string" && body.workingDir.trim()) updates.workingDir = body.workingDir.trim();
    if (typeof body.cols === "number") updates.cols = Math.max(20, Math.min(500, body.cols));
    if (typeof body.rows === "number") updates.rows = Math.max(5, Math.min(200, body.rows));

    if (Object.keys(updates).length === 0) {
      return error("No valid updates provided", 400);
    }

    const updated = await updateTerminalSession(sessionId, user.id, updates);
    if (!updated) return error("Failed to update session", 500);

    // If resize, also resize the running process
    if (updates.cols !== undefined || updates.rows !== undefined) {
      await resizeTerminalSession(sessionId, user.id, updated.cols, updated.rows);
    }

    logger.info("terminal_session_updated", { projectId, userId: user.id, sessionId, updates });
    return success({ session: updated });
  } catch (e: any) {
    logger.error("terminal_session_update_failed", { projectId, sessionId, error: e?.message || String(e) });
    return error(`Failed to update terminal session: ${e?.message || "unknown error"}`, 500);
  }
}

/**
 * POST /api/projects/[id]/terminal/sessions/[sessionId]
 * Execute command in terminal session (with action: "exec" | "kill" | "input" | "clear" | "resize")
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id: projectId, sessionId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const session = await getTerminalSession(sessionId, user.id);
    if (!session || session.projectId !== projectId) {
      return error("Session not found", 404);
    }

    const body = await req.json().catch(() => ({}));
    const action = body?.action || "exec";

    switch (action) {
      case "exec": {
        const command = body?.command?.trim();
        if (!command) return error("Command is required", 400);
        if (command.length > 500) return error("Command too long (max 500 characters)", 400);

        const result = await (async () => {
          const { spawnTerminalCommand } = await import("@/lib/terminal");
          return spawnTerminalCommand(sessionId, user.id, command, projectId);
        })();

        return success({ result });
      }

      case "kill": {
        const killed = await killTerminalSession(sessionId, user.id);
        if (!killed) return error("Failed to kill session process", 400);
        return success({ sessionId, status: "killed" });
      }

      case "input": {
        const input = body?.input;
        if (typeof input !== "string") return error("Input string is required", 400);
        const sent = await sendTerminalInput(sessionId, user.id, input);
        if (!sent) return error("Cannot send input (session not running or no stdin)", 400);
        return success({ sent: true });
      }

      case "clear": {
        await clearTerminalOutput(sessionId);
        return success({ cleared: true });
      }

      case "resize": {
        const cols = Math.max(20, Math.min(500, Number(body?.cols) || 80));
        const rows = Math.max(5, Math.min(200, Number(body?.rows) || 24));
        const resized = await resizeTerminalSession(sessionId, user.id, cols, rows);
        if (!resized) return error("Failed to resize terminal", 400);
        return success({ cols, rows });
      }

      default:
        return error(`Unknown action: ${action}`, 400);
    }
  } catch (e: any) {
    logger.error("terminal_session_action_failed", { projectId, sessionId, error: e?.message || String(e) });
    return error(`Terminal session action failed: ${e?.message || "unknown error"}`, 500);
  }
}

/**
 * DELETE /api/projects/[id]/terminal/sessions/[sessionId]
 * Close and delete terminal session
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id: projectId, sessionId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const session = await getTerminalSession(sessionId, user.id);
    if (!session || session.projectId !== projectId) {
      return error("Session not found", 404);
    }

    const force = new URL(req.url).searchParams.get("force") === "true";
    if (force) {
      await deleteTerminalSession(sessionId, user.id);
    } else {
      await closeTerminalSession(sessionId, user.id);
    }

    logger.info("terminal_session_closed", { projectId, userId: user.id, sessionId, force });
    return success({ sessionId, status: force ? "deleted" : "closed" });
  } catch (e: any) {
    logger.error("terminal_session_delete_failed", { projectId, sessionId, error: e?.message || String(e) });
    return error(`Failed to close terminal session: ${e?.message || "unknown error"}`, 500);
  }
}