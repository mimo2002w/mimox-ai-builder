import { spawn, execFile, execFileSync, type ChildProcess } from "child_process";
import { existsSync } from "fs";
import * as path from "path";
import * as os from "os";
import { logger } from "./logger";

const KILO_BIN = process.platform === "win32" ? "kilo.cmd" : "kilo";

// ---------------------------------------------------------------------------
// Process registry — tracks every project-spawned process so it can be
// monitored, streamed, and killed independently of the Next.js main process.
// Lives on globalThis to survive dev-mode module reloads.
// ---------------------------------------------------------------------------

export interface TrackedProcess {
  id: string;
  pid: number | null;
  ppid: number;
  command: string;
  args: string[];
  cwd: string;
  projectId?: string;
  userId?: string;
  status: "started" | "running" | "exited" | "killed" | "error";
  exitCode: number | null;
  startedAt: number;
  finishedAt: number | null;
  proc: ChildProcess | null;
  detached: boolean;
  output: string[];
  killed: boolean;
}

interface ProcEntry extends TrackedProcess {
  listeners: Set<(chunk: { stream: "stdout" | "stderr"; text: string }) => void>;
}

const g = globalThis as unknown as { __mimoxProcesses?: Map<string, ProcEntry> };
const procRegistry: Map<string, ProcEntry> = (g.__mimoxProcesses ??= new Map());

const MAX_OUTPUT_LINES = 2000;

function pushOutput(entry: ProcEntry, stream: "stdout" | "stderr", text: string) {
  for (const line of text.split(/\r?\n/)) {
    if (line === "") continue;
    entry.output.push(`[${stream}] ${line}`);
    if (entry.output.length > MAX_OUTPUT_LINES) entry.output.splice(0, entry.output.length - MAX_OUTPUT_LINES);
  }
  for (const fn of entry.listeners) {
    try { fn({ stream, text }); } catch {}
  }
}

function finishProcess(entry: ProcEntry, code: number | null, killed: boolean) {
  if (entry.status === "exited" || entry.status === "killed" || entry.status === "error") return;
  entry.status = killed ? "killed" : "exited";
  entry.exitCode = code ?? (killed ? -1 : 1);
  entry.finishedAt = Date.now();
  entry.killed = killed;
  const exitChunk = { stream: "stdout" as const, text: `\n[process] exited (code ${entry.exitCode}${killed ? " — killed" : ""})\n` };
  for (const fn of entry.listeners) {
    try { fn(exitChunk); } catch {}
  }
  entry.listeners.clear();
}

export function listTrackedProcesses(): TrackedProcess[] {
  const out: TrackedProcess[] = [];
  for (const e of procRegistry.values()) {
    out.push({
      id: e.id, pid: e.pid, ppid: e.ppid, command: e.command, args: e.args, cwd: e.cwd,
      status: e.status, exitCode: e.exitCode, startedAt: e.startedAt, finishedAt: e.finishedAt,
      detached: e.detached, output: [...e.output], killed: e.killed, proc: e.proc,
    });
  }
  return out;
}

export function getTrackedProcess(id: string): TrackedProcess | undefined {
  const e = procRegistry.get(id);
  if (!e) return undefined;
  return {
    id: e.id, pid: e.pid, ppid: e.ppid, command: e.command, args: e.args, cwd: e.cwd,
    status: e.status, exitCode: e.exitCode, startedAt: e.startedAt, finishedAt: e.finishedAt,
    detached: e.detached, output: [...e.output], killed: e.killed, proc: e.proc,
  };
}

export function subscribeProcessOutput(
  id: string,
  onChunk: (chunk: { stream: "stdout" | "stderr"; text: string }) => void,
): (() => void) | null {
  const entry = procRegistry.get(id);
  if (!entry) return null;
  entry.listeners.add(onChunk);
  return () => { entry.listeners.delete(onChunk); };
}

export function drainProcessOutput(id: string): string[] {
  const e = procRegistry.get(id);
  if (!e) return [];
  return [...e.output];
}

export function killTrackedProcess(id: string): boolean {
  const entry = procRegistry.get(id);
  if (!entry) return false;
  if (entry.status === "exited" || entry.status === "killed" || entry.status === "error") return true;
  const proc = entry.proc;
  if (proc && proc.pid) {
    killProcessTreeSync(proc);
  } else {
    try { proc?.kill(); } catch {}
  }
  entry.killed = true;
  return true;
}

export async function killTrackedProcessAsync(id: string): Promise<boolean> {
  const entry = procRegistry.get(id);
  if (!entry) return false;
  if (entry.status === "exited" || entry.status === "killed" || entry.status === "error") return true;
  const proc = entry.proc;
  if (proc && proc.pid) {
    await killProcessTree(proc);
  } else {
    try { proc?.kill(); } catch {}
  }
  entry.killed = true;
  return true;
}

export function stopAllTrackedProcesses() {
  for (const entry of procRegistry.values()) {
    if (entry.status === "running" && entry.proc) killProcessTreeSync(entry.proc);
  }
  procRegistry.clear();
}
export async function stopAllTrackedProcessesAsync(): Promise<void> {
  await Promise.all(
    [...procRegistry.values()].map(async (entry) => {
      if (entry.status === "running" && entry.proc) {
        await killProcessTree(entry.proc);
      }
    }),
  );
  procRegistry.clear();
}

// ---------------------------------------------------------------------------
// Orphan / zombie reaping
// ---------------------------------------------------------------------------

/**
 * Reaps tracked processes whose underlying ChildProcess has already exited but
 * whose registry entry was not yet terminalised (e.g. detached processes
 * whose exit event did not fire). Also removes terminalised entries older than
 * `MIMOX_PROCESS_TTL_MS` (default 1h) to bound registry growth.
 * Never kills running processes — active project processes are left alone.
 */
export function reapOrphanedProcesses(): { reaped: number; terminalised: number; errors: string[] } {
  const errors: string[] = [];
  let reaped = 0;
  let terminalised = 0;
  const now = Date.now();
  const ttl = Number(process.env.MIMOX_PROCESS_TTL_MS || "3600000");

  for (const [id, entry] of procRegistry) {
    try {
      if (entry.status === "exited" || entry.status === "killed" || entry.status === "error") {
        if (entry.finishedAt && now - entry.finishedAt > ttl) {
          procRegistry.delete(id);
          reaped++;
        }
        continue;
      }

      const proc = entry.proc;
      if (proc && proc.exitCode !== null) {
        finishProcess(entry, proc.exitCode, proc.killed ?? false);
        terminalised++;
        continue;
      }

      // Detached process no longer alive → terminalise.
      if (entry.detached && proc && !isProcessAlive(proc)) {
        finishProcess(entry, proc.exitCode ?? null, proc.killed ?? false);
        terminalised++;
      }
    } catch (e: any) {
      errors.push(`${id}: ${e?.message || String(e)}`);
    }
  }

  return { reaped, terminalised, errors };
}

/**
 * Reports when the tracked-process count exceeds the configured limit.
 * Does not kill anything; callers may refuse new spawns when over limit.
 */
export function processCountOverLimit(): { over: boolean; count: number; limit: number } {
  const limit = Number(process.env.MIMOX_MAX_TRACKED_PROCESSES || "500");
  const count = procRegistry.size;
  return { over: count > limit, count, limit };
}

// ---------------------------------------------------------------------------
// Improved killProcessTree — waits for taskkill completion on Windows,
// retries if needed, prevents orphaned processes.
// ---------------------------------------------------------------------------

export async function killProcessTree(proc: ChildProcess | null | undefined): Promise<void> {
  if (!proc?.pid) {
    try { proc?.kill(); } catch {}
    return;
  }
  const pid = String(proc.pid);
  if (process.platform === "win32") {
    // taskkill /T /F kills the whole tree. Wait for it to complete.
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        execFileSync("taskkill", ["/pid", pid, "/T", "/F"], { windowsHide: true });
        break;
      } catch (e) {
        lastErr = e;
        // process may already be gone
        try {
          if (proc.exitCode !== null) break;
        } catch {}
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    // Confirm the process is dead; if not, force again.
    try {
      if (!proc.killed && proc.exitCode === null) {
        execFileSync("taskkill", ["/pid", pid, "/T", "/F"], { windowsHide: true });
      }
    } catch {}
    try { proc.kill(); } catch {}
    // Give the OS a moment to reap, then verify.
    await new Promise((r) => setTimeout(r, 800));
    try {
      if (!proc.killed && proc.exitCode === null) {
        logger.warn("process_tree_still_alive", { pid, command: proc.spawnfile || "unknown", lastErr });
        execFileSync("taskkill", ["/pid", pid, "/T", "/F"], { windowsHide: true });
      }
    } catch {}
  } else {
    try { proc.kill("SIGTERM"); } catch {}
    await new Promise((r) => setTimeout(r, 1500));
    try {
      if (!proc.killed && proc.exitCode === null) {
        proc.kill("SIGKILL");
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
}

// Synchronous variant used internally when we must wait for tree death.
export function killProcessTreeSync(proc: ChildProcess): void {
  if (!proc?.pid) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { windowsHide: true });
    } catch {}
    try { proc.kill(); } catch {}
  } else {
    try { proc.kill("SIGTERM"); } catch {}
    setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} }, 3000).unref?.();
  }
}

export function isProcessAlive(proc: ChildProcess | null | undefined): boolean {
  if (!proc) return false;
  if (proc.exitCode !== null) return false;
  if (proc.killed) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Port protection — reserve port 3200 for the platform, prevent projects
// from binding to it.
// ---------------------------------------------------------------------------

const PROTECTED_PORTS = new Set([3200]);

export function isProtectedPort(port: number): boolean {
  return PROTECTED_PORTS.has(port);
}

export function assertPortNotProtected(port: number): void {
  if (isProtectedPort(port)) {
    throw new Error(`Port ${port} is reserved for the MIMOX platform and cannot be used by project processes.`);
  }
}

// ---------------------------------------------------------------------------
// Windows command resolution — npm, npx, node etc. may exist as .cmd
// wrappers on Windows. Spawning "npm" with shell=false works because
// Windows resolves PATHEXT, but for shell built-ins and .bat/.cmd scripts
// we need shell=true. We never strip shell:true blindly.
// ---------------------------------------------------------------------------

const WINDOWS_SHELL_BUILTINS = new Set(["dir", "copy", "del", "md", "cd", "cls", "echo", "set", "path", "rem", "exit", "npm", "npx", "node", "nx", "pnpm", "yarn", "bun"]);

function needsWindowsShell(command: string): boolean {
  const lower = command.toLowerCase();
  if (lower.endsWith(".cmd") || lower.endsWith(".bat")) return true;
  const base = lower.replace(/\.exe$/i, "");
  return WINDOWS_SHELL_BUILTINS.has(base);
}

function resolveWindowsCommand(command: string): string {
  // npm and npx on Windows are typically npm.cmd / npx.cmd. Spawning them
  // directly with shell=false works fine via PATHEXT resolution, so we keep
  // the command as-is and only set shell=true for true shell built-ins.
  return command;
}

// ---------------------------------------------------------------------------
// spawnDetached — spawn a process detached from the Next.js main process so
// that killing the project process never affects the platform.
// ---------------------------------------------------------------------------

export interface SpawnOptions {
  id?: string;
  projectId?: string;
  userId?: string;
  detached?: boolean;
  shell?: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  onOutput?: (chunk: { stream: "stdout" | "stderr"; text: string }) => void;
  // When the spawned process binds a TCP port, assert it is not a protected
  // platform port (e.g. 3200). Enforced centrally here so every caller
  // (preview, terminal, agent) is covered, not just the preview server.
  port?: number;
}

export function spawnDetached(
  command: string,
  args: string[],
  opts: SpawnOptions = {},
): TrackedProcess {
  if (opts.port !== undefined) {
    assertPortNotProtected(opts.port);
  }
  const id = opts.id || (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const startedAt = Date.now();

  // Decide shell usage: on Windows, shell=true only for shell built-ins or
  // .cmd/.bat files. For npm/node/npx/etc. use shell=false so Windows
  // resolves them via PATHEXT without a cmd.exe wrapper. Never remove shell
  // arbitrarily — it is required for built-ins.
  let useShell = opts.shell ?? false;
  if (process.platform === "win32" && !useShell) {
    useShell = needsWindowsShell(command);
  }

  const resolvedCommand = process.platform === "win32" ? resolveWindowsCommand(command) : command;

  const spawnOpts: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    stdio: ("ignore" | "pipe")[];
    detached: boolean;
    shell?: boolean;
    windowsHide: boolean;
  } = {
    cwd: opts.cwd,
    env: opts.env ?? { ...process.env },
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform === "win32" ? false : (opts.detached ?? true),
    windowsHide: true,
  };
  if (useShell) spawnOpts.shell = true;

  let proc: ChildProcess;
  try {
    proc = spawn(resolvedCommand, args, spawnOpts);
  } catch (e: any) {
    const entry: ProcEntry = {
      id, pid: null, ppid: process.pid, command: resolvedCommand, args, cwd: opts.cwd ?? process.cwd(),
      projectId: opts.projectId,
      userId: opts.userId,
      status: "error", exitCode: 1, startedAt, finishedAt: Date.now(),
      proc: null, detached: false, output: [], killed: false, listeners: new Set(),
    };
    pushOutput(entry, "stderr", `[process] failed to spawn ${resolvedCommand}: ${e?.message || "spawn error"}`);
    procRegistry.set(id, entry);
    logger.error("process_spawn_failed", { id, command: resolvedCommand, args, cwd: opts.cwd, error: e?.message });
    throw e;
  }

  const entry: ProcEntry = {
    id, pid: proc.pid ?? null, ppid: process.pid, command: resolvedCommand, args,
    cwd: opts.cwd ?? process.cwd(),
    projectId: opts.projectId,
    userId: opts.userId,
    status: "running", exitCode: null, startedAt, finishedAt: null,
    proc, detached: opts.detached ?? true, output: [], killed: false,
    listeners: new Set(),
  };
  procRegistry.set(id, entry);

  if (opts.onOutput) entry.listeners.add(opts.onOutput);

  const finish = (code: number | null, killed: boolean) => {
    finishProcess(entry, code, killed);
    try { proc.stdout?.removeAllListeners("data"); } catch {}
    try { proc.stderr?.removeAllListeners("data"); } catch {}
    try { proc.removeAllListeners("exit"); } catch {}
    try { proc.removeAllListeners("error"); } catch {}
  };

  proc.stdout?.on("data", (d) => pushOutput(entry, "stdout", d.toString()));
  proc.stderr?.on("data", (d) => pushOutput(entry, "stderr", d.toString()));
  proc.on("error", (e) => {
    pushOutput(entry, "stderr", `[process] spawn error: ${e.message}`);
    logger.error("process_error", { id, pid: proc.pid, command: resolvedCommand, error: e.message });
    finish(1, false);
  });
  proc.on("exit", (code) => finish(typeof code === "number" ? code : 1, false));

  const { listeners: _listeners, ...rest } = entry;
  logger.info("process_spawned", { id, pid: proc.pid, command: resolvedCommand, args, cwd: opts.cwd, detached: spawnOpts.detached, shell: useShell });
  return rest;
}

// ---------------------------------------------------------------------------
// resolveGitBashPath / kiloShellEnv — unchanged from original.
// ---------------------------------------------------------------------------

let cachedGitBash: string | null | undefined;
export function resolveGitBashPath(): string | null {
  if (process.platform !== "win32") return null;
  if (cachedGitBash !== undefined) return cachedGitBash;
  const candidates = [
    process.env.MIMOX_KILO_SHELL,
    process.env.KILO_GIT_BASH_PATH,
    path.join(process.env.ProgramFiles || "C:\\Program Files", "Git", "bin", "bash.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Git", "bin", "bash.exe"),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe") : null,
  ].filter((p): p is string => Boolean(p));
  cachedGitBash = candidates.find((p) => existsSync(/*turbopackIgnore: true*/ p)) ?? null;
  return cachedGitBash;
}

export function kiloShellEnv(): Record<string, string> {
  const gitBash = resolveGitBashPath();
  if (!gitBash) return {};
  const env: Record<string, string> = {};
  if (!process.env.KILO_CONFIG_CONTENT) {
    env.KILO_CONFIG_CONTENT = JSON.stringify({ shell: gitBash });
  }
  if (!process.env.KILO_GIT_BASH_PATH) env.KILO_GIT_BASH_PATH = gitBash;
  return env;
}

// ---------------------------------------------------------------------------
// startKiloServer — spawns kilo serve detached from the Next.js process.
// ---------------------------------------------------------------------------

export async function startKiloServer(workspace: string, password: string) {
  const proc = spawn(KILO_BIN, ["serve", "--port", "0", "--hostname", "127.0.0.1"], {
    cwd: workspace,
    env: { ...process.env, ...kiloShellEnv(), KILO_SERVER_PASSWORD: password },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
    shell: process.platform === "win32",
    windowsHide: true,
  });
  const url = await new Promise<string>((resolve, reject) => {
    let out = "";
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void killProcessTree(proc);
      reject(err);
    };
    proc.on("error", (err) => fail(new Error(`failed to start kilo serve: ${err.message}`)));
    timer = setTimeout(() => fail(new Error("timed out waiting for kilo serve to start (30s)")), 30_000);
    proc.stdout.on("data", (d) => {
      out += d.toString();
      const m = out.match(/kilo server listening on (http:\/\/[^\s]+)/);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on("exit", (code) => fail(new Error(`kilo exited ${code}`)));
  });
  return { proc, url };
}

let cleanupRegistered = false;
export function registerProcessCleanupOnce() {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  const killAll = () => stopAllTrackedProcesses();
  process.on("exit", killAll);
  process.on("SIGINT", killAll);
  process.on("SIGTERM", killAll);
}
