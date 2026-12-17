import { execFile, spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { prisma } from "./prisma";
import { listProjectFiles, readProjectFile, upsertProjectFile, deleteProjectFile, renameProjectFile } from "./project-files";
import { syncDbToDisk, syncDiskToDb } from "./workspace-fs";
import { syncProjectToWorkspace } from "./kilo-workspace";
import { kiloShellEnv, spawnDetached, killTrackedProcess, subscribeProcessOutput, getTrackedProcess } from "./kilo-runtime";
import { isSandboxEnabled, runInSandbox } from "./sandbox-exec";
import { ensureWatching, mirrorFileToWorkspace, stopWatching } from "./fs-watcher";
import {
  getProjectIndex,
  getRelevantContext,
  searchProjectCode,
  searchProjectSymbols,
  summarizeIndexForPrompt,
} from "./project-index";
import type { AgentStreamEvent } from "./agent-bus";
import { logger } from "./logger";
import { validateProjectPath, validateCommand } from "./security";

// Real Kilo Code engine integration with two interchangeable backends:
//  1. Kilo CLI  â€” the original Kilo Code engine (`kilo run --auto`), spawned
//     in a mirrored on-disk copy of the project; file changes are synced
//     back to the database. Requires the `kilo` binary on PATH (or
//     KILO_CLI_PATH) plus Kilo credentials configured for the CLI.
//  2. Kilo Gateway â€” OpenAI-compatible API (https://api.kilo.ai/api/gateway)
//     driven by MIMOX through its own tool loop (list/read/write/delete
//     files). Uses KILO_API_KEY when set, otherwise anonymous free models.
// Selection: MIMOX_AGENT_ENGINE=cli|gateway|auto (default auto).

export type AgentEmit = (event: Omit<AgentStreamEvent, "id" | "projectId" | "createdAt">) => void | Promise<void>;

export interface AgentContext {
  projectId: string;
  userId: string;
  prompt: string;
  history: Array<{ role: string; content: string }>;
  sessionId?: string;
  signal?: AbortSignal;
  model?: string;
}

interface GatewayRunState {
  readPaths: Set<string>;
  writes: number;
  verified: boolean;
  repairRounds: number;
  checkResults: Array<{ script: string; ok: boolean; exitCode: number }>;
}

const CHECK_SCRIPT_PREFERENCE = ["test", "typecheck", "lint", "build"];
const CHECK_SCRIPT_ALLOWLIST = new Set(["test", "typecheck", "lint", "build", "check"]);
const MAX_REPAIR_ROUNDS = Number(process.env.MIMOX_VERIFY_REPAIR_ROUNDS || "2");

export class AgentUnavailableError extends Error {}

const FREE_MODELS = [
  "kilo-auto/free",
  "meta/muse-ember-1.1:free",
  "nvidia/nemotron-3.5-lightning:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "z-ai/glm-5.3:free",
];

export function gatewayBaseUrl(): string {
  return (process.env.KILO_GATEWAY_URL || "https://api.kilo.ai/api/gateway").replace(/\/$/, "");
}

export function gatewayApiKey(): string {
  return process.env.KILO_API_KEY || process.env.KILO_CODE_API_KEY || "";
}

export function gatewayModelCandidates(override?: string): string[] {
  if (override && override.trim()) {
    return [override.trim(), ...FREE_MODELS.filter((m) => m !== override.trim())];
  }
  return FREE_MODELS;
}

// ---------------------------------------------------------------------------
// Kilo CLI detection (cached)
// ---------------------------------------------------------------------------

let cliCache: { at: number; available: boolean } | null = null;

export function kiloCliBin(): string {
  return process.env.KILO_CLI_PATH || "kilo";
}

export async function detectKiloCli(force = false): Promise<boolean> {
  if (!force && cliCache && Date.now() - cliCache.at < 60_000) return cliCache.available;
  const available = await new Promise<boolean>((resolve) => {
    execFile(kiloCliBin(), ["--version"], { timeout: 8000, windowsHide: true }, (err) => resolve(!err));
  });
  cliCache = { at: Date.now(), available };
  return available;
}

export async function getAgentStatus() {
  return {
    enginePreference: process.env.MIMOX_AGENT_ENGINE || "auto",
    cliAvailable: await detectKiloCli().catch(() => false),
    cliBin: kiloCliBin(),
    gatewayConfigured: gatewayModelCandidates().length > 0,
    gatewayHasKey: Boolean(gatewayApiKey()),
    gatewayModel: gatewayModelCandidates()[0] || null,
    gatewayBaseUrl: gatewayBaseUrl(),
  };
}

// ---------------------------------------------------------------------------
// Kilo Gateway tool loop
// ---------------------------------------------------------------------------

const GATEWAY_TOOLS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "List all files in the project with their paths and sizes.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_project_context",
      description: "Get an indexed overview of the project (structure, frameworks, entrypoints, API routes) plus code excerpts relevant to a query. Use this first for unfamiliar projects instead of reading whole files blindly.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "What you need to understand, e.g. 'auth login flow'" } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_code",
      description: "Search file contents for a literal string or regex. Returns path:line matches. Use to find usages before editing.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Text or regex to search for" },
          regex: { type: "boolean", description: "Treat query as a regular expression" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_symbols",
      description: "Find functions, classes, components, interfaces and types by name across the project index.",
      parameters: {
        type: "object",
        properties: { query: { type: "string", description: "Symbol name or fragment" } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read the full content of a project file.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Project-relative path, e.g. index.html" } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or completely replace a project file with the given content.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Project-relative path, e.g. src/App.jsx" },
          content: { type: "string", description: "Complete file content" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "Precisely replace one occurrence of oldText with newText in a file. oldText must match exactly once â€” include enough surrounding context to be unique.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Project-relative path" },
          oldText: { type: "string" },
          newText: { type: "string" },
        },
        required: ["path", "oldText", "newText"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "rename_file",
      description: "Rename or move a file to a new project-relative path.",
      parameters: {
        type: "object",
        properties: {
          oldPath: { type: "string" },
          newPath: { type: "string" },
        },
        required: ["oldPath", "newPath"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_file",
      description: "Delete a project file. You must have read the file first (read_file or get_project_context) unless the user explicitly asked for deletion.",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_plan",
      description: "Record or update your execution plan for complex tasks. Steps are shown to the user live. Status values: pending | in_progress | completed | failed | skipped.",
      parameters: {
        type: "object",
        properties: {
          steps: {
            type: "array",
            items: {
              type: "object",
              properties: {
                content: { type: "string" },
                status: { type: "string", enum: ["pending", "in_progress", "completed", "failed", "skipped"] },
              },
              required: ["content", "status"],
            },
          },
        },
        required: ["steps"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_checks",
      description: "Run a project verification script (test | typecheck | lint | build) declared in package.json. Returns exit code and output tail. Use after changes, before finishing.",
      parameters: {
        type: "object",
        properties: { script: { type: "string", description: "Script name; defaults to the most relevant available one" } },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "finish",
      description: "Call when the task is fully complete. Provide a short summary of what was built or changed.",
      parameters: {
        type: "object",
        properties: { summary: { type: "string" } },
        required: ["summary"],
      },
    },
  },
];

const SYSTEM_PROMPT = `You are the MIMOX BUILDER AI coding agent, powered by the Kilo Code engine via the Kilo Gateway.
You build and modify web projects by calling tools. Rules:
- Understand before you edit: use get_project_context / search_code / search_symbols / read_file to inspect relevant implementations. Never claim you read a file you did not actually open.
- For complex tasks (3+ steps), call update_plan first and keep it updated as you learn.
- Prefer edit_file for precise changes; use write_file for new files or full rewrites. Make minimal, precise edits. Never delete files unless the user asked (and you read the file first).
- For a website, ensure index.html plus any linked CSS/JS exist and reference each other correctly.
- After code changes, run run_checks (test/typecheck/lint/build) and fix failures before finishing. Report honestly if checks fail or are unavailable â€” never claim a fix is verified unless the check passed.
- When the work is done, call finish with a concise summary of what changed.
- Platform safety: port 3200 belongs to the MIMOX platform itself â€” never kill processes on port 3200 and never bind a project dev server to 3200. Project servers may use their own configured ports (e.g. Vite 3000, backend 3001). To "run the project", prefer telling the user to press Preview (MIMOX serves it on a free port); if you start a dev server, start it in the background, report its URL, and do not leave the bash tool hanging on a foreground server.`;

async function gatewayChat(models: string[], messages: any[], externalSignal?: AbortSignal): Promise<any> {
  const key = gatewayApiKey();
  let lastError = "";
  for (const model of models) {
    if (externalSignal?.aborted) throw new Error("Agent run cancelled by client");
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const res = await fetch(`${gatewayBaseUrl()}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(key ? { Authorization: `Bearer ${key}` } : {}),
          "X-KiloCode-Version": "mimox/1.0",
        },
        body: JSON.stringify({ model, messages, tools: GATEWAY_TOOLS, tool_choice: "auto", max_tokens: 4096 }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
      const text = await res.text();
      if (res.ok) {
        const json = JSON.parse(text);
        json.__model = model;
        return json;
      }
      lastError = `${model}: HTTP ${res.status} ${text.slice(0, 200)}`;
      const notFound = res.status === 404 && /model_not_found|does not exist/i.test(text);
      const explicit = Boolean(process.env.MIMOX_AGENT_MODEL);
      if (!notFound && !explicit) {
        // Transient/rate errors: try the next candidate as well.
        continue;
      }
      if (explicit) break;
    } catch (e) {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
      if (externalSignal?.aborted) throw new Error("Agent run cancelled by client");
      lastError = `${model}: ${e instanceof Error ? e.message : "request failed"}`;
    }
  }
  throw new AgentUnavailableError(`Kilo Gateway request failed (${lastError || "no model available"}). Set KILO_API_KEY or MIMOX_AGENT_MODEL.`);
}

// ---------------------------------------------------------------------------
// Project check execution (allowlisted package.json scripts only)
// ---------------------------------------------------------------------------

function runShellCapture(
  cwd: string,
  command: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ code: number; tail: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    // Sandbox mode: run verification inside the project's Docker container,
    // never on the platform host. When Docker is unavailable the outcome is
    // a hard failure with a clear obstacle message (see DEPLOYMENT.md).
    if (isSandboxEnabled()) {
      const out = runInSandbox(command, args, cwd, timeoutMs);
      resolve(out);
      return;
    }
    // Local (non-sandbox) execution: validate the command against the security
    // policy before spawning on the host. This path is only reachable when
    // MIMOX_SANDBOX_RUN is not true; in production it should never be used.
    const policy = validateCommand(command);
    if (!policy.allowed) {
      resolve({ code: -1, tail: `command rejected by policy: ${policy.reason}\n`, timedOut: false });
      return;
    }
    const procId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let out = "";
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (code: number, timedOut = false) => {
      if (settled) return;
      settled = true;
      if (timer) { clearTimeout(timer); timer = null; }
      signal?.removeEventListener("abort", onAbort);
      resolve({ code, tail: out.slice(-8000), timedOut });
    };
    const kill = () => {
      killTrackedProcess(procId);
    };
    const onAbort = () => { kill(); finish(-1); };
    signal?.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      out += `\n[agent] timed out after ${Math.round(timeoutMs / 1000)}s\n`;
      kill(); finish(-1, true);
    }, timeoutMs);
    const unsub = subscribeProcessOutput(procId, (chunk) => {
      out += chunk.text;
      if (out.length > 32000) out = out.slice(-16000);
    });
    try {
      spawnDetached(
        command,
        args,
        {
          id: procId,
          cwd,
          env: { ...process.env, CI: "1" },
          detached: true,
          shell: process.platform === "win32",
          onOutput: (chunk) => {
            out += chunk.text;
            if (out.length > 32000) out = out.slice(-16000);
          },
        },
      );
    } catch (e: any) {
      out += `\n[agent] spawn failed: ${e.message}\n`;
      unsub?.();
      finish(-1);
      return;
    }
    const entry = getTrackedProcess(procId);
    if (!entry || !entry.proc) {
      out += `[agent] process ${procId} not found\n`;
      unsub?.();
      finish(-1);
      return;
    }
    const proc = entry.proc;
    proc.on("error", (e) => {
      out += `\n[agent] spawn error: ${e.message}\n`;
      unsub?.();
      finish(-1);
    });
    proc.on("exit", (code) => {
      unsub?.();
      finish(code ?? -1);
    });
  });
}

async function availableCheckScripts(projectId: string): Promise<string[]> {
  const pkgFile = await readProjectFile(projectId, "package.json");
  if (!pkgFile?.content) return [];
  try {
    const pkg = JSON.parse(pkgFile.content);
    const scripts = pkg?.scripts || {};
    return CHECK_SCRIPT_PREFERENCE.filter((s) => typeof scripts[s] === "string");
  } catch {
    return [];
  }
}

interface CheckOutcome {
  ok: boolean;
  script: string | null;
  exitCode: number;
  tail: string;
  durationMs: number;
  skipped?: boolean;
}

async function runChecks(
  ctx: AgentContext,
  emit: AgentEmit,
  requestedScript?: string
): Promise<CheckOutcome> {
  const startedAt = Date.now();
  const options = await availableCheckScripts(ctx.projectId);
  const script = requestedScript && CHECK_SCRIPT_ALLOWLIST.has(requestedScript) && options.includes(requestedScript)
    ? requestedScript
    : options[0] || null;

  if (!script) {
    await emit({
      type: "TESTING",
      title: "No verification script available",
      status: "COMPLETED",
      sessionId: ctx.sessionId,
      payload: { skipped: true, reason: "package.json declares no test/typecheck/lint/build script" },
      durationMs: Date.now() - startedAt,
    });
    return { ok: false, script: null, exitCode: -1, tail: "", durationMs: Date.now() - startedAt, skipped: true };
  }

  await emit({
    type: "TESTING",
    title: `Running ${script} checks`,
    status: "IN_PROGRESS",
    sessionId: ctx.sessionId,
    payload: { script },
  });

  const dir = await syncProjectToWorkspace(ctx.projectId, ctx.userId);
  if (!fs.existsSync(path.join(dir, "node_modules"))) {
    const install = await runShellCapture(dir, "npm", ["install", "--no-audit", "--no-fund"], 180_000, ctx.signal);
    if (install.code !== 0) {
      const tail = `npm install failed (exit ${install.code}).\n${install.tail.slice(-2000)}`;
      await emit({
        type: "TESTING",
        title: `Check setup failed for ${script}`,
        status: "FAILED",
        sessionId: ctx.sessionId,
        payload: { script, exitCode: install.code, tail: tail.slice(-2000) },
        durationMs: Date.now() - startedAt,
      });
      return { ok: false, script, exitCode: install.code, tail, durationMs: Date.now() - startedAt };
    }
  }

  const timeoutMs = Number(process.env.AGENT_CHECK_TIMEOUT_MS || 150_000);
  const run = await runShellCapture(dir, "npm", ["run", script], timeoutMs, ctx.signal);
  const ok = run.code === 0;
  const durationMs = Date.now() - startedAt;
  await emit({
    type: "TESTING",
    title: ok ? `${script} checks passed` : `${script} checks failed (exit ${run.code})`,
    status: ok ? "COMPLETED" : "FAILED",
    sessionId: ctx.sessionId,
    payload: { script, exitCode: run.code, tail: run.tail.slice(-3000), timedOut: run.timedOut },
    durationMs,
  });
  return { ok, script, exitCode: run.code, tail: run.tail.slice(-4000), durationMs };
}

const PLAN_STATUSES = new Set(["pending", "in_progress", "completed", "failed", "skipped"]);

// Validate that an agent tool path cannot escape the project root.
// Returns a clean path or throws a descriptive error the model can read.
function validateAgentPath(filePath: string, operation: string): string {
  const validated = validateProjectPath(filePath);
  if (!validated.safe || !validated.cleanPath) {
    throw new Error(`${operation} rejected: path traversal or invalid path "${filePath}". Use project-relative paths only (e.g. src/index.ts).`);
  }
  return validated.cleanPath;
}

async function executeTool(
  ctx: AgentContext,
  name: string,
  args: any,
  emit: AgentEmit,
  state: GatewayRunState
): Promise<string> {
  const startedAt = Date.now();
  const dur = () => Date.now() - startedAt;
  if (ctx.signal?.aborted) return "Error: agent run cancelled";

  switch (name) {
    case "list_files": {
      const files = await listProjectFiles(ctx.projectId);
      await emit({ type: "READING_FILES", title: "Inspecting project files", status: "COMPLETED", sessionId: ctx.sessionId, payload: { count: files.length }, durationMs: dur() });
      return JSON.stringify(files.map((f) => ({ path: f.path, size: f.size ?? (f.content?.length || 0) })));
    }
    case "get_project_context": {
      const query = String(args?.query || "");
      const result = await getRelevantContext(ctx.projectId, query, 10_000);
      for (const p of result.filesUsed) state.readPaths.add(p);
      await emit({
        type: "SEARCHING",
        title: "Examining project structure",
        status: "COMPLETED",
        sessionId: ctx.sessionId,
        payload: { query, filesUsed: result.filesUsed },
        durationMs: dur(),
      });
      return result.context;
    }
    case "search_code": {
      const query = String(args?.query || "");
      const regex = Boolean(args?.regex);
      const matches = await searchProjectCode(ctx.projectId, query, { regex, limit: 50 });
      await emit({
        type: "SEARCHING",
        title: `Searched for "${query}" â€” ${matches.length} match${matches.length === 1 ? "" : "es"}`,
        status: "COMPLETED",
        sessionId: ctx.sessionId,
        payload: { query, matches: matches.length },
        durationMs: dur(),
      });
      return matches.length
        ? matches.map((m) => `${m.path}:${m.line}: ${m.text}`).join("\n")
        : `No matches for: ${query}`;
    }
    case "search_symbols": {
      const query = String(args?.query || "");
      const symbols = await searchProjectSymbols(ctx.projectId, query, 100);
      await emit({
        type: "SEARCHING",
        title: `Found symbol ${query}`,
        status: "COMPLETED",
        sessionId: ctx.sessionId,
        payload: { query, count: symbols.length },
        durationMs: dur(),
      });
      return symbols.length
        ? symbols.map((s) => `${s.kind} ${s.name} â€” ${s.path}:${s.line}`).join("\n")
        : `No symbol found matching: ${query}`;
    }
    case "read_file": {
      const target = String(args?.path || "");
      const file = await readProjectFile(ctx.projectId, target);
      if (file) state.readPaths.add(target);
      await emit({ type: "READING_FILES", title: `Reading ${target}`, status: "COMPLETED", sessionId: ctx.sessionId, path: target || undefined, payload: { path: target }, durationMs: dur() });
      return file ? file.content ?? "" : `Error: file not found: ${target}`;
    }
    case "write_file": {
      const target = validateAgentPath(String(args?.path || ""), "write_file");
      const content = String(args?.content ?? "");
      const existed = await readProjectFile(ctx.projectId, target);
      // upsertProjectFile publishes FILE_CHANGED (with diff) immediately
      // after the DB write succeeds; mirroring keeps a live preview current.
      await upsertProjectFile(ctx.projectId, ctx.userId, target, content);
      await mirrorFileToWorkspace(ctx.projectId, ctx.userId, target, content);
      state.writes++;
      state.readPaths.add(target);
      await emit({
        type: existed ? "EDITING_CODE" : "CREATING_CODE",
        title: `${existed ? "Edited" : "Created"} ${target}`,
        status: "COMPLETED",
        sessionId: ctx.sessionId,
        path: target,
        payload: { path: target, bytes: content.length },
        durationMs: dur(),
      });
      return `Wrote ${target} (${content.length} bytes).`;
    }
    case "edit_file": {
      const target = String(args?.path || "");
      const oldText = String(args?.oldText ?? "");
      const newText = String(args?.newText ?? "");
      const file = await readProjectFile(ctx.projectId, target);
      if (!file) {
        await emit({ type: "EDITING_CODE", title: `Edit failed â€” ${target} not found`, status: "FAILED", sessionId: ctx.sessionId, path: target, durationMs: dur() });
        return `Error: file not found: ${target}`;
      }
      const current = file.content ?? "";
      const occurrences = oldText ? current.split(oldText).length - 1 : 0;
      if (occurrences === 0) {
        await emit({ type: "EDITING_CODE", title: `Edit failed â€” pattern not found in ${target}`, status: "FAILED", sessionId: ctx.sessionId, path: target, durationMs: dur() });
        return `Error: oldText not found in ${target}. Read the file and copy an exact excerpt.`;
      }
      if (occurrences > 1) {
        await emit({ type: "EDITING_CODE", title: `Edit failed â€” pattern ambiguous in ${target}`, status: "FAILED", sessionId: ctx.sessionId, path: target, durationMs: dur() });
        return `Error: oldText occurs ${occurrences} times in ${target}. Include more surrounding context to make it unique.`;
      }
      const updated = current.replace(oldText, newText);
      await upsertProjectFile(ctx.projectId, ctx.userId, target, updated);
      await mirrorFileToWorkspace(ctx.projectId, ctx.userId, target, updated);
      state.writes++;
      state.readPaths.add(target);
      await emit({
        type: "EDITING_CODE",
        title: `Edited ${target}`,
        status: "COMPLETED",
        sessionId: ctx.sessionId,
        path: target,
        payload: { path: target, bytes: updated.length },
        durationMs: dur(),
      });
      return `Edited ${target}.`;
    }
    case "rename_file": {
      const oldPath = String(args?.oldPath || "");
      const newPath = String(args?.newPath || "");
      try {
        const renamed = await renameProjectFile(ctx.projectId, ctx.userId, oldPath, newPath);
        if (!renamed) return `Error: file not found: ${oldPath}`;
        await mirrorFileToWorkspace(ctx.projectId, ctx.userId, newPath, renamed.content ?? "");
        await mirrorFileToWorkspace(ctx.projectId, ctx.userId, oldPath, null);
        state.writes++;
        state.readPaths.add(newPath);
        await emit({
          type: "EDITING_CODE",
          title: `Renamed ${oldPath} â†’ ${newPath}`,
          status: "COMPLETED",
          sessionId: ctx.sessionId,
          path: newPath,
          payload: { path: newPath, oldPath },
          durationMs: dur(),
        });
        return `Renamed ${oldPath} to ${newPath}.`;
      } catch (e) {
        return `Error: ${e instanceof Error ? e.message : "rename failed"}`;
      }
    }
    case "delete_file": {
      const target = String(args?.path || "");
      const userAsked = /delete|remove|drop/i.test(ctx.prompt);
      if (!userAsked && !state.readPaths.has(target)) {
        await emit({
          type: "EDITING_CODE",
          title: `Delete blocked â€” read ${target} first`,
          status: "FAILED",
          sessionId: ctx.sessionId,
          path: target,
          durationMs: dur(),
        });
        return `Refused: read ${target} first (read_file or get_project_context) before deleting it, or confirm the user explicitly asked for deletion.`;
      }
      const removed = await deleteProjectFile(ctx.projectId, target);
      if (removed) await mirrorFileToWorkspace(ctx.projectId, ctx.userId, target, null);
      if (removed) state.writes++;
      await emit({ type: "EDITING_CODE", title: `Deleted ${target}`, status: removed ? "COMPLETED" : "FAILED", sessionId: ctx.sessionId, path: target, payload: { path: target }, durationMs: dur() });
      return removed ? `Deleted ${target}.` : `Error: file not found: ${target}`;
    }
    case "update_plan": {
      const rawSteps = Array.isArray(args?.steps) ? args.steps : [];
      const steps = rawSteps
        .filter((s: any) => s && typeof s.content === "string" && PLAN_STATUSES.has(String(s.status || "pending")))
        .slice(0, 20)
        .map((s: any) => ({ content: String(s.content).slice(0, 200), status: String(s.status || "pending") }));
      if (!steps.length) return "Error: update_plan needs at least one step with a valid status.";
      await emit({
        type: "PLAN_UPDATED",
        title: "Execution plan updated",
        status: "COMPLETED",
        sessionId: ctx.sessionId,
        payload: { steps },
        durationMs: dur(),
      });
      return `Plan recorded (${steps.length} steps).`;
    }
    case "run_checks": {
      const requested = typeof args?.script === "string" ? args.script : undefined;
      if (requested && !CHECK_SCRIPT_ALLOWLIST.has(requested)) {
        return `Error: script "${requested}" is not allowed. Allowed: ${[...CHECK_SCRIPT_ALLOWLIST].join(", ")}.`;
      }
      const outcome = await runChecks(ctx, emit, requested);
      state.verified = true;
      if (outcome.script) state.checkResults.push({ script: outcome.script, ok: outcome.ok, exitCode: outcome.exitCode });
      if (outcome.skipped) return JSON.stringify({ ok: false, skipped: true, message: "No test/typecheck/lint/build script exists in package.json. Verification unavailable." });
      return JSON.stringify({ ok: outcome.ok, script: outcome.script, exitCode: outcome.exitCode, durationMs: outcome.durationMs, tail: outcome.tail.slice(-3000) });
    }
    default:
      return `Error: unknown tool ${name}`;
  }
}

async function runGatewayAgent(ctx: AgentContext, emit: AgentEmit): Promise<{ summary: string; engine: string }> {
  const state: GatewayRunState = {
    readPaths: new Set(),
    writes: 0,
    verified: false,
    repairRounds: 0,
    checkResults: [],
  };

  // Intelligent context injection: indexed summary + relevant excerpts for
  // this prompt (bounded), instead of the whole project. Failures degrade
  // gracefully to tool-driven exploration.
  let contextBlock = "";
  try {
    const relevance = await getRelevantContext(ctx.projectId, ctx.prompt, 8000);
    const { index, summary } = await getProjectIndex(ctx.projectId);
    contextBlock = `\n\nProject context (indexed, verify by reading files before editing):\n${summarizeIndexForPrompt(summary, index.fileCount, index.indexedCount)}\n\nRelevant excerpts:\n${relevance.context.slice(0, 8000)}`;
    for (const p of relevance.filesUsed) state.readPaths.add(p);
    await emit({
      type: "SEARCHING",
      title: `Indexed project â€” ${index.fileCount} files (${index.indexedCount} indexed)`,
      status: "COMPLETED",
      sessionId: ctx.sessionId,
      payload: { fileCount: index.fileCount, indexedCount: index.indexedCount, frameworks: summary.frameworks, filesUsed: relevance.filesUsed },
    });
  } catch {}

  const messages: any[] = [
    { role: "system", content: SYSTEM_PROMPT + contextBlock },
    ...ctx.history.slice(-16).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content })),
    { role: "user", content: ctx.prompt },
  ];

  await emit({ type: "ANALYZING", title: "Analyzing request", status: "IN_PROGRESS", sessionId: ctx.sessionId });

  // Bounded verifyâ†’repair: after the model wants to finish a task that
  // changed files, run the project's checks once; on failure, feed the
  // output back for a bounded number of repair rounds; never claim a pass
  // that did not happen.
  const tryFinish = async (proposedSummary: string, model: string): Promise<string | null> => {
    if (ctx.signal?.aborted) throw new Error("Agent run cancelled by client");
    let summary = proposedSummary;
    if (state.writes > 0 && !state.verified) {
      const outcome = await runChecks(ctx, emit);
      state.verified = true;
      if (outcome.script) state.checkResults.push({ script: outcome.script, ok: outcome.ok, exitCode: outcome.exitCode });
      if (outcome.skipped) {
        summary = `${summary} (Note: no test/typecheck/lint/build script exists, so the changes were not automatically verified.)`;
      } else if (outcome.ok) {
        summary = `${summary} Verified: ${outcome.script} passed.`;
      } else if (state.repairRounds < MAX_REPAIR_ROUNDS) {
        state.repairRounds++;
        state.verified = false;
        await emit({
          type: "FIXING_ISSUES",
          title: `${outcome.script} failed â€” attempting repair (round ${state.repairRounds}/${MAX_REPAIR_ROUNDS})`,
          status: "IN_PROGRESS",
          sessionId: ctx.sessionId,
          payload: { script: outcome.script, exitCode: outcome.exitCode },
        });
        messages.push({
          role: "user",
          content: `Verification failed: ${outcome.script} exited with code ${outcome.exitCode}. Output tail:\n${outcome.tail.slice(-3000)}\nIdentify the root cause, fix it with tools, re-run run_checks, then call finish again.`,
        });
        return null;
      } else {
        summary = `${summary} WARNING: ${outcome.script} is still failing (exit ${outcome.exitCode}) after ${MAX_REPAIR_ROUNDS} repair rounds â€” this is NOT verified. Latest output tail:\n${outcome.tail.slice(-1200)}`;
      }
    }
    await emit({ type: "ANALYZING", title: "Analyzing request", status: "COMPLETED", sessionId: ctx.sessionId, payload: { model } });
    await emit({ type: "COMPLETED", title: "Task completed", status: "COMPLETED", sessionId: ctx.sessionId, payload: { summary, engine: "kilogateway", model, checks: state.checkResults } });
    return summary.slice(0, 3000);
  };

  const MAX_ITERATIONS = 22;
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    if (ctx.signal?.aborted) throw new Error("Agent run cancelled by client");
    const completion: any = await gatewayChat(gatewayModelCandidates(ctx.model), messages, ctx.signal);
    const model = completion.__model || "kilogateway";
    const choice = completion.choices?.[0];
    const message = choice?.message || {};
    const toolCalls: any[] = message.tool_calls || [];

    if (toolCalls.length === 0) {
      const summary = String(message.content || (message as any).reasoning || "Task completed.").trim();
      const finished = await tryFinish(summary, model);
      if (finished !== null) return { summary: finished, engine: "kilogateway" };
      continue;
    }

    messages.push({ role: "assistant", content: message.content ?? null, tool_calls: toolCalls });

    for (const call of toolCalls) {
      const fn = call.function || {};
      const toolName = fn.name;
      let args: any = {};
      try {
        args = JSON.parse(fn.arguments || "{}");
      } catch {
        args = {};
      }

      if (toolName === "finish") {
        const finished = await tryFinish(String(args.summary || "Task completed."), model);
        if (finished !== null) return { summary: finished, engine: "kilogateway" };
        break; // repair round: re-enter the model loop
      }

      const result = await executeTool(ctx, toolName, args, emit, state);
      messages.push({ role: "tool", tool_call_id: call.id, content: result });
    }
  }

  const budgetSummary = state.verified && state.checkResults.length
    ? `Task ended after reaching the tool budget. Last verification: ${state.checkResults.map((c) => `${c.script}=${c.ok ? "pass" : "fail"}`).join(", ")}. Review the changes in the editor.`
    : "Task completed (tool budget reached). Review the changes in the editor.";
  await emit({ type: "COMPLETED", title: "Task completed", status: "COMPLETED", sessionId: ctx.sessionId, payload: { engine: "kilogateway", checks: state.checkResults } });
  return { summary: budgetSummary, engine: "kilogateway" };
}

// ---------------------------------------------------------------------------
// Kilo CLI (original engine, headless)
// ---------------------------------------------------------------------------

function execKiloRun(bin: string, cwd: string, prompt: string, timeoutMs: number): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    execFile(
      bin,
      ["run", "--auto", "--format", "json", prompt],
      { cwd, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: { ...process.env, ...kiloShellEnv() } },
      (err: any, stdout: string, stderr: string) => {
        const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
        resolve({ stdout: String(stdout || ""), stderr: String(stderr || ""), code });
      }
    );
  });
}

function extractCliSummary(stdout: string): string {
  const texts: string[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const json = JSON.parse(trimmed);
      const candidate = json?.part?.text || json?.text || json?.content || json?.message?.content;
      if (typeof candidate === "string" && candidate.trim()) texts.push(candidate.trim());
    } catch {}
  }
  return texts.length ? texts[texts.length - 1].slice(0, 2000) : "Kilo Code CLI completed the task.";
}

async function runCliAgent(ctx: AgentContext, emit: AgentEmit): Promise<{ summary: string; engine: string }> {
  const bin = kiloCliBin();
  await emit({ type: "ANALYZING", title: "Analyzing request (Kilo CLI)", status: "IN_PROGRESS", sessionId: ctx.sessionId });

  // Give the CLI the same indexed project understanding (structure,
  // entrypoints, API routes) as cheap prompt context â€” it still explores
  // the real files itself with its own tools.
  let cliPrompt = ctx.prompt;
  try {
    const { index, summary } = await getProjectIndex(ctx.projectId);
    cliPrompt = `${ctx.prompt}\n\nProject structure (indexed by MIMOX â€” verify by reading files):\n${summarizeIndexForPrompt(summary, index.fileCount, index.indexedCount)}\n\nPlatform rules (MUST follow): port 3200 belongs to the MIMOX platform â€” never kill processes on port 3200 and never bind a project dev server to 3200. Project servers may use their own configured ports. Do not hang the bash tool on a foreground dev server: start servers in the background, report the URL, and prefer directing the user to the Preview button to run the project.`;
    await emit({
      type: "SEARCHING",
      title: `Indexed project â€” ${index.fileCount} files (${index.indexedCount} indexed)`,
      status: "COMPLETED",
      sessionId: ctx.sessionId,
      payload: { fileCount: index.fileCount, indexedCount: index.indexedCount, frameworks: summary.frameworks },
    });
  } catch {}

  const dir = await syncDbToDisk(ctx.projectId);
  await emit({ type: "RUNNING_COMMANDS", title: "Running Kilo Code engine", status: "IN_PROGRESS", sessionId: ctx.sessionId, payload: { bin } });

  // Watch the mirror while Kilo runs: each real write is synced to the DB
  // and published as FILE_CHANGED immediately, instead of waiting for the
  // CLI process to exit. The final syncDiskToDb below is only a safety net.
  await ensureWatching(ctx.projectId, ctx.userId, dir);

  const timeoutMs = Number(process.env.KILO_CLI_TIMEOUT_MS || 600_000);
  const result = await execKiloRun(bin, dir, cliPrompt, timeoutMs).finally(() => {
    stopWatching(ctx.projectId, dir);
  });

  const diff = await syncDiskToDb(ctx.projectId, ctx.userId).catch(() => ({ created: [], updated: [], deleted: [] }));
  for (const p of diff.created) {
    await emit({ type: "CREATING_CODE", title: `Created ${p}`, status: "COMPLETED", payload: { path: p, engine: "kilocli" } });
  }
  for (const p of diff.updated) {
    await emit({ type: "EDITING_CODE", title: `Edited ${p}`, status: "COMPLETED", payload: { path: p, engine: "kilocli" } });
  }
  for (const p of diff.deleted) {
    await emit({ type: "EDITING_CODE", title: `Deleted ${p}`, status: "COMPLETED", payload: { path: p, engine: "kilocli" } });
  }

  if (result.code !== 0) {
    const detail = (result.stderr || extractCliSummary(result.stdout)).trim().slice(-500);
    await emit({ type: "FAILED", title: "Kilo CLI run failed", status: "FAILED", payload: { code: result.code, detail } });
    throw new AgentUnavailableError(`Kilo CLI exited with code ${result.code}. ${detail ? `Details: ${detail}` : "Check Kilo CLI authentication (kilo auth) and credits."}`);
  }

  const summary = extractCliSummary(result.stdout);
  await emit({ type: "ANALYZING", title: "Analyzing request (Kilo CLI)", status: "COMPLETED" });
  await emit({ type: "COMPLETED", title: "Task completed", status: "COMPLETED", payload: { summary, engine: "kilocli" } });
  return { summary, engine: "kilocli" };
}

// ---------------------------------------------------------------------------
// Engine selection
// ---------------------------------------------------------------------------

export async function runAgent(ctx: AgentContext, emit: AgentEmit): Promise<{ summary: string; engine: string }> {
  const pref = (process.env.MIMOX_AGENT_ENGINE || "auto").toLowerCase();

  if (pref === "gateway") return runGatewayAgent(ctx, emit);

  if (pref === "cli") {
    if (!(await detectKiloCli(true))) {
      throw new AgentUnavailableError(`Kilo CLI not found (looked for "${kiloCliBin()}"). Install with: npm install -g @kilocode/cli â€” or set MIMOX_AGENT_ENGINE=gateway.`);
    }
    return runCliAgent(ctx, emit);
  }

  // auto: prefer the original Kilo CLI engine when available, else Gateway.
  if (await detectKiloCli()) {
    try {
      return await runCliAgent(ctx, emit);
    } catch (e) {
      if (e instanceof AgentUnavailableError) {
        logger.warn("agent_cli_failed_fallback_gateway", { projectId: ctx.projectId, error: e.message });
        await emit({ type: "ANALYZING", title: "Kilo CLI unavailable â€” switching to Kilo Gateway", status: "COMPLETED" });
        return runGatewayAgent(ctx, emit);
      }
      throw e;
    }
  }
  return runGatewayAgent(ctx, emit);
}

export async function persistActivity(
  projectId: string,
  userId: string,
  event: Omit<AgentStreamEvent, "id" | "projectId" | "createdAt">
) {
  const dbTypeMap: Record<string, string> = {
    CREATING_CODE: "CREATING_FILES",
    CREATING_FILES: "CREATING_FILES",
    TESTING: "TESTING_PROJECT",
    TESTING_PROJECT: "TESTING_PROJECT",
    TESTS_COMPLETED: "TESTING_PROJECT",
    PLAN_UPDATED: "ANALYZING",
    SEARCHING: "ANALYZING",
    READING_FILES: "READING_FILES",
    FILE_CHANGED: "EDITING_CODE",
  };
  const DB_TYPES = new Set([
    "ANALYZING", "READING_FILES", "CREATING_FILES", "EDITING_CODE",
    "INSTALLING_PACKAGES", "RUNNING_COMMANDS", "TESTING_PROJECT",
    "DETECTING_ERRORS", "FIXING_ISSUES", "COMPLETED", "FAILED",
  ]);
  // Unknown/future bus types must never reach the Prisma enum â€” they would
  // throw on Postgres and lose the activity row. Map them to ANALYZING and
  // keep the original type inside the payload for debugging.
  const mappedType = dbTypeMap[event.type] || (DB_TYPES.has(event.type) ? event.type : "ANALYZING");
  const payload =
    mappedType === event.type
      ? event.payload || undefined
      : { ...(event.payload || {}), busType: event.type };
  const activity = await (prisma as any).aIActivity.create({
    data: {
      projectId,
      userId,
      type: mappedType,
      title: event.title,
      description: event.description || null,
      status: ["PENDING", "IN_PROGRESS", "COMPLETED", "FAILED"].includes(String(event.status)) ? event.status : "COMPLETED",
      payload,
    },
  });
  return activity;
}
