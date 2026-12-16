import { spawn, execFile, type ChildProcess } from "child_process";
import * as fs from "fs";
import * as net from "net";
import * as path from "path";
import * as os from "os";
import { listProjectFiles, readProjectFile } from "./project-files";
import { syncProjectToWorkspace } from "./kilo-workspace";
import {
  detectPreviewKind,
  mimeTypeFor,
  resolveEntryPath,
  rewriteHtmlAssets,
  safeAssetPath,
  type PreviewKind,
} from "./preview-utils";
import {
  spawnDetached,
  killTrackedProcess,
  killTrackedProcessAsync,
  stopAllTrackedProcesses,
  listTrackedProcesses,
  getTrackedProcess,
  subscribeProcessOutput,
  drainProcessOutput,
  registerProcessCleanupOnce,
} from "./kilo-runtime";
import { logger } from "./logger";

// ---------------------------------------------------------------------------
// Preview engine
//
// Two modes:
//  - static:     the project is plain HTML/CSS/JS. Files are served
//                directly from the database through authenticated API
//                routes.
//  - dev-server: the project has a package.json dev/start script. The DB
//                files are mirrored to the project workspace, `npm install`
//                runs once if needed, and the dev script is spawned
//                DETACHED on a free loopback port with PORT set. The
//                detached process is independent of the Next.js main
//                process — killing it never affects the platform.
// ---------------------------------------------------------------------------

export type PreviewStatus = "stopped" | "starting" | "running" | "error";

export interface PreviewSession {
  projectId: string;
  userId: string;
  status: PreviewStatus;
  kind: PreviewKind;
  mode: "static" | "dev-server";
  url: string | null;
  port: number | null;
  procId: string | null;        // tracked process id (not ChildProcess directly)
  dir: string | null;
  script: string | null;
  framework: string | null;
  startedAt: string | null;
  error: string | null;
  logs: string[];
  dirReady: boolean;
  starting: Promise<PreviewSession> | null;
}

interface PreviewRegistryShape {
  sessions: Map<string, PreviewSession>;
  cleanupRegistered: boolean;
}

const g = globalThis as unknown as { __mimoxPreview?: PreviewRegistryShape };
const registry: PreviewRegistryShape = (g.__mimoxPreview ??= {
  sessions: new Map(),
  cleanupRegistered: false,
});

const MAX_LOG_LINES = 80;
const START_TIMEOUT_MS = Number(process.env.PREVIEW_START_TIMEOUT_MS || 60_000);
const INSTALL_TIMEOUT_MS = Number(process.env.PREVIEW_INSTALL_TIMEOUT_MS || 240_000);
const HEALTH_INTERVAL_MS = 600;
const PLATFORM_PORT = 3200;

function pushLog(session: PreviewSession, line: string) {
  for (const part of line.split(/\r?\n/)) {
    const trimmed = part.trimEnd();
    if (!trimmed) continue;
    session.logs.push(trimmed);
    if (session.logs.length > MAX_LOG_LINES) session.logs.splice(0, session.logs.length - MAX_LOG_LINES);
  }
}

function registerCleanupOnce() {
  if (registry.cleanupRegistered) return;
  registry.cleanupRegistered = true;
  const killAll = () => {
    for (const session of registry.sessions.values()) {
      if (session.procId) killTrackedProcess(session.procId);
    }
  };
  process.on("exit", killAll);
  process.on("SIGINT", killAll);
  process.on("SIGTERM", killAll);
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHealth(url: string, timeoutMs: number, isAlive: () => boolean): Promise<boolean> {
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

async function runCommand(
  session: PreviewSession,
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

export function staticPreviewUrl(projectId: string): string {
  return `/api/projects/${projectId}/preview`;
}

export async function getPreviewSession(projectId: string): Promise<PreviewSession | null> {
  const session = registry.sessions.get(projectId);
  if (!session) return null;
  if (session.status === "running" && session.mode === "dev-server" && session.procId) {
    const tracked = getTrackedProcess(session.procId);
    if (tracked && tracked.exitCode !== null) {
      session.status = "error";
      session.error = `Dev server stopped unexpectedly (exit code ${tracked.exitCode}). See logs below.`;
      session.procId = null;
      session.url = null;
    }
  }
  return session;
}

export async function startPreview(projectId: string, userId: string): Promise<PreviewSession> {
  registerProcessCleanupOnce();
  const existing = registry.sessions.get(projectId);
  if (existing) {
    if (existing.status === "running" || existing.status === "starting") {
      if (existing.starting) await existing.starting.catch(() => null);
      const current = registry.sessions.get(projectId);
      if (current && (current.status === "running" || current.mode === "static")) return current;
    }
    if (existing.procId) await killTrackedProcessAsync(existing.procId);
    registry.sessions.delete(projectId);
  }

  const files = await listProjectFiles(projectId);
  const kind = detectPreviewKind(files);
  const dir = await syncProjectToWorkspace(projectId, userId);

  const session: PreviewSession = {
    projectId, userId, status: "starting", kind, mode: kind.kind,
    url: null, port: null, procId: null, dir, script: kind.script ?? null,
    framework: kind.framework, startedAt: null, error: null, logs: [],
    dirReady: true, starting: null,
  };
  registry.sessions.set(projectId, session);

  const starting = (async (): Promise<PreviewSession> => {
    try {
      if (kind.kind === "static") {
        const entry = resolveEntryPath(files.map((f) => f.path));
        if (!entry) {
          session.status = "error";
          session.error =
            "No entry page found. This project has no index.html — ask the AI Agent to create one (e.g. index.html with linked CSS/JS), or add it in the Explorer.";
          return session;
        }
        session.status = "running";
        session.url = staticPreviewUrl(projectId);
        session.startedAt = new Date().toISOString();
        pushLog(session, `[preview] static mode — serving ${entry} from project files`);
        return session;
      }

      // dev-server mode
      const packageJsonPath = path.join(dir, "package.json");
      const hasManifest = fs.existsSync(packageJsonPath);
      if (!hasManifest || !kind.script) {
        session.status = "error";
        session.error = "No runnable dev/start script found in package.json. Add a \"dev\" or \"start\" script, or ask the AI Agent to set one up.";
        return session;
      }

      const nodeModules = path.join(dir, "node_modules");
      if (!fs.existsSync(nodeModules)) {
        pushLog(session, "[preview] installing dependencies (npm install)…");
        const procId = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
        const install = await new Promise<{ code: number; timedOut: boolean }>((resolve) => {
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
            pushLog(session, `[preview] timed out after ${Math.round(INSTALL_TIMEOUT_MS / 1000)}s: npm install`);
            killTrackedProcess(procId);
            finish(-1, true);
          }, INSTALL_TIMEOUT_MS);
          const spawnOpts = {
            id: procId,
            projectId,
            userId,
            command: "npm",
            args: ["install", "--no-audit", "--no-fund"],
            cwd: dir,
            env: { ...process.env, CI: "1" },
            detached: true,
            shell: process.platform === "win32",
          };
          try {
            const spawned = spawnDetached(
              spawnOpts.command,
              spawnOpts.args,
              { id: spawnOpts.id, projectId: spawnOpts.projectId, detached: spawnOpts.detached, shell: spawnOpts.shell, env: spawnOpts.env, cwd: spawnOpts.cwd, onOutput: (chunk) => pushLog(session, chunk.text) },
            );
            const proc = spawned.proc as unknown as ChildProcess;
            proc.on("error", (e) => { pushLog(session, `[preview] failed to spawn npm: ${e.message}`); finish(-1); });
            proc.on("exit", (code) => finish(code ?? -1));
          } catch (e: any) {
            pushLog(session, `[preview] failed to spawn npm install: ${e.message}`);
            finish(-1);
          }
        });
        if (install.code !== 0) {
          session.status = "error";
          session.error = install.timedOut
            ? `npm install timed out after ${Math.round(INSTALL_TIMEOUT_MS / 1000)}s. See logs below.`
            : `npm install failed (exit code ${install.code}). See logs below.`;
          return session;
        }
        pushLog(session, "[preview] dependencies installed");
      }

      // Allocate a free port. The platform-port guard is enforced centrally
      // inside spawnDetached (assertPortNotProtected) so no project process
      // can ever bind port 3200.
      let port = 0;
      let attempts = 0;
      while (attempts < 10) {
        attempts++;
        try {
          port = await getFreePort();
        } catch {
          port = 0;
        }
        if (port !== 0) break;
      }
      if (port === 0) {
        session.status = "error";
        session.error = "Could not allocate a port for the preview server.";
        return session;
      }
      session.port = port;

      const extraArgs: string[] = [];
      if (kind.framework === "vite") extraArgs.push("--port", String(port), "--host", "127.0.0.1", "--strictPort");
      else if (kind.framework === "next") extraArgs.push("-p", String(port), "-H", "127.0.0.1");

      const npmArgs = ["run", kind.script, ...(extraArgs.length ? ["--", ...extraArgs] : [])];
      const url = `http://127.0.0.1:${port}/`;
      pushLog(session, `[preview] starting "${kind.script}" on ${url} …`);

      const procId = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
      let spawned: ReturnType<typeof spawnDetached>;
      try {
        spawned = spawnDetached(
          "npm",
          npmArgs,
          {
            id: procId,
            projectId,
            cwd: dir,
            env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", BROWSER: "none", CI: "1" },
            detached: true,
            shell: process.platform === "win32",
            port,
            onOutput: (chunk) => pushLog(session, chunk.text),
          },
        );
      } catch (e: any) {
        session.status = "error";
        session.error = `Failed to start dev server: ${e.message}`;
        return session;
      }
      session.procId = procId;

      const proc = spawned.proc as unknown as ChildProcess;
      proc.on("exit", (code) => {
        pushLog(session, `[preview] dev server exited (code ${code})`);
        if (session.status === "running") {
          session.status = "error";
          session.error = `Dev server stopped unexpectedly (exit code ${code}). See logs below.`;
          session.procId = null;
          session.url = null;
        }
      });

      const healthy = await waitForHealth(url, START_TIMEOUT_MS, () => {
        const t = getTrackedProcess(procId);
        return Boolean(t && t.exitCode === null);
      });
      if (!healthy) {
        await killTrackedProcessAsync(procId);
        session.status = "error";
        session.error =
          `Dev server did not respond within ${Math.round(START_TIMEOUT_MS / 1000)}s on port ${port}. It may still be compiling — check the logs below and restart.`;
        session.procId = null;
        return session;
      }

      session.status = "running";
      session.url = url;
      session.startedAt = new Date().toISOString();
      pushLog(session, `[preview] ready at ${url}`);
      return session;
    } catch (e) {
      session.status = "error";
      session.error = e instanceof Error ? e.message : "Preview failed to start.";
      if (session.procId) await killTrackedProcessAsync(session.procId);
      session.procId = null;
      return session;
    } finally {
      session.starting = null;
    }
  })();

  session.starting = starting;
  await starting;
  return session;
}

export async function stopPreview(projectId: string): Promise<PreviewSession | null> {
  const session = registry.sessions.get(projectId);
  if (!session) return null;
  if (session.starting) await session.starting.catch(() => null);
  const current = registry.sessions.get(projectId);
  if (current?.procId) await killTrackedProcessAsync(current.procId);
  registry.sessions.delete(projectId);
  return current ?? null;
}

export function previewSessionView(session: PreviewSession | null) {
  if (!session) {
    return { status: "stopped" as PreviewStatus, mode: null, url: null, port: null, error: null, logs: [], script: null, framework: null, startedAt: null };
  }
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
  };
}

// ---------------------------------------------------------------------------
// Static serving (from DB — always current, ownership enforced by routes)
// ---------------------------------------------------------------------------

export interface StaticAsset {
  content: string;
  contentType: string;
  servedPath: string;
}

export async function serveStaticAsset(projectId: string, rawPath: string | null): Promise<StaticAsset> {
  const files = await listProjectFiles(projectId);
  const paths = files.map((f) => f.path);

  let rel: string | null = rawPath ? safeAssetPath(rawPath) : null;
  if (rawPath !== null && rawPath !== "" && rel === null) {
    throw new PreviewHttpError(400, "Invalid asset path.");
  }

  if (!rel) {
    const entry = resolveEntryPath(paths);
    if (!entry) {
      throw new PreviewHttpError(
        404,
        "No entry page found. This project has no index.html — ask the AI Agent to create one, or add it in the Explorer."
      );
    }
    rel = entry;
  } else if (!paths.includes(rel)) {
    const dirIndex = `${rel}/index.html`;
    if (paths.includes(dirIndex)) {
      rel = dirIndex;
    } else {
      throw new PreviewHttpError(404, `File not found in preview: ${rel}`);
    }
  }

  const file = await readProjectFile(projectId, rel);
  if (!file) throw new PreviewHttpError(404, `File not found in preview: ${rel}`);

  const contentType = mimeTypeFor(rel);
  let content = file.content ?? "";
  if (contentType.startsWith("text/html")) {
    const dirPart = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/") + 1) : "";
    const base = `/api/projects/${projectId}/preview/${dirPart}`;
    content = rewriteHtmlAssets(content, base);
  }
  return { content, contentType, servedPath: rel };
}

export class PreviewHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
