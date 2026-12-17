import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { error, success } from "@/lib/response";
import {
  createTerminalSession,
  listTerminalSessions,
  getTerminalSession,
  updateTerminalSession,
  closeTerminalSession,
  deleteTerminalSession,
} from "@/lib/terminal";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * GET /api/projects/[id]/terminal/sessions
 * List all terminal sessions for a project
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const sessions = await listTerminalSessions(projectId, user.id);
    const dockerAvailable = await (async () => {
      try {
        const { execFile } = await import("child_process");
        return new Promise<boolean>((resolve) => {
          execFile("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 5000, windowsHide: true }, (err, stdout) => {
            resolve(!err && String(stdout || "").trim().length > 0);
          });
        });
      } catch { return false; }
    })();

    return success({
      sessions,
      dockerAvailable,
      mode: dockerAvailable ? "docker" : "unavailable",
      limits: {
        maxSessionsPerProject: 10,
        maxSessionsPerUser: 20,
      },
    });
  } catch (e: any) {
    logger.error("terminal_sessions_list_failed", { projectId, error: e?.message || String(e) });
    return error(`Failed to list terminal sessions: ${e?.message || "unknown error"}`, 500);
  }
}

/**
 * POST /api/projects/[id]/terminal/sessions
 * Create a new terminal session
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const body = await req.json().catch(() => ({}));
    const name = body?.name?.trim() || undefined;
    const workingDir = body?.workingDir?.trim() || "/";
    const cols = Math.max(20, Math.min(500, Number(body?.cols) || 80));
    const rows = Math.max(5, Math.min(200, Number(body?.rows) || 24));

    const session = await createTerminalSession(projectId, user.id, name, workingDir, cols, rows);

    logger.info("terminal_session_created", { projectId, userId: user.id, sessionId: session.id, name: session.name });
    return success({ session });
  } catch (e: any) {
    logger.error("terminal_session_create_failed", { projectId, error: e?.message || String(e) });
    return error(`Failed to create terminal session: ${e?.message || "unknown error"}`, 500);
  }
}