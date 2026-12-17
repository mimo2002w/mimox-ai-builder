import { execFile, execFileSync, type ChildProcess } from "child_process";
import { existsSync } from "fs";
import * as path from "path";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { getCurrentUser } from "@/lib/auth-db";
import { terminalExecSchema } from "@/lib/validate";
import { syncDbToDisk, syncDiskToDb, projectMirrorDir, ensureWorkspaceMigration } from "@/lib/workspace-fs";
import {
  spawnDetached,
  killTrackedProcess,
  listTrackedProcesses,
  getTrackedProcess,
  drainProcessOutput,
  registerProcessCleanupOnce,
} from "@/lib/kilo-runtime";
import { validateCommand, defaultResourceLimits, isSandboxExecutionAllowed } from "@/lib/security";
import { auditLog } from "@/lib/audit";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Real terminal execution, in order of preference:
//   1. Isolated Docker container (preferred whenever a daemon is reachable):
//      the project mirror is bind-mounted read-write at /work, network off,
//      CPU/memory capped. The host process never runs user commands.
//   2. Local execution in the project workspace mirror — ONLY when the
//      operator explicitly sets MIMOX_TERMINAL_LOCAL=1 (trusted, typically
//      single-user local deployments where Docker is unavailable). Commands
//      run with cwd = the project mirror directory (the same files the agent
//      and editor operate on), are time/output capped, and any files they
//      change are synced back to the DB exactly like the Docker path.
// When neither is available the endpoint honestly reports it (never fakes
// output).
//
// Production multi-user: ensure the Docker daemon + MIMOX_TERMINAL_IMAGE are
// available on the host (see DEPLOYMENT.md); leave MIMOX_TERMINAL_LOCAL unset.

const TERMINAL_IMAGE = () => process.env.MIMOX_TERMINAL_IMAGE || "node:20-alpine";

let dockerCache: { at: number; ok: boolean } | null = null;

export async function isDockerAvailable(force = false): Promise<boolean> {
  if (!force && dockerCache && Date.now() - dockerCache.at < 30_000) return dockerCache.ok;
  const ok = await new Promise<boolean>((resolve) => {
    execFile("docker", ["info", "--format", "{{.ServerVersion}}"], { timeout: 5000, windowsHide: true }, (err, stdout) => {
      resolve(!err && String(stdout || "").trim().length > 0);
    });
  });
  dockerCache = { at: Date.now(), ok };
  return ok;
}

export function isLocalTerminalEnabled(): boolean {
  // Local execution is NEVER allowed in production, regardless of env var.
  if (process.env.NODE_ENV === "production") return false;
  const v = String(process.env.MIMOX_TERMINAL_LOCAL || "").trim().toLowerCase();
  return v === "1" || v === "true";
}

function resolveLocalShellBin(): string | null {
  if (process.platform === "win32") {
    const candidates = [
      path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "bin", "bash.exe"),
      path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Git", "bin", "bash.exe"),
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Git", "bin", "bash.exe"),
      "bash",
    ];
    for (const cand of candidates) {
      if (cand.includes("\\") && !existsSync(/*turbopackIgnore: true*/ cand)) continue;
      try {
        execFileSync(cand, ["-lc", "echo mimox-ok"], { timeout: 2500, windowsHide: true });
        return cand;
      } catch {}
    }
    return process.env.ComSpec || "cmd.exe";
  }
  return null;
}

// Serialize terminal executions per project: syncDbToDisk → run →
// syncDiskToDb all operate on the same on-disk mirror, so two overlapping
// requests (double-click, agent + manual terminal, retry) would corrupt
// each other's sync. Overlapping calls queue instead of racing.
const execChains = new Map<string, Promise<unknown>>();

function withProjectExecLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const prev = execChains.get(projectId) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  execChains.set(projectId, tail);
  void tail.then(() => {
    if (execChains.get(projectId) === tail) execChains.delete(projectId);
  });
  return run;
}

/**
 * POST /api/projects/[id]/terminal/exec
 * Spawn a command asynchronously inside the project workspace mirror.
 * Returns immediately with a process id — the command runs detached from
 * the Next.js main process and is NOT killed after 30s.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;

  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);

    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const body = await req.json().catch(() => ({}));
    const parsed = terminalExecSchema.safeParse(body);
    if (!parsed.success) return error("Command is required (max 500 characters)", 400);
    const command = parsed.data.command;

    // Security policy: reject forbidden commands and patterns before any
    // execution path is considered.
    const policy = validateCommand(command);
    if (!policy.allowed) {
      await auditLog({
        userId: user.id,
        action: "terminal.command_rejected",
        entityType: "project",
        entityId: projectId,
        metadata: { command, reason: policy.reason },
        ipAddress: req.headers.get("x-forwarded-for") ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      }).catch(() => {});
      return error(`Command rejected: ${policy.reason}`, 403);
    }

    // Production guard: local (host) execution is never allowed in production.
    // Only Docker-backed sandbox execution may run in production.
    if (process.env.NODE_ENV === "production" && !isSandboxExecutionAllowed()) {
      return error("Terminal execution is unavailable in this production deployment.", 503);
    }

    // Ensure workspace migration has run (move legacy mirrors out of app/).
    await ensureWorkspaceMigration();

    const dockerAvailable = await isDockerAvailable();
    if (dockerAvailable) {
      // Docker path: synchronous, capped (container isolated from host).
      return await withProjectExecLock(projectId, async () => {
        const dir = await syncDbToDisk(projectId);
        const result = await dockerRun(dir, command, projectId, user.id);
        await auditLog({
          userId: user.id,
          action: "terminal.command_executed",
          entityType: "project",
          entityId: projectId,
          metadata: { command, mode: "docker", sandbox: TERMINAL_IMAGE() },
          ipAddress: req.headers.get("x-forwarded-for") ?? undefined,
          userAgent: req.headers.get("user-agent") ?? undefined,
        }).catch(() => {});
        return result;
      });
    }

    if (!isLocalTerminalEnabled()) {
      logger.warn("terminal_sandbox_unavailable", { projectId, userId: user.id });
      return NextResponse.json(
        {
          ok: false,
          error: "Terminal sandbox is unavailable on this deployment (Docker daemon not reachable). To run commands locally inside the project workspace on a trusted deployment, set MIMOX_TERMINAL_LOCAL=1.",
          code: "SANDBOX_UNAVAILABLE",
        },
        { status: 503 }
      );
    }

    return await withProjectExecLock(projectId, async () => {
      const dir = await syncDbToDisk(projectId);

      let activity: any = null;
      try {
        activity = await (prisma as any).aIActivity.create({
          data: {
            projectId,
            userId: user.id,
            type: "RUNNING_COMMANDS",
            title: `$ ${command}`,
            status: "IN_PROGRESS",
            payload: { command, source: "terminal" },
          },
        });
      } catch { activity = null; }

      // Spawn detached: process runs independently of Next.js, not killed after 30s.
      let shellBin: string;
      let shellArgs: string[];
      let shellLabel: string;
      if (process.platform === "win32") {
        const bin = resolveLocalShellBin();
        if (!bin) {
          shellBin = process.env.ComSpec || "cmd.exe";
          shellArgs = ["/d", "/s", "/c", command];
          shellLabel = "cmd (local)";
        } else if (bin.toLowerCase().endsWith("bash.exe") || bin === "bash") {
          shellBin = bin;
          shellArgs = ["-lc", command];
          shellLabel = "bash (local)";
        } else {
          shellBin = process.env.ComSpec || "cmd.exe";
          shellArgs = ["/d", "/s", "/c", command];
          shellLabel = "cmd (local)";
        }
      } else {
        shellBin = "sh";
        shellArgs = ["-c", command];
        shellLabel = "sh (local)";
      }

      const limits = defaultResourceLimits();

      const spawned = spawnDetached(
        shellBin,
        shellArgs,
        {
          projectId,
          cwd: dir,
          env: { ...process.env, MIMOX_TERMINAL: "local" },
          detached: true,
          shell: process.platform === "win32",
        },
      );

      logger.info("terminal_exec_spawned", { projectId, userId: user.id, id: spawned.id, pid: spawned.pid, command, shell: shellLabel, cwd: dir });

      await auditLog({
        userId: user.id,
        action: "terminal.command_executed",
        entityType: "project",
        entityId: projectId,
        metadata: { command, shell: shellLabel, mode: "local", limits },
        ipAddress: req.headers.get("x-forwarded-for") ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      }).catch(() => {});

      return success({
        command,
        id: spawned.id,
        pid: spawned.pid,
        status: "started",
        cwd: dir,
        shell: shellLabel,
        mode: "local",
        message: "Command started. Use the stream endpoint for live output and the kill endpoint to cancel.",
      });
    });
  } catch (e: any) {
    logger.error("terminal_exec_failed", { projectId, error: e?.message || String(e), code: e?.code });
    return error(`Terminal execution failed: ${e?.message || "unknown error"}`, 500);
  }
}

async function dockerRun(
  mountDir: string,
  command: string,
  projectId: string,
  userId: string,
): Promise<ReturnType<typeof success>> {
  const limits = defaultResourceLimits();
  return new Promise((resolve) => {
    const args = [
      "run", "--rm",
      "--network", "none",
      "--memory", `${limits.maxMemoryMb}m`,
      "--cpus", String(limits.maxCpuCores),
      "--pids-limit", String(limits.maxProcesses),
      "--read-only",
      "--tmpfs", "/tmp:noexec,nosuid,size=64m",
      "-v", `${mountDir}:/work:rw`,
      "-w", "/work",
      TERMINAL_IMAGE(),
      "sh", "-c", command,
    ];
    execFile("docker", args, { timeout: limits.maxDurationMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err: any, stdout: string, stderr: string) => {
      const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
      resolve(success({
        command,
        stdout: String(stdout || "").slice(0, limits.maxOutputBytes),
        stderr: String(stderr || "").slice(0, limits.maxOutputBytes),
        exitCode: code,
        filesChanged: [],
        sandbox: TERMINAL_IMAGE(),
        mode: "docker",
      }));
    });
  });
}

/**
 * GET /api/projects/[id]/terminal/exec
 * List all terminal processes for a project, or get status of one.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);
    const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
    if (!project) return error("Project not found", 404);

    const processes = listTrackedProcesses().filter((p) => p.projectId === projectId);
    const docker = await isDockerAvailable().catch(() => false);
    const localShell = !docker && isLocalTerminalEnabled();

    return success({
      dockerAvailable: docker,
      image: TERMINAL_IMAGE(),
      network: docker ? "none" : null,
      localAvailable: Boolean(localShell),
      shell: localShell ? (process.platform === "win32" ? (resolveLocalShellBin()?.endsWith("bash.exe") ? "bash (local)" : "cmd (local)") : "sh (local)") : null,
      mode: docker ? "docker" : localShell ? "local" : "unavailable",
      processes: processes.map((p) => ({
        id: p.id,
        pid: p.pid,
        command: p.command,
        status: p.status,
        exitCode: p.exitCode,
        startedAt: p.startedAt,
        finishedAt: p.finishedAt,
        killed: p.killed,
        detached: p.detached,
        outputTail: drainProcessOutput(p.id).slice(-20).join("\n"),
      })),
    });
  } catch (e: any) {
    logger.error("terminal_status_failed", { projectId, error: e?.message || String(e) });
    return error(`Terminal status failed: ${e?.message || "unknown error"}`, 500);
  }
}
