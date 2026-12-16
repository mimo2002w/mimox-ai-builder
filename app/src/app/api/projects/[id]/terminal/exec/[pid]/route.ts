import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { error, success } from "@/lib/response";
import {
  getTrackedProcess,
  killTrackedProcess,
  drainProcessOutput,
} from "@/lib/kilo-runtime";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * GET /api/projects/[id]/terminal/exec/[pid]
 * Get status and output of a specific terminal process.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; pid: string }> }) {
  const { id: projectId, pid: processId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);
    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const tracked = getTrackedProcess(processId);
    if (!tracked || tracked.projectId !== projectId) {
      return error("Process not found", 404);
    }

    return success({
      id: tracked.id,
      pid: tracked.pid,
      command: tracked.command,
      status: tracked.status,
      exitCode: tracked.exitCode,
      startedAt: tracked.startedAt,
      finishedAt: tracked.finishedAt,
      killed: tracked.killed,
      detached: tracked.detached,
      output: drainProcessOutput(processId),
    });
  } catch (e: any) {
    logger.error("terminal_process_status_failed", { projectId, error: e?.message || String(e) });
    return error(`Terminal process status failed: ${e?.message || "unknown error"}`, 500);
  }
}

/**
 * POST /api/projects/[id]/terminal/exec/[pid]
 * Kill a specific terminal process.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; pid: string }> }) {
  const { id: projectId, pid: processId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);
    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const tracked = getTrackedProcess(processId);
    if (!tracked || tracked.projectId !== projectId) {
      return error("Process not found", 404);
    }

    const killed = killTrackedProcess(processId);
    if (!killed) return error("Process could not be killed", 400);

    logger.info("terminal_process_killed", { projectId, userId: user.id, processId });
    return success({ processId, status: "killed" });
  } catch (e: any) {
    logger.error("terminal_process_kill_failed", { projectId, error: e?.message || String(e) });
    return error(`Terminal process kill failed: ${e?.message || "unknown error"}`, 500);
  }
}
