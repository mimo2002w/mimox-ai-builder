// Git integration for per-project mirrors. Every project mirror lives outside
// the Next.js app directory under <root>/mimox-workspaces/.mimox_workspaces/<projectId>/.
// Auto-init on first write and auto-commit after each mutation give every
// project its own versioned history. git is optional: when it is unavailable
// the helpers degrade gracefully (no history) instead of crashing the platform.
import { execFileSync } from "node:child_process";
import * as fs from "fs";
import * as path from "path";
import { logger } from "./logger";

function gitAvailable(): boolean {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export interface GitLogEntry {
  hash: string;
  shortHash: string;
  message: string;
  authorName: string;
  authorEmail: string;
  committedAt: string;
}

function gitDir(projectId: string): string {
  const root = process.env.MIMOX_WORKSPACE_DIR || path.join(process.cwd(), "..", "mimox-workspaces");
  return path.join(root, ".mimox_workspaces", projectId);
}

function git(cmd: string[], cwd: string) {
  return execFileSync("git", cmd, { cwd, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 });
}

export function initProjectGit(projectId: string): boolean {
  const dir = gitDir(projectId);
  if (!gitAvailable()) return false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const head = path.join(dir, ".git");
    if (!fs.existsSync(head)) {
      git(["init"], dir);
      git(["config", "user.email", "mimox@builder.local"], dir);
      git(["config", "user.name", "MIMOX Builder"], dir);
    }
    return true;
  } catch (e: any) {
    logger.warn("git_init_failed", { projectId, error: e instanceof Error ? e.message : "unknown" });
    return false;
  }
}

export function commitProjectGit(projectId: string, message: string): boolean {
  const dir = gitDir(projectId);
  if (!gitAvailable()) return false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    git(["add", "-A"], dir);
    const status = git(["status", "--porcelain"], dir);
    if (status.trim().length === 0) return false; // nothing to commit
    git(["commit", "-m", message], dir);
    return true;
  } catch (e: any) {
    logger.warn("git_commit_failed", { projectId, error: e instanceof Error ? e.message : "unknown" });
    return false;
  }
}

export function projectGitLog(projectId: string): GitLogEntry[] {
  const dir = gitDir(projectId);
  if (!gitAvailable()) return [];
  try {
    const text = git(["log", "--max-count=50", "--pretty=format:%H%x09%s%x09%an%x09%ae%x09%ad", "--date=iso"], dir);
    if (!text.trim()) return [];
    return text.split("\n").map((line: string) => {
      const [hash, message, authorName, authorEmail, ...dateParts] = line.split("\t");
      return {
        hash: hash ?? "",
        shortHash: (hash ?? "").slice(0, 7),
        message: message ?? "",
        authorName: authorName ?? "",
        authorEmail: authorEmail ?? "",
        committedAt: dateParts.join("\t") ?? "",
      };
    });
  } catch (e: any) {
    logger.warn("git_log_failed", { projectId, error: e instanceof Error ? e.message : "unknown" });
    return [];
  }
}

export function restoreProjectGitVersion(projectId: string, version: string): boolean {
  const dir = gitDir(projectId);
  if (!gitAvailable()) return false;
  try {
    git(["checkout", version, "--", "."], dir);
    return true;
  } catch (e: any) {
    logger.warn("git_restore_failed", { projectId, version, error: e instanceof Error ? e.message : "unknown" });
    return false;
  }
}

export function projectGitCurrentHash(projectId: string): string | null {
  const dir = gitDir(projectId);
  if (!gitAvailable()) return null;
  try {
    return git(["rev-parse", "HEAD"], dir).trim() || null;
  } catch {
    return null;
  }
}
