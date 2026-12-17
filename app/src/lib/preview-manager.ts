// Centralized preview session management with port allocation,
// fine-grained state machine, health checking, and orphan cleanup.
//
// Design:
//   - One PreviewSessionEntry per project (keyed by projectId).
//   - Each entry is bound to userId + projectId.
//   - PortAllocator tracks allocated ports to prevent conflicts,
//     and excludes protected ports (3200 + MIMOX_PROTECTED_PORTS).
//   - State machine: starting → running | error | crashed;
//     running → stopping → stopped | crashed;
//     stopping → stopped | error; stopped → starting | error;
//     error → starting | stopped; crashed → starting | stopped.
//   - Orphan cleanup on platform shutdown (SIGINT/SIGTERM/exit).
//   - Health check: process alive + HTTP endpoint responds.

import { spawn, type ChildProcess } from "child_process";
import * as fs from "fs";
import * as path from "path";
import {
  spawnDetached,
  killTrackedProcess,
  killTrackedProcessAsync,
  stopAllTrackedProcessesAsync,
  listTrackedProcesses,
  getTrackedProcess,
  subscribeProcessOutput,
  isProtectedPort as kiloIsProtectedPort,
  registerProcessCleanupOnce,
} from "./kilo-runtime";
import {
  detectPreviewKind,
  resolveEntryPath,
  type PreviewFileRef,
  type PreviewKind,
} from "./preview-utils";
import { syncProjectToWorkspace } from "./kilo-workspace";
import { logger } from "./logger";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type PreviewSessionStatus =
  | "starting"
  | "running"
  | "stopping"
  | "stopped"
  | "error"
  | "crashed";

export interface PreviewSessionEntry {
  sessionId: string;
  projectId: string;
  userId: string;
  kind: "static" | "dev-server";
  mode: "static" | "dev-server";
  framework: string | null;
  script: string | null;
  status: PreviewSessionStatus;
  url: string | null;
  port: number | null;
  procId: string | null;
  dir: string | null;
  startedAt: string | null;
  stoppedAt: string | null;
  error: string | null;
  logs: string[];
  dirReady: boolean;
}

export interface PreviewSessionView {
  status: PreviewSessionStatus;
  mode: "static" | "dev-server" | null;
  url: string | null;
  port: number | null;
  error: string | null;
  logs: string[];
  script: string | null;
  framework: string | null;
  startedAt: string | null;
  stoppedAt: string | null;
}

// ---------------------------------------------------------------------------
// Port Allocator
// ---------------------------------------------------------------------------

const DEFAULT_PROTECTED_PORTS = new Set([3200]);

function loadProtectedPorts(): Set<number> {
  const ports = new Set<number>(DEFAULT_PROTECTED_PORTS);
  const env = process.env.MIMOX_PROTECTED_PORTS;
  if (env) {
    for (const part of env.split(",")) {
      const n = Number(part.trim());
      if (Number.isFinite(n) && n > 0 && n < 65536) ports.add(n);
    }
  }
  return ports;
}

const PROTECTED_PORTS = loadProtectedPorts();

interface PortAllocation {
  port: number;
  projectId: string;
  userId: string;
  sessionId: string;
  allocatedAt: number;
}

class PortAllocator {
  private allocations = new Map<number, PortAllocation>();
  private protectedPorts: Set<number>;

  constructor(protectedPorts: Set<number>) {
    this.protectedPorts = protectedPorts;
  }

  isProtected(port: number): boolean {
    return this.protectedPorts.has(port) || kiloIsProtectedPort(port);
  }

  isAllocated(port: number): boolean {
    return this.allocations.has(port);
  }

  getAllocation(port: number): PortAllocation | undefined {
    return this.allocations.get(port);
  }

  allocate(port: number, projectId: string, userId: string, sessionId: string): boolean {
    if (this.isProtected(port)) return false;
    if (this.allocations.has(port)) return false;
    this.allocations.set(port, {
      port, projectId, userId, sessionId, allocatedAt: Date.now(),
    });
    return true;
  }

  release(port: number): void {
    this.allocations.delete(port);
  }

  releaseBySession(sessionId: string): void {
    for (const [port, alloc] of this.allocations.entries()) {
      if (alloc.sessionId === sessionId) {
        this.allocations.delete(port);
      }
    }
  }

  releaseByProject(projectId: string): void {
    for (const [port, alloc] of this.allocations.entries()) {
      if (alloc.projectId === projectId) {
        this.allocations.delete(port);
      }
    }
  }

  getUsedPorts(): number[] {
    return Array.from(this.allocations.keys());
  }

  findFreePort(preferredRange: [number, number] = [3001, 65535]): number | null {
    const attempts = 100;
    for (let i = 0; i < attempts; i++) {
      const port = Math.floor(Math.random() * (preferredRange[1] - preferredRange[0] + 1)) + preferredRange[0];
      if (!this.isProtected(port) && !this.allocations.has(port)) {
        return port;
      }
    }
    for (let port = preferredRange[0]; port <= preferredRange[1]; port++) {
      if (!this.isProtected(port) && !this.allocations.has(port)) {
        return port;
      }
    }
    return null;
  }
}

const portAllocator = new PortAllocator(PROTECTED_PORTS);

// ---------------------------------------------------------------------------
// Preview Session Manager (Singleton)
// ---------------------------------------------------------------------------

interface PreviewManagerShape {
  sessions: Map<string, PreviewSessionEntry>;
  portAllocator: PortAllocator;
  cleanupRegistered: boolean;
}

const g = globalThis as unknown as { __mimoxPreviewManager?: PreviewManagerShape };
const managerState: PreviewManagerShape = (g.__mimoxPreviewManager ??= {
  sessions: new Map(),
  portAllocator,
  cleanupRegistered: false,
});

const MAX_LOG_LINES = 200;
const START_TIMEOUT_MS = Number(process.env.PREVIEW_START_TIMEOUT_MS || 60_000);
const INSTALL_TIMEOUT_MS = Number(process.env.PREVIEW_INSTALL_TIMEOUT_MS || 240_000);
const HEALTH_INTERVAL_MS = 600;

function pushLog(session: PreviewSessionEntry, line: string) {
  for (const part of line.split(/\r?\n/)) {
    const trimmed = part.trimEnd();
    if (!trimmed) continue;
    session.logs.push(trimmed);
    if (session.logs.length > MAX_LOG_LINES) session.logs.splice(0, session.logs.length - MAX_LOG_LINES);
  }
}

function sessionIdFor(projectId: string): string {
  return `preview:${projectId}`;
}

export class PreviewSessionManager {
  static instance(): PreviewSessionManager {
    return new PreviewSessionManager();
  }

  private constructor() {
    if (!managerState.cleanupRegistered) {
      managerState.cleanupRegistered = true;
      registerProcessCleanupOnce();

      const killAllPreviews = async () => {
        await this.stopAllSessions();
      };

      process.on("SIGINT", killAllPreviews);
      process.on("SIGTERM", killAllPreviews);
      process.on("exit", () => {
        for (const session of managerState.sessions.values()) {
          if (session.procId) {
            killTrackedProcess(session.procId);
          }
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Session queries
  // ---------------------------------------------------------------------------

  getSession(projectId: string): PreviewSessionEntry | null {
    return managerState.sessions.get(projectId) ?? null;
  }

  getSessionView(projectId: string): PreviewSessionView | null {
    const session = this.getSession(projectId);
    if (!session) return null;
    return this.toView(session);
  }

  listSessions(): PreviewSessionEntry[] {
    return Array.from(managerState.sessions.values());
  }

  private toView(session: PreviewSessionEntry): PreviewSessionView {
    return {
      status: session.status,
      mode: session.mode,
      url: session.url,
      port: session.port,
      error: session.error,
      logs: session.logs.slice(-40),
      script: session.script,
      framework: session.framework,
      startedAt: session.startedAt,
      stoppedAt: session.stoppedAt,
    };
  }

  private setStatus(session: PreviewSessionEntry, status: PreviewSessionStatus) {
    session.status = status;
    if (status === "stopped") session.stoppedAt = new Date().toISOString();
    if (status === "running" && !session.startedAt) session.startedAt = new Date().toISOString();
  }

  // ---------------------------------------------------------------------------
  // Start preview
  // ---------------------------------------------------------------------------

  async startPreview(projectId: string, userId: string): Promise<PreviewSessionEntry> {
    const existing = managerState.sessions.get(projectId);
    if (existing) {
      if (existing.status === "running" || existing.status === "starting") {
        return existing;
      }
      if (existing.procId) {
        await killTrackedProcessAsync(existing.procId).catch(() => {});
      }
      portAllocator.releaseBySession(sessionIdFor(projectId));
      managerState.sessions.delete(projectId);
    }

    const files: PreviewFileRef[] = await this.listProjectFiles(projectId);
    const kind: PreviewKind = detectPreviewKind(files);
    const dir = await syncProjectToWorkspace(projectId, userId);

    const session: PreviewSessionEntry = {
      sessionId: sessionIdFor(projectId),
      projectId,
      userId,
      kind: kind.kind,
      mode: kind.kind,
      framework: kind.framework,
      script: kind.script ?? null,
      status: "starting",
      url: null,
      port: null,
      procId: null,
      dir,
      startedAt: null,
      stoppedAt: null,
      error: null,
      logs: [],
      dirReady: true,
    };
    managerState.sessions.set(projectId, session);

    try {
      if (kind.kind === "static") {
        const entry = resolveEntryPath(files.map((f) => f.path));
        if (!entry) {
          this.setStatus(session, "error");
          session.error =
            "No entry page found. This project has no index.html — ask the AI Agent to create one (e.g. index.html with linked CSS/JS), or add it in the Explorer.";
          return session;
        }
        this.setStatus(session, "running");
        session.url = `/api/projects/${projectId}/preview`;
        session.startedAt = new Date().toISOString();
        pushLog(session, `[preview] static mode — serving ${entry} from project files`);
        return session;
      }

      // dev-server mode
      const packageJsonPath = path.join(dir, "package.json");
      const hasManifest = fs.existsSync(packageJsonPath);
      if (!hasManifest || !kind.script) {
        this.setStatus(session, "error");
        session.error =
          "No runnable dev/start script found in package.json. Add a \"dev\" or \"start\" script, or ask the AI Agent to set one up.";
        return session;
      }

      const nodeModules = path.join(dir, "node_modules");
      if (!fs.existsSync(nodeModules)) {
        pushLog(session, "[preview] installing dependencies (npm install)…");
        const procId = sessionIdFor(projectId) + ":install";
        const installResult = await this.runCommand(
          session, "npm", ["install", "--no-audit", "--no-fund"], dir,
          { ...process.env, CI: "1" }, INSTALL_TIMEOUT_MS, procId,
        );
        if (installResult.code !== 0) {
          this.setStatus(session, "error");
          session.error = installResult.timedOut
            ? `npm install timed out after ${Math.round(INSTALL_TIMEOUT_MS / 1000)}s. See logs below.`
            : `npm install failed (exit code ${installResult.code}). See logs below.`;
          return session;
        }
        pushLog(session, "[preview] dependencies installed");
      }

      // Allocate a free port
      let port = portAllocator.findFreePort();
      if (port === null) {
        this.setStatus(session, "error");
        session.error = "Could not allocate a port for the preview server.";
        return session;
      }
      if (!portAllocator.allocate(port, projectId, userId, session.sessionId)) {
        port = portAllocator.findFreePort();
        if (port === null) {
          this.setStatus(session, "error");
          session.error = "Could not allocate a port for the preview server.";
          return session;
        }
        portAllocator.allocate(port, projectId, userId, session.sessionId);
      }
      session.port = port;

      const extraArgs: string[] = [];
      if (kind.framework === "vite") extraArgs.push("--port", String(port), "--host", "127.0.0.1", "--strictPort");
      else if (kind.framework === "next") extraArgs.push("-p", String(port), "-H", "127.0.0.1");

      const npmArgs = ["run", kind.script, ...(extraArgs.length ? ["--", ...extraArgs] : [])];
      const url = `http://127.0.0.1:${port}/`;
      pushLog(session, `[preview] starting "${kind.script}" on ${url} …`);

      const procId = sessionIdFor(projectId) + ":server";
      let spawned: ReturnType<typeof spawnDetached>;
      try {
        spawned = spawnDetached(
          "npm",
          npmArgs,
          {
            id: procId,
            projectId,
            userId,
            cwd: dir,
            env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", BROWSER: "none", CI: "1" },
            detached: true,
            shell: process.platform === "win32",
            port,
            onOutput: (chunk) => pushLog(session, chunk.text),
          },
        );
      } catch (e) {
        portAllocator.release(port);
        session.port = null;
        this.setStatus(session, "error");
        session.error = `Failed to start dev server: ${e instanceof Error ? e.message : String(e)}`;
        return session;
      }
      session.procId = procId;

      const proc = spawned.proc as unknown as ChildProcess;
      proc.on("exit", (code) => {
        portAllocator.release(port);
        session.port = null;
        session.procId = null;
        pushLog(session, `[preview] dev server exited (code ${code})`);
        if (session.status === "running") {
          this.setStatus(session, "crashed");
          session.error = `Dev server stopped unexpectedly (exit code ${code}). See logs below.`;
          session.url = null;
        }
      });

      const healthy = await this.waitForHealth(url, START_TIMEOUT_MS, () => {
        const t = getTrackedProcess(procId);
        return Boolean(t && t.exitCode === null);
      });
      if (!healthy) {
        await killTrackedProcessAsync(procId).catch(() => {});
        portAllocator.release(port);
        session.port = null;
        session.procId = null;
        this.setStatus(session, "error");
        session.error =
          `Dev server did not respond within ${Math.round(START_TIMEOUT_MS / 1000)}s on port ${port}. It may still be compiling — check the logs below and restart.`;
        return session;
      }

      this.setStatus(session, "running");
      session.url = url;
      session.startedAt = new Date().toISOString();
      pushLog(session, `[preview] ready at ${url}`);
      return session;
    } catch (e) {
      if (session.port) { portAllocator.release(session.port); session.port = null; }
      this.setStatus(session, "error");
      session.error = e instanceof Error ? e.message : "Preview failed to start.";
      if (session.procId) await killTrackedProcessAsync(session.procId).catch(() => {});
      session.procId = null;
      return session;
    }
  }

  // ---------------------------------------------------------------------------
  // Stop preview
  // ---------------------------------------------------------------------------

  async stopPreview(projectId: string): Promise<PreviewSessionEntry | null> {
    const session = managerState.sessions.get(projectId);
    if (!session) return null;

    this.setStatus(session, "stopping");

    if (session.procId) {
      await killTrackedProcessAsync(session.procId).catch(() => {});
    }
    if (session.port) {
      portAllocator.release(session.port);
      session.port = null;
    }
    session.procId = null;
    session.url = null;
    this.setStatus(session, "stopped");
    session.stoppedAt = new Date().toISOString();
    pushLog(session, "[preview] stopped");

    return session;
  }

  // ---------------------------------------------------------------------------
  // Restart preview
  // ---------------------------------------------------------------------------

  async restartPreview(projectId: string, userId: string): Promise<PreviewSessionEntry> {
    await this.stopPreview(projectId);
    return this.startPreview(projectId, userId);
  }

  // ---------------------------------------------------------------------------
  // Delete session (cleanup)
  // ---------------------------------------------------------------------------

  async deleteSession(projectId: string): Promise<boolean> {
    const session = managerState.sessions.get(projectId);
    if (!session) return false;
    if (session.procId) {
      await killTrackedProcessAsync(session.procId).catch(() => {});
    }
    if (session.port) {
      portAllocator.release(session.port);
    }
    managerState.sessions.delete(projectId);
    portAllocator.releaseBySession(sessionIdFor(projectId));
    return true;
  }

  // ---------------------------------------------------------------------------
  // Stop all sessions (orphan cleanup on platform shutdown)
  // ---------------------------------------------------------------------------

  async stopAllSessions(): Promise<void> {
    const sessions = Array.from(managerState.sessions.values());
    await Promise.all(sessions.map(async (s) => {
      if (s.procId) {
        await killTrackedProcessAsync(s.procId).catch(() => {});
      }
      if (s.port) portAllocator.release(s.port);
      s.procId = null;
      s.port = null;
      s.url = null;
      this.setStatus(s, "stopped");
      s.stoppedAt = new Date().toISOString();
    }));
  }

  // ---------------------------------------------------------------------------
  // Reap orphaned sessions (process died but registry not updated)
  // ---------------------------------------------------------------------------

  reapOrphanedSessions(): { reaped: number; crashed: number } {
    let reaped = 0;
    let crashed = 0;
    const now = Date.now();
    const ttl = Number(process.env.MIMOX_PREVIEW_TTL_MS || "3600000");

    for (const [projectId, session] of managerState.sessions) {
      if (session.status === "stopped" || session.status === "error") {
        if (session.stoppedAt && now - new Date(session.stoppedAt).getTime() > ttl) {
          managerState.sessions.delete(projectId);
          portAllocator.releaseBySession(session.sessionId);
          reaped++;
        }
        continue;
      }

      if (session.status === "running" || session.status === "starting") {
        if (session.procId) {
          const tracked = getTrackedProcess(session.procId);
          if (!tracked || tracked.exitCode !== null) {
            this.setStatus(session, "crashed");
            session.error = `Preview process exited unexpectedly (code ${tracked?.exitCode ?? "unknown"}).`;
            session.url = null;
            session.procId = null;
            if (session.port) { portAllocator.release(session.port); session.port = null; }
            crashed++;
          }
        } else {
          this.setStatus(session, "crashed");
          session.error = "Preview process is not tracked.";
          session.url = null;
          crashed++;
        }
      }
    }

    return { reaped, crashed };
  }

  // ---------------------------------------------------------------------------
  // Health check
  // ---------------------------------------------------------------------------

  async healthCheck(projectId: string): Promise<{ healthy: boolean; session: PreviewSessionView | null; detail: string }> {
    const session = this.getSession(projectId);
    if (!session) {
      return { healthy: false, session: null, detail: "No preview session found." };
    }

    if (session.status !== "running" || !session.url || !session.port) {
      return { healthy: false, session: this.toView(session), detail: `Session status is ${session.status}.` };
    }

    if (session.procId) {
      const tracked = getTrackedProcess(session.procId);
      if (!tracked || tracked.exitCode !== null) {
        this.setStatus(session, "crashed");
        session.error = `Preview process exited (code ${tracked?.exitCode ?? "unknown"}).`;
        session.url = null;
        session.procId = null;
        if (session.port) { portAllocator.release(session.port); session.port = null; }
        return { healthy: false, session: this.toView(session), detail: "Process crashed." };
      }
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(session.url, { signal: controller.signal, redirect: "manual" });
      clearTimeout(timer);
      if (res.status < 500) {
        return { healthy: true, session: this.toView(session), detail: "OK" };
      }
      return { healthy: false, session: this.toView(session), detail: `HTTP ${res.status}` };
    } catch (e) {
      return { healthy: false, session: this.toView(session), detail: `Health check failed: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  // ---------------------------------------------------------------------------
  // Port management API
  // ---------------------------------------------------------------------------

  getPortAllocation(port: number): { port: number; projectId: string; userId: string; sessionId: string } | null {
    const alloc = portAllocator.getAllocation(port);
    if (!alloc) return null;
    return { port: alloc.port, projectId: alloc.projectId, userId: alloc.userId, sessionId: alloc.sessionId };
  }

  getUsedPorts(): { port: number; projectId: string; userId: string; sessionId: string }[] {
    return portAllocator.getUsedPorts().map((p) => {
      const a = portAllocator.getAllocation(p)!;
      return { port: a.port, projectId: a.projectId, userId: a.userId, sessionId: a.sessionId };
    });
  }

  isPortProtected(port: number): boolean {
    return portAllocator.isProtected(port);
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private async listProjectFiles(projectId: string): Promise<PreviewFileRef[]> {
    const { listProjectFiles } = await import("./project-files");
    return listProjectFiles(projectId);
  }

  private async runCommand(
    session: PreviewSessionEntry,
    command: string,
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
    timeoutMs: number,
    procId: string,
  ): Promise<{ code: number; timedOut: boolean }> {
    return new Promise((resolve) => {
      const unsub = subscribeProcessOutput(procId, (chunk) => {
        pushLog(session, chunk.text);
      });
      let settled = false;
      const finish = (code: number, timedOut = false) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unsub?.();
        resolve({ code, timedOut });
      };
      const timer = setTimeout(() => {
        pushLog(session, `[preview] timed out after ${Math.round(timeoutMs / 1000)}s: ${command} ${args.join(" ")}`);
        killTrackedProcess(procId);
        finish(-1, true);
      }, timeoutMs);
      const entry = getTrackedProcess(procId);
      if (!entry || !entry.proc) {
        pushLog(session, `[preview] process ${procId} not found`);
        finish(-1);
        return;
      }
      const proc = entry.proc;
      proc.on("error", (e) => {
        pushLog(session, `[preview] failed to spawn ${command}: ${e.message}`);
        finish(-1);
      });
      proc.on("exit", (code) => finish(code ?? -1));
    });
  }

  private async waitForHealth(url: string, timeoutMs: number, isAlive: () => boolean): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!isAlive()) return false;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        const res = await fetch(url, { signal: controller.signal, redirect: "manual" });
        clearTimeout(timer);
        if (res.status < 500) return true;
      } catch {}
      await new Promise((r) => setTimeout(r, HEALTH_INTERVAL_MS));
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Singleton instance
// ---------------------------------------------------------------------------

export const previewManager = PreviewSessionManager.instance();
