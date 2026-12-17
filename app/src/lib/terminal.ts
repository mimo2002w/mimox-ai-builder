// Professional Terminal Session Management for MIMOX BUILDER AI
//
// This module provides a complete terminal system with:
// - Multiple persistent sessions per project/user
// - Docker sandbox isolation (primary) with local fallback
// - Real-time streaming via SSE
// - Session persistence across page reloads
// - Process lifecycle management
// - Security enforcement and audit logging

import { spawn, type ChildProcess, execFile, execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { existsSync } from "fs";
import { prisma } from "./prisma";
import {
  killProcessTree,
  killProcessTreeSync,
  killTrackedProcess,
  killTrackedProcessAsync,
  isProcessAlive,
  listTrackedProcesses,
  getTrackedProcess,
  drainProcessOutput,
  subscribeProcessOutput,
  registerProcessCleanupOnce,
} from "./kilo-runtime";
import { logger } from "./logger";
import { validateCommand, defaultResourceLimits, isSandboxExecutionAllowed } from "./security";
import { auditLog } from "./audit";
import { syncDbToDisk, syncDiskToDb, projectMirrorDir, ensureWorkspaceMigration } from "./workspace-fs";

export type TerminalStatus = "idle" | "running" | "exited" | "killed" | "error" | "disconnected";

export interface TerminalSession {
  id: string;
  projectId: string;
  userId: string;
  name: string | null;
  status: TerminalStatus;
  shell: string;
  workingDir: string;
  pid: number | null;
  processId: string | null; // kilo-runtime process ID
  exitCode: number | null;
  isActive: boolean;
  cols: number;
  rows: number;
  createdAt: number;
  updatedAt: number;
  lastActivity: number;
  closedAt: number | null;
  /** Combined output lines, newest appended. Capped. */
  output: string[];
}

export interface TerminalProcessInfo extends TerminalSession {
  command: string;
  cwd: string;
  startedAt: number;
  finishedAt: number | null;
  killed: boolean;
  containerId: string | null;
}

interface ProcEntry extends TerminalSession {
  command: string;
  cwd: string;
  startedAt: number;
  finishedAt: number | null;
  killed: boolean;
  proc: ChildProcess | null;
  listeners: Set<(chunk: { stream: "stdout" | "stderr" | "exit"; text: string }) => void>;
  containerId: string | null;
  stdin?: NodeJS.WritableStream | null;
  /** Persistent shell process kept alive across commands in this session. */
  shellProc?: ChildProcess | null;
  /** Session-scoped environment variables (export/set persist between commands). */
  sessionEnv?: Map<string, string>;
  /** Current working directory tracked per session (persists across commands). */
  trackedCwd?: string | null;
  /** Project root mirror directory (sandbox boundary). */
  projectRoot?: string | null;
}

const g = globalThis as unknown as { __mimoxTerminals?: Map<string, ProcEntry> };
const registry: Map<string, ProcEntry> = (g.__mimoxTerminals ??= new Map());

const MAX_OUTPUT_LINES = 5000;
const DEFAULT_SHELL_TIMEOUT_MS = 0;
const SESSION_LIMIT_PER_PROJECT = 10;
const SESSION_LIMIT_PER_USER = 20;
const CD_PATTERN = /^\s*cd\s+/i;
const PWD_PATTERN = /^\s*pwd\s*$/i;
const EXPORT_PATTERN = /^\s*export\s+/i;
const SET_PATTERN = /^\s*set\s+/i;

function pushOutput(entry: ProcEntry, stream: "stdout" | "stderr", text: string) {
  const cleaned = text.replace(/__MIMOX_END__\s+[^\r\n]*/g, "");
  for (const line of cleaned.split(/\r?\n/)) {
    if (line === "") continue;
    entry.output.push(`[${stream}] ${line}`);
    if (entry.output.length > MAX_OUTPUT_LINES) entry.output.splice(0, entry.output.length - MAX_OUTPUT_LINES);
  }
  if (!cleaned) return;
  for (const fn of entry.listeners) {
    try { fn({ stream, text: cleaned }); } catch {}
  }
}

function probeShell(bin: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 2500, windowsHide: true }, (err) => resolve(!err));
  });
}

let localShellCache: { at: number; shell: { bin: string; argsFor: (c: string) => string[]; label: string } | null } | null = null;

async function resolveLocalShell(): Promise<{ bin: string; argsFor: (c: string) => string[]; label: string } | null> {
  if (localShellCache && Date.now() - localShellCache.at < 60_000) return localShellCache.shell;
  const override = String(process.env.MIMOX_TERMINAL_SHELL || "").trim();
  let shell: { bin: string; argsFor: (c: string) => string[]; label: string } | null = null;
  if (override) {
    shell = { bin: override, argsFor: (c) => ["-lc", c], label: `${override} (local)` };
  } else if (process.platform === "win32") {
    const gitBashCandidates = [
      path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "bin", "bash.exe"),
      path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Git", "bin", "bash.exe"),
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Git", "bin", "bash.exe"),
      "bash",
    ];
    let found: string | null = null;
    for (const cand of gitBashCandidates) {
      if (cand.includes("\\") && !existsSync(/*turbopackIgnore: true*/ cand)) continue;
      if (await probeShell(cand, ["-lc", "echo mimox-ok"])) { found = cand; break; }
    }
    if (found) {
      shell = { bin: found, argsFor: (c) => ["-lc", c], label: "bash (local)" };
    } else {
      const cmd = process.env.ComSpec || "cmd.exe";
      shell = { bin: cmd, argsFor: (c) => ["/d", "/s", "/c", c], label: "cmd (local)" };
    }
  } else {
    if (await probeShell("bash", ["-lc", "echo mimox-ok"])) {
      shell = { bin: "bash", argsFor: (c) => ["-lc", c], label: "bash (local)" };
    } else if (await probeShell("sh", ["-c", "echo mimox-ok"])) {
      shell = { bin: "sh", argsFor: (c) => ["-c", c], label: "sh (local)" };
    }
  }
  localShellCache = { at: Date.now(), shell };
  return shell;
}

export function isLocalTerminalEnabled(): boolean {
  // In production, local shell is only allowed when explicitly running inside
  // an isolated container PaaS (e.g. Render/Railway) without a Docker socket.
  if (process.env.NODE_ENV === "production") {
    const containerMode = String(process.env.MIMOX_TERMINAL_CONTAINER_MODE || "").trim().toLowerCase();
    return containerMode === "1" || containerMode === "true";
  }
  const v = String(process.env.MIMOX_TERMINAL_LOCAL || "").trim().toLowerCase();
  return v === "1" || v === "true";
}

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

// Serialize terminal executions per project to avoid mirror corruption
const execChains = new Map<string, Promise<unknown>>();

function withProjectExecLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const prev = execChains.get(projectId) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(() => undefined, () => undefined);
  execChains.set(projectId, tail);
  void tail.then(() => {
    if (execChains.get(projectId) === tail) execChains.delete(projectId);
  });
  return run;
}

// ---------------------------------------------------------------------------
// Database-backed session management
// ---------------------------------------------------------------------------

export async function createTerminalSession(
  projectId: string,
  userId: string,
  name?: string,
  workingDir: string = "/",
  cols: number = 80,
  rows: number = 24
): Promise<TerminalSession> {
  // Check session limits
  const projectSessions = await prisma.terminalSession.count({
    where: { projectId, isActive: true },
  });
  if (projectSessions >= SESSION_LIMIT_PER_PROJECT) {
    throw new Error(`Maximum terminal sessions per project (${SESSION_LIMIT_PER_PROJECT}) reached`);
  }

  const userSessions = await prisma.terminalSession.count({
    where: { userId, isActive: true },
  });
  if (userSessions >= SESSION_LIMIT_PER_USER) {
    throw new Error(`Maximum terminal sessions per user (${SESSION_LIMIT_PER_USER}) reached`);
  }

  // Resolve the project root mirror directory as the default working directory.
  // Terminal must start inside the real project folder, never in a system/general folder.
  let projectRoot: string | null = null;
  let resolvedWorkingDir = workingDir;
  try {
    projectRoot = projectMirrorDir(projectId);
    if (workingDir === "/" || !workingDir) {
      resolvedWorkingDir = projectRoot;
    }
  } catch {
    projectRoot = null;
  }

  const session = await prisma.terminalSession.create({
    data: {
      projectId,
      userId,
      name: name || `Terminal ${projectSessions + 1}`,
      workingDir: resolvedWorkingDir,
      shell: process.platform === "win32" ? "cmd" : "bash",
      cols,
      rows,
      status: "IDLE" as unknown as TerminalStatus,
      isActive: true,
    },
  });

  return mapDbSessionToTerminal(session);
}

export async function getTerminalSession(id: string, userId: string): Promise<TerminalSession | null> {
  const session = await prisma.terminalSession.findFirst({
    where: { id, userId, isActive: true },
  });
  return session ? mapDbSessionToTerminal(session) : null;
}

export async function getTerminalSessionById(id: string): Promise<TerminalSession | null> {
  const session = await prisma.terminalSession.findUnique({ where: { id } });
  return session ? mapDbSessionToTerminal(session) : null;
}

export async function listTerminalSessions(projectId: string, userId: string): Promise<TerminalSession[]> {
  const sessions = await prisma.terminalSession.findMany({
    where: { projectId, userId, isActive: true },
    orderBy: { lastActivity: "desc" },
  });
  return sessions.map(mapDbSessionToTerminal);
}

function toDbTerminalStatus(status?: TerminalStatus): string | undefined {
  if (!status) return undefined;
  const s = String(status).toUpperCase();
  if (s === "RUNNING") return "RUNNING";
  if (s === "IDLE") return "IDLE";
  return "CLOSED";
}

function fromDbTerminalStatus(status: unknown): TerminalStatus {
  const s = String(status || "idle").toLowerCase();
  if (s === "closed") return "exited";
  if (s === "running" || s === "idle" || s === "exited" || s === "killed" || s === "error" || s === "disconnected") {
    return s;
  }
  return "idle";
}

export async function updateTerminalSession(
  id: string,
  userId: string,
  data: Partial<Pick<TerminalSession, "name" | "workingDir" | "cols" | "rows" | "status" | "pid" | "processId" | "exitCode" | "isActive" | "closedAt">>
): Promise<TerminalSession | null> {
  const session = await prisma.terminalSession.findFirst({ where: { id, userId } });
  if (!session) return null;

  const { status, ...rest } = data;
  const dbStatus = toDbTerminalStatus(status);
  const updated = await prisma.terminalSession.update({
    where: { id },
    data: {
      ...rest,
      ...(dbStatus ? { status: dbStatus as unknown as TerminalStatus } : {}),
      updatedAt: new Date(),
      lastActivity: new Date(),
    },
  });
  return mapDbSessionToTerminal(updated);
}

export async function closeTerminalSession(id: string, userId: string): Promise<boolean> {
  const session = await prisma.terminalSession.findFirst({ where: { id, userId } });
  if (!session) return false;

  // Kill any running process
  if (session.processId) {
    await killTrackedProcessAsync(session.processId);
  }

  // Clean up registry entry
  const entry = registry.get(id);
  if (entry) {
    if (entry.shellProc && entry.shellProc.pid) {
      killProcessTreeSync(entry.shellProc);
    }
    if (entry.proc && entry.proc.pid) {
      killProcessTreeSync(entry.proc);
    }
    registry.delete(id);
  }

  await prisma.terminalSession.update({
    where: { id },
    data: {
      isActive: false,
      status: "disconnected",
      closedAt: new Date(),
      updatedAt: new Date(),
    },
  });
  return true;
}

export async function deleteTerminalSession(id: string, userId: string): Promise<boolean> {
  const session = await prisma.terminalSession.findFirst({ where: { id, userId } });
  if (!session) return false;

  await closeTerminalSession(id, userId);
  await prisma.terminalSession.delete({ where: { id } });
  return true;
}

export async function updateSessionActivity(id: string): Promise<void> {
  await prisma.terminalSession.update({
    where: { id },
    data: { lastActivity: new Date(), updatedAt: new Date() },
  }).catch(() => {});
}

export async function updateSessionWorkingDir(id: string, workingDir: string): Promise<void> {
  await prisma.terminalSession.update({
    where: { id },
    data: { workingDir, updatedAt: new Date(), lastActivity: new Date() },
  }).catch(() => {});
}

function toMs(val: unknown): number {
  if (val instanceof Date) return val.getTime();
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    const t = Date.parse(val);
    return Number.isNaN(t) ? Date.now() : t;
  }
  return Date.now();
}

function mapDbSessionToTerminal(session: any): TerminalSession {
  const entry = registry.get(session.id);
  return {
    id: session.id,
    projectId: session.projectId,
    userId: session.userId,
    name: session.name,
    status: entry?.status || fromDbTerminalStatus(session.status),
    shell: session.shell,
    workingDir: entry?.trackedCwd ?? session.workingDir,
    pid: entry?.pid ?? session.pid ?? null,
    processId: session.processId,
    exitCode: entry?.exitCode ?? session.exitCode ?? null,
    isActive: session.isActive,
    cols: session.cols,
    rows: session.rows,
    createdAt: toMs(session.createdAt),
    updatedAt: toMs(session.updatedAt),
    lastActivity: toMs(session.lastActivity),
    closedAt: session.closedAt ? toMs(session.closedAt) : null,
    output: entry?.output ?? [],
  };
}

// ---------------------------------------------------------------------------
// Command execution
// ---------------------------------------------------------------------------

export interface SpawnResult {
  id: string;
  pid: number | null;
  processId: string; // kilo-runtime process ID
  cwd: string;
  shell: string;
  mode: "docker" | "local";
  output?: string;
  stderr?: string;
  exitCode?: number;
  status?: string;
}

export async function spawnTerminalCommand(
  sessionId: string,
  userId: string,
  command: string,
  projectId: string
): Promise<SpawnResult> {
  const session = await getTerminalSession(sessionId, userId);
  if (!session) throw new Error("Session not found");

  // Security policy: reject forbidden commands
  const policy = validateCommand(command);
  if (!policy.allowed) {
    await auditLog({
      userId,
      action: "terminal.command_rejected",
      entityType: "terminalSession",
      entityId: sessionId,
      metadata: { command, reason: policy.reason },
    });
    throw new Error(`Command rejected: ${policy.reason}`);
  }

  // Ensure workspace migration
  await ensureWorkspaceMigration();

  const dockerAvailable = await isDockerAvailable();

  // Resolve project root mirror directory (sandbox boundary).
  // Terminal cannot escape this directory.
  let projectRoot: string;
  try {
    projectRoot = projectMirrorDir(projectId);
    await fs.promises.mkdir(projectRoot, { recursive: true });
  } catch {
    throw new Error("Unable to resolve project workspace directory");
  }

  // If Docker is available, use isolated container execution (unchanged behavior).
  if (dockerAvailable) {
    return await withProjectExecLock(projectId, async () => {
      const dir = await syncDbToDisk(projectId);
      const result = await dockerRun(dir, command, sessionId, userId, projectId);
      
      await auditLog({
        userId,
        action: "terminal.command_executed",
        entityType: "terminalSession",
        entityId: sessionId,
        metadata: { command, mode: "docker", sandbox: TERMINAL_IMAGE() },
      });
      return result;
    });
  }

  // Local fallback: only if explicitly enabled
  if (!isLocalTerminalEnabled()) {
    logger.warn("terminal_sandbox_unavailable", { projectId, userId, sessionId });
    throw new Error("Terminal sandbox is unavailable (Docker daemon not reachable). Set MIMOX_TERMINAL_LOCAL=1 for local execution on trusted deployments.");
  }

  return await withProjectExecLock(projectId, async () => {
    const dir = await syncDbToDisk(projectId);

    // Get or create the persistent registry entry for this session.
    let entry = registry.get(sessionId);
    if (!entry) {
      // Session exists in DB but registry was lost (e.g. server restart).
      // Rebuild entry from DB state.
      const shell = await resolveLocalShell();
      if (!shell) {
        throw new Error("Local terminal is not enabled (set MIMOX_TERMINAL_LOCAL=1).");
      }
      entry = {
        id: sessionId,
        projectId,
        userId,
        name: session.name,
        command: "",
        cwd: dir,
        pid: null,
        status: session.status as TerminalStatus,
        exitCode: session.exitCode ?? null,
        startedAt: Date.now(),
        finishedAt: null,
        output: [],
        killed: false,
        proc: null,
        listeners: new Set(),
        containerId: null,
        isActive: session.isActive,
        cols: session.cols,
        rows: session.rows,
        createdAt: session.createdAt,
        updatedAt: Date.now(),
        lastActivity: session.lastActivity,
        closedAt: session.closedAt,
        shell: shell.label,
        workingDir: session.workingDir,
        processId: sessionId,
        shellProc: null,
        sessionEnv: new Map(),
        trackedCwd: null,
        projectRoot: dir,
      };
      registry.set(sessionId, entry);
    }

    // Initialize tracked state from DB if not yet loaded, and ensure it's a real path inside projectRoot.
    if (!entry.trackedCwd || entry.trackedCwd === "/" || !resolveCdTarget(projectRoot, ".", projectRoot)) {
      entry.trackedCwd = entry.workingDir && entry.workingDir !== "/" ? entry.workingDir : dir;
    }
    const rootNorm = path.resolve(projectRoot);
    const cwdNorm = path.resolve(entry.trackedCwd);
    const isWin = process.platform === "win32";
    const insideRoot = isWin
      ? cwdNorm.toLowerCase() === rootNorm.toLowerCase() || cwdNorm.toLowerCase().startsWith(rootNorm.toLowerCase() + path.sep)
      : cwdNorm === rootNorm || cwdNorm.startsWith(rootNorm + path.sep);
    if (!insideRoot) {
      entry.trackedCwd = dir;
    }
    if (!entry.projectRoot) {
      entry.projectRoot = dir;
    }
    if (!entry.sessionEnv) {
      entry.sessionEnv = new Map();
    }

    const trimmed = command.trim();

    // --- Built-in: pwd (no process spawn, returns current tracked cwd) ---
    if (PWD_PATTERN.test(trimmed)) {
      const cwd = entry.trackedCwd || dir;
      pushOutput(entry, "stdout", cwd);
      await updateTerminalSession(sessionId, userId, { status: "idle", workingDir: cwd });
      return {
        id: sessionId,
        pid: entry.pid,
        processId: sessionId,
        cwd,
        shell: entry.shell,
        mode: "local",
        output: cwd,
        exitCode: 0,
        status: "idle",
      };
    }

    // --- Built-in: cd (change tracked directory, no process spawn) ---
    const cdMatch = trimmed.match(CD_PATTERN);
    if (cdMatch) {
      const target = trimmed.slice(cdMatch[0].length).trim();
      const newCwd = resolveCdTarget(entry.trackedCwd || dir, target, projectRoot);
      if (!newCwd) {
        const errMsg = `cd: cannot access '${target}': outside project workspace`;
        pushOutput(entry, "stderr", errMsg);
        await updateTerminalSession(sessionId, userId, { status: "idle" });
        return {
          id: sessionId,
          pid: entry.pid,
          processId: sessionId,
          cwd: entry.trackedCwd || dir,
          shell: entry.shell,
          mode: "local",
          stderr: errMsg,
          exitCode: 1,
          status: "idle",
        };
      }
      entry.trackedCwd = newCwd;
      entry.workingDir = newCwd;
      entry.cwd = newCwd;
      // No output for cd (like a real shell)
      await updateTerminalSession(sessionId, userId, { status: "idle", workingDir: newCwd });
      return {
        id: sessionId,
        pid: entry.pid,
        processId: sessionId,
        cwd: newCwd,
        shell: entry.shell,
        mode: "local",
        output: "",
        exitCode: 0,
        status: "idle",
      };
    }

    // --- Built-in: export VAR=value / set VAR=value (persist env in session) ---
    const exportMatch = trimmed.match(EXPORT_PATTERN);
    const setMatch = trimmed.match(SET_PATTERN);
    if (exportMatch || setMatch) {
      const kv = trimmed.slice((exportMatch ? exportMatch[0] : setMatch![0]).length).trim();
      const eqIdx = kv.indexOf("=");
      if (eqIdx > 0) {
        const key = kv.slice(0, eqIdx).trim();
        const value = kv.slice(eqIdx + 1).trim();
        entry.sessionEnv.set(key, value);
        pushOutput(entry, "stdout", "");
      } else {
        pushOutput(entry, "stderr", `export/set: expected VAR=value`);
      }
      await updateTerminalSession(sessionId, userId, { status: "idle" });
      return {
        id: sessionId,
        pid: entry.pid,
        processId: sessionId,
        cwd: entry.trackedCwd || dir,
        shell: entry.shell,
        mode: "local",
      };
    }

    // --- Regular command: run in persistent shell (shellProc kept alive across commands) ---
    const shell = await resolveLocalShell();
    if (!shell) {
      throw new Error("Local terminal is not enabled (set MIMOX_TERMINAL_LOCAL=1).");
    }

    // Ensure a persistent shell process exists for this session.
    if (!entry.shellProc || !isProcessAlive(entry.shellProc)) {
      if (entry.shellProc) {
        try { entry.shellProc.kill(); } catch {}
        entry.shellProc = null;
      }
      const safeEnv: NodeJS.ProcessEnv = { ...process.env };
      for (const secretKey of [
        "PORT",
        "DATABASE_URL",
        "REDIS_URL",
        "JWT_SECRET",
        "NEXTAUTH_SECRET",
        "GOOGLE_CLIENT_SECRET",
        "KILO_API_KEY",
        "KILO_CODE_API_KEY",
        "STORAGE_SECRET_KEY",
        "SMTP_PASS",
      ]) {
        delete safeEnv[secretKey];
      }
      const shellProc = spawn(shell.bin, [], {
        cwd: entry.trackedCwd || dir,
        env: { ...safeEnv, MIMOX_TERMINAL: "local", COLUMNS: String(entry.cols), LINES: String(entry.rows), NODE_ENV: "development" },
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      });
      entry.shellProc = shellProc;
      entry.pid = shellProc.pid ?? null;

      shellProc.stdout?.on("data", (d) => {
        const text = d.toString();
        // Buffer output; command completion markers are parsed by the waiter.
        pushOutput(entry, "stdout", text);
      });
      shellProc.stderr?.on("data", (d) => {
        pushOutput(entry, "stderr", d.toString());
      });
      shellProc.on("error", (e) => {
        pushOutput(entry, "stderr", `[terminal] persistent shell error: ${e.message}`);
      });
      shellProc.on("exit", (code) => {
        entry.status = "exited";
        entry.exitCode = typeof code === "number" ? code : 1;
        entry.finishedAt = Date.now();
        entry.shellProc = null;
        pushOutput(entry, "stdout", `\n[terminal] persistent shell exited (code ${entry.exitCode})\n`);
        entry.listeners.forEach((fn) => {
          try { fn({ stream: "stdout", text: `\n[terminal] persistent shell exited (code ${entry.exitCode})\n` }); } catch {}
        });
        updateTerminalSession(sessionId, userId, { status: "exited", exitCode: entry.exitCode, pid: null }).catch(() => {});
      });

      // Update DB with PID
      await updateTerminalSession(sessionId, userId, { pid: shellProc.pid ?? null, status: "idle" });
    }

    const shellProc = entry.shellProc!;
    const startedAt = Date.now();
    entry.command = command;
    entry.status = "running";
    entry.exitCode = null;
    entry.startedAt = startedAt;
    entry.finishedAt = null;

    const isCmd = shell.label.startsWith("cmd");
    const markerId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const fullCmd = isCmd
      ? `${Array.from(entry.sessionEnv.entries()).map(([k, v]) => `set ${k}=${v}&`).join(" ")} ${command}\r\necho __MIMOX_END__ ${markerId} %ERRORLEVEL%\r\n`
      : `${Array.from(entry.sessionEnv.entries()).map(([k, v]) => `export ${k}=${v};`).join(" ")} ${command}\necho "__MIMOX_END__ ${markerId} $?"\n`;

    return new Promise<SpawnResult>((resolve, reject) => {
      let stdoutBuf = "";
      let stderrBuf = "";
      let completed = false;
      let httpResolved = false;

      const finishCommand = (exitCode: number) => {
        if (completed) return;
        completed = true;
        entry.status = "idle";
        entry.exitCode = exitCode;
        entry.finishedAt = Date.now();
        entry.pid = shellProc.pid ?? null;

        updateTerminalSession(sessionId, userId, {
          status: "idle",
          exitCode,
          pid: shellProc.pid ?? null,
          workingDir: entry.trackedCwd || dir,
        }).catch(() => {});

        syncDiskToDb(projectId, userId).catch(() => {});
        entry.listeners.delete(onOutput);

        for (const fn of entry.listeners) {
          try { fn({ stream: "exit", text: String(exitCode) }); } catch {}
        }

        logger.info("terminal_spawned", { projectId, userId, id: sessionId, pid: shellProc.pid ?? null, command, cwd: entry.trackedCwd || dir });
        void auditLog({
          userId,
          action: "terminal.command_executed",
          entityType: "terminalSession",
          entityId: sessionId,
          metadata: { command, mode: "local", shell: shell.label },
        });

        if (!httpResolved) {
          httpResolved = true;
          clearTimeout(streamHandoffTimer);
          resolve({
            id: sessionId,
            pid: shellProc.pid ?? null,
            processId: sessionId,
            cwd: entry.trackedCwd || dir,
            shell: shell.label,
            mode: "local",
            exitCode,
            status: "idle",
          });
        }
      };

      const onOutput = (chunk: { stream: "stdout" | "stderr" | "exit"; text: string }) => {
        if (chunk.stream === "stderr") {
          stderrBuf += chunk.text;
          return;
        }
        if (chunk.stream !== "stdout") return;
        stdoutBuf += chunk.text;
        const marker = `__MIMOX_END__ ${markerId} `;
        const idx = stdoutBuf.indexOf(marker);
        if (idx >= 0) {
          const afterMarker = stdoutBuf.slice(idx + marker.length);
          const endIdx = afterMarker.indexOf("\n");
          const codeStr = endIdx >= 0 ? afterMarker.slice(0, endIdx).trim() : afterMarker.trim();
          const exitCode = parseInt(codeStr, 10) || 0;
          finishCommand(exitCode);
        }
      };

      entry.listeners.add(onOutput);

      // If the command is still running after 350ms (e.g. npm run dev / npm install),
      // return status: "running" immediately so the UI streams live output via SSE.
      const streamHandoffTimer = setTimeout(() => {
        if (!httpResolved && !completed) {
          httpResolved = true;
          resolve({
            id: sessionId,
            pid: shellProc.pid ?? null,
            processId: sessionId,
            cwd: entry.trackedCwd || dir,
            shell: shell.label,
            mode: "local",
            status: "running",
          });
        }
      }, 350);

      const cleanupTimer = () => clearTimeout(streamHandoffTimer);

      try {
        shellProc.stdin?.write(fullCmd);
      } catch (e) {
        cleanupTimer();
        entry.listeners.delete(onOutput);
        entry.status = "error";
        entry.exitCode = 1;
        entry.finishedAt = Date.now();
        entry.shellProc = null;
        reject(new Error(`Failed to write to shell stdin: ${e instanceof Error ? e.message : String(e)}`));
      }
    });
  });
}

/**
 * Resolve a `cd` target path relative to the current working directory,
 * ensuring the result stays inside the project root (sandbox boundary).
 * Returns null if the target escapes the project root.
 */
function resolveCdTarget(currentCwd: string, target: string, projectRoot: string): string | null {
  const rootResolved = path.resolve(projectRoot);
  const baseCwd = !currentCwd || currentCwd === "/" ? rootResolved : path.resolve(currentCwd);

  if (!target || target === "~" || target === "/") return rootResolved;

  if (path.isAbsolute(target)) {
    // Absolute paths are not allowed inside the sandbox; reject.
    return null;
  }

  // Normalize and resolve relative to current cwd.
  const resolved = path.resolve(baseCwd, target);

  // Ensure the resolved path is within the project root (case-insensitive on Windows).
  const isWin = process.platform === "win32";
  const cmpResolved = isWin ? resolved.toLowerCase() : resolved;
  const cmpRoot = isWin ? rootResolved.toLowerCase() : rootResolved;
  if (!cmpResolved.startsWith(cmpRoot + path.sep) && cmpResolved !== cmpRoot) {
    return null;
  }

  return resolved;
}

async function dockerRun(
  mountDir: string,
  command: string,
  sessionId: string,
  userId: string,
  projectId: string
): Promise<SpawnResult> {
  const limits = defaultResourceLimits();
  const containerName = `mimox-term-${sessionId.slice(0, 12)}`;

  return new Promise((resolve, reject) => {
    const args = [
      "run", "--rm",
      "--name", containerName,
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

    const proc = spawn("docker", args, {
      env: { ...process.env },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const entry: ProcEntry = {
      id: sessionId,
      projectId,
      userId,
      name: null,
      command,
      cwd: mountDir,
      pid: proc.pid ?? null,
      status: "running",
      exitCode: null,
      startedAt: Date.now(),
      finishedAt: null,
      output: [],
      killed: false,
      proc,
      listeners: new Set(),
      containerId: containerName,
      isActive: true,
      cols: 80,
      rows: 24,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      lastActivity: Date.now(),
      closedAt: null,
      shell: "docker",
      workingDir: "/work",
      processId: sessionId,
    };
    registry.set(sessionId, entry);

    proc.stdout?.on("data", (d) => pushOutput(entry, "stdout", d.toString()));
    proc.stderr?.on("data", (d) => pushOutput(entry, "stderr", d.toString()));
    proc.on("error", (e) => {
      pushOutput(entry, "stderr", `[docker] failed to start: ${e.message}`);
      entry.status = "error";
      entry.exitCode = 1;
      entry.finishedAt = Date.now();
      entry.listeners.clear();
      reject(new Error(`Docker execution failed: ${e.message}`));
    });
    proc.on("exit", (code) => {
      entry.status = code === 0 ? "exited" : "exited";
      entry.exitCode = typeof code === "number" ? code : 1;
      entry.finishedAt = Date.now();
      try { proc.stdout?.removeAllListeners("data"); } catch {}
      try { proc.stderr?.removeAllListeners("data"); } catch {}
      try { proc.removeAllListeners("exit"); } catch {}
      try { proc.removeAllListeners("error"); } catch {}
      const exitChunk = { stream: "stdout" as const, text: `\n[terminal] process exited (code ${entry.exitCode})\n` };
      for (const fn of entry.listeners) {
        try { fn(exitChunk); } catch {}
      }
      entry.listeners.clear();
      resolve({
        id: sessionId,
        pid: proc.pid ?? null,
        processId: sessionId,
        cwd: mountDir,
        shell: "docker",
        mode: "docker",
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Process control
// ---------------------------------------------------------------------------

export async function killTerminalSession(sessionId: string, userId: string): Promise<boolean> {
  const session = await getTerminalSession(sessionId, userId);
  if (!session) return false;

  const entry = registry.get(sessionId);
  if (entry) {
    // Kill the persistent shell process if it exists.
    if (entry.shellProc && entry.shellProc.pid) {
      await killProcessTree(entry.shellProc);
    }
    if (entry.proc && entry.proc.pid) {
      await killProcessTree(entry.proc);
    } else if (entry.containerId) {
      // Kill docker container
      try { execFileSync("docker", ["kill", entry.containerId], { windowsHide: true, timeout: 5000 }); } catch {}
    }
    entry.killed = true;
  } else if (session.processId) {
    // Try kilo-runtime process
    await killTrackedProcessAsync(session.processId);
  }

  await updateTerminalSession(sessionId, userId, { status: "killed", exitCode: -1 });
  return true;
}

export async function sendTerminalInput(sessionId: string, userId: string, input: string): Promise<boolean> {
  const entry = registry.get(sessionId);
  if (!entry) return false;
  if (entry.status !== "running" && entry.status !== "idle") return false;

  // Send to persistent shell stdin if available, otherwise to current proc stdin.
  const target = entry.shellProc?.stdin ?? entry.proc?.stdin;
  if (!target) return false;

  try {
    target.write(input);
    return true;
  } catch {
    return false;
  }
}

export async function resizeTerminalSession(sessionId: string, userId: string, cols: number, rows: number): Promise<boolean> {
  const session = await getTerminalSession(sessionId, userId);
  if (!session) return false;

  const entry = registry.get(sessionId);
  if (entry) {
    entry.cols = cols;
    entry.rows = rows;
    if (entry.proc) {
      // Send SIGWINCH equivalent - on Windows this is limited
      try { entry.proc.kill("SIGWINCH"); } catch {}
    }
  }

  await updateTerminalSession(sessionId, userId, { cols, rows });
  return true;
}

export async function clearTerminalOutput(sessionId: string): Promise<void> {
  const entry = registry.get(sessionId);
  if (entry) {
    entry.output = [];
  }
}

// ---------------------------------------------------------------------------
// Output streaming (SSE)
// ---------------------------------------------------------------------------

export function subscribeTerminalOutput(
  sessionId: string,
  onChunk: (chunk: { stream: "stdout" | "stderr" | "exit"; text: string }) => void,
): (() => void) | null {
  const entry = registry.get(sessionId);
  if (!entry) return null;
  entry.listeners.add(onChunk);
  return () => { entry.listeners.delete(onChunk); };
}

export function drainTerminalOutput(sessionId: string): string[] {
  const entry = registry.get(sessionId);
  if (!entry) return [];
  return [...entry.output];
}

export function getTerminalProcess(sessionId: string): TerminalProcessInfo | undefined {
  const entry = registry.get(sessionId);
  if (!entry) return undefined;
  return {
    id: entry.id,
    projectId: entry.projectId,
    userId: entry.userId,
    name: entry.name,
    command: entry.command,
    cwd: entry.cwd,
    pid: entry.pid,
    status: entry.status,
    exitCode: entry.exitCode,
    startedAt: entry.startedAt,
    finishedAt: entry.finishedAt,
    output: [...entry.output],
    killed: entry.killed,
    shell: entry.shell,
    workingDir: entry.workingDir,
    isActive: entry.isActive,
    cols: entry.cols,
    rows: entry.rows,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    lastActivity: entry.lastActivity,
    closedAt: entry.closedAt,
    containerId: entry.containerId,
    processId: entry.processId,
  };
}

export function listTerminalProcesses(projectId?: string): TerminalProcessInfo[] {
  const out: TerminalProcessInfo[] = [];
  for (const entry of registry.values()) {
    if (projectId && entry.projectId !== projectId) continue;
    out.push({
      id: entry.id,
      projectId: entry.projectId,
      userId: entry.userId,
      name: entry.name,
      command: entry.command,
      cwd: entry.cwd,
      pid: entry.pid,
      status: entry.status,
      exitCode: entry.exitCode,
      startedAt: entry.startedAt,
      finishedAt: entry.finishedAt,
      output: [...entry.output],
      killed: entry.killed,
      shell: entry.shell,
      workingDir: entry.workingDir,
      isActive: entry.isActive,
      cols: entry.cols,
      rows: entry.rows,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      lastActivity: entry.lastActivity,
      closedAt: entry.closedAt,
      containerId: entry.containerId,
      processId: entry.processId,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Orphan / zombie reaping
// ---------------------------------------------------------------------------

export function reapOrphanedTerminals(): { reaped: number; terminalised: number; errors: string[] } {
  const errors: string[] = [];
  let reaped = 0;
  let terminalised = 0;
  const now = Date.now();
  const ttl = Number(process.env.MIMOX_PROCESS_TTL_MS || "3600000");

  for (const [id, entry] of registry) {
    try {
      if (entry.status === "exited" || entry.status === "killed" || entry.status === "error") {
        if (entry.finishedAt && now - entry.finishedAt > ttl) {
          registry.delete(id);
          reaped++;
        }
        continue;
      }

      const proc = entry.proc;
      if (proc && proc.exitCode !== null) {
        entry.status = proc.killed ? "killed" : "exited";
        entry.exitCode = proc.exitCode ?? (proc.killed ? -1 : 1);
        entry.finishedAt = Date.now();
        entry.killed = proc.killed;
        try { proc.stdout?.removeAllListeners("data"); } catch {}
        try { proc.stderr?.removeAllListeners("data"); } catch {}
        try { proc.removeAllListeners("exit"); } catch {}
        try { proc.removeAllListeners("error"); } catch {}
        terminalised++;
        continue;
      }

      if (proc && !isProcessAlive(proc)) {
        entry.status = "exited";
        entry.exitCode = proc.exitCode ?? null;
        entry.finishedAt = Date.now();
        try { proc.stdout?.removeAllListeners("data"); } catch {}
        try { proc.stderr?.removeAllListeners("data"); } catch {}
        try { proc.removeAllListeners("exit"); } catch {}
        try { proc.removeAllListeners("error"); } catch {}
        terminalised++;
      }

      // Also reap dead persistent shell processes.
      const shellProc = entry.shellProc;
      if (shellProc && shellProc.exitCode !== null) {
        entry.shellProc = null;
      } else if (shellProc && !isProcessAlive(shellProc)) {
        entry.shellProc = null;
      }
    } catch (e: any) {
      errors.push(`${id}: ${e?.message || String(e)}`);
    }
  }

  return { reaped, terminalised, errors };
}

export function terminalCountOverLimit(): { over: boolean; count: number; limit: number } {
  const limit = Number(process.env.MIMOX_MAX_TRACKED_TERMINALS || "200");
  const count = registry.size;
  return { over: count > limit, count, limit };
}

let cleanupRegistered = false;
export function registerTerminalCleanupOnce() {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  const killAll = () => {
    for (const entry of registry.values()) {
      if (entry.status === "running") {
        if (entry.shellProc) {
          killProcessTreeSync(entry.shellProc);
        }
        if (entry.proc) {
          killProcessTreeSync(entry.proc);
        }
      }
    }
    registry.clear();
  };
  process.on("exit", killAll);
  process.on("SIGINT", killAll);
  process.on("SIGTERM", killAll);
}