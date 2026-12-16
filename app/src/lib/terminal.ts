// Asynchronous terminal process registry.
//
// Commands run for real inside the project workspace mirror (the same on-disk
// copy the agent and editor operate on) via a local shell. Each spawned
// process is tracked in a global registry keyed by a process id, so callers
// can stream its stdout/stderr live and cancel (kill the whole process tree,
// Windows-safe) at any time. Long-running commands such as `npm install` are
// NOT killed after 30s: they run until completion or explicit cancellation.
//
// Registry lives on globalThis so it survives dev-mode module reloads and is
// shared by every route within this process.

import { spawn, type ChildProcess } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { execFile } from "child_process";
import { existsSync } from "fs";
import {
  killProcessTree,
  killProcessTreeSync,
  killTrackedProcess,
  killTrackedProcessAsync,
  isProcessAlive,
} from "./kilo-runtime";
import { logger } from "./logger";

export type TerminalStatus = "started" | "running" | "exited" | "killed" | "error";

export interface TerminalProcess {
  id: string;
  projectId: string;
  userId: string;
  command: string;
  cwd: string;
  pid: number | null;
  status: TerminalStatus;
  exitCode: number | null;
  startedAt: number;
  finishedAt: number | null;
  /** Combined output lines, newest appended. Capped. */
  output: string[];
  killed: boolean;
}

interface ProcEntry extends TerminalProcess {
  proc: ChildProcess | null;
  listeners: Set<(chunk: { stream: "stdout" | "stderr"; text: string }) => void>;
}

const g = globalThis as unknown as { __mimoxTerminals?: Map<string, ProcEntry> };
const registry: Map<string, ProcEntry> = (g.__mimoxTerminals ??= new Map());

const MAX_OUTPUT_LINES = 2000;
const DEFAULT_SHELL_TIMEOUT_MS = 0; // 0 = no kill timeout; commands run until completion or cancellation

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
  const v = String(process.env.MIMOX_TERMINAL_LOCAL || "").trim().toLowerCase();
  return v === "1" || v === "true";
}

export function listTerminalProcesses(projectId?: string): TerminalProcess[] {
  const out: TerminalProcess[] = [];
  for (const e of registry.values()) {
    if (projectId && e.projectId !== projectId) continue;
    out.push({
      id: e.id, projectId: e.projectId, userId: e.userId, command: e.command, cwd: e.cwd,
      pid: e.pid, status: e.status, exitCode: e.exitCode, startedAt: e.startedAt,
      finishedAt: e.finishedAt, output: [...e.output], killed: e.killed,
    });
  }
  return out;
}

export function getTerminalProcess(id: string): TerminalProcess | undefined {
  const e = registry.get(id);
  if (!e) return undefined;
  return {
    id: e.id, projectId: e.projectId, userId: e.userId, command: e.command, cwd: e.cwd,
    pid: e.pid, status: e.status, exitCode: e.exitCode, startedAt: e.startedAt,
    finishedAt: e.finishedAt, output: [...e.output], killed: e.killed,
  };
}

export async function spawnTerminalCommand(
  projectId: string,
  userId: string,
  command: string,
  dir: string,
): Promise<{ id: string; pid: number | null; cwd: string; shell: string }> {
  let shell: { bin: string; argsFor: (c: string) => string[]; label: string } | null = null;
  if (isLocalTerminalEnabled()) {
    shell = await resolveLocalShell();
  }
  if (!shell) {
    throw new Error("Local terminal is not enabled on this deployment (set MIMOX_TERMINAL_LOCAL=1).");
  }

  const id = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const startedAt = Date.now();
  const entry: ProcEntry = {
    id, projectId, userId, command, cwd: dir, pid: null, status: "running", exitCode: null,
    startedAt, finishedAt: null, output: [], killed: false, proc: null, listeners: new Set(),
  };
  registry.set(id, entry);

  const shellLabel = shell.label;
  const shellArgs = shell.argsFor(command);

  try {
    const proc = spawn(shell.bin, shellArgs, {
      cwd: dir,
      env: { ...process.env, MIMOX_TERMINAL: "local" },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      // Do NOT pass shell: true here — shell.bin is already the real shell
      // binary (cmd.exe, bash.exe, etc.) and shellArgs already contains the
      // command. Passing shell=true would double-wrap it.
    });
    entry.proc = proc;
    entry.pid = proc.pid ?? null;

    const finish = (code: number | null, killed: boolean) => {
      if (entry.status === "exited" || entry.status === "killed") return;
      entry.status = killed ? "killed" : "exited";
      entry.exitCode = code ?? (killed ? -1 : 1);
      entry.finishedAt = Date.now();
      entry.killed = killed;
      try { proc.stdout?.removeAllListeners("data"); } catch {}
      try { proc.stderr?.removeAllListeners("data"); } catch {}
      try { proc.removeAllListeners("exit"); } catch {}
      try { proc.removeAllListeners("error"); } catch {}
      // Notify listeners of exit so SSE streams can close.
      const exitChunk = { stream: "stdout" as const, text: `\n[terminal] process exited (code ${entry.exitCode}${killed ? " — killed" : ""})\n` };
      for (const fn of entry.listeners) {
        try { fn(exitChunk); } catch {}
      }
      entry.listeners.clear();
    };

    proc.stdout?.on("data", (d) => pushOutput(entry, "stdout", d.toString()));
    proc.stderr?.on("data", (d) => pushOutput(entry, "stderr", d.toString()));
    proc.on("error", (e) => {
      pushOutput(entry, "stderr", `[terminal] failed to start shell: ${e.message}`);
      finish(1, false);
    });
    proc.on("exit", (code) => finish(typeof code === "number" ? code : 1, false));
  } catch (e: any) {
    entry.status = "error";
    entry.exitCode = 1;
    entry.finishedAt = Date.now();
    pushOutput(entry, "stderr", `[terminal] failed to start shell: ${e?.message || "spawn error"}`);
    entry.listeners.clear();
    logger.error("terminal_spawn_failed", { projectId, userId, id, command, shell: shellLabel, cwd: dir, error: e?.message });
  }

  logger.info("terminal_spawned", { projectId, userId, id, pid: entry.pid, command, shell: shellLabel, cwd: dir });
  return { id, pid: entry.pid, cwd: dir, shell: shellLabel };
}

export async function killTerminalProcess(id: string): Promise<boolean> {
  const entry = registry.get(id);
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

export function killTerminalProcessSync(id: string): boolean {
  const entry = registry.get(id);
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

export function stopAllTerminals() {
  for (const entry of registry.values()) {
    if (entry.status === "running" && entry.proc) {
      killProcessTreeSync(entry.proc);
    }
  }
  registry.clear();
}

export async function stopAllTerminalsAsync(): Promise<void> {
  await Promise.all(
    [...registry.values()].map(async (entry) => {
      if (entry.status === "running" && entry.proc) {
        await killProcessTree(entry.proc as unknown as ChildProcess);
      }
    }),
  );
  registry.clear();
}

// Subscribe to live output chunks for a process. Returns an unsubscribe.
export function subscribeTerminalOutput(
  id: string,
  onChunk: (chunk: { stream: "stdout" | "stderr"; text: string }) => void,
): (() => void) | null {
  const entry = registry.get(id);
  if (!entry) return null;
  entry.listeners.add(onChunk);
  return () => { entry.listeners.delete(onChunk); };
}

export function drainTerminalOutput(id: string): string[] {
  const entry = registry.get(id);
  if (!entry) return [];
  return [...entry.output];
}

let cleanupRegistered = false;
export function registerTerminalCleanupOnce() {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  const killAll = () => stopAllTerminals();
  process.on("exit", killAll);
  process.on("SIGINT", killAll);
  process.on("SIGTERM", killAll);
}
