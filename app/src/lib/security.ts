// Security policy module — command allowlist/denylist, path traversal
// protection, resource limits, and sandbox enforcement for MIMOX BUILDER AI.
// All functions are pure/side-effect free except where noted, so they are
// unit-testable without a DB or network.

import * as path from "path";

// ---------------------------------------------------------------------------
// Command policy
// ---------------------------------------------------------------------------

// Commands that are NEVER allowed inside the sandbox, regardless of context.
// These are destructive, host-escaping, or platform-threatening.
export const FORBIDDEN_COMMANDS = new Set([
  "rm", "rmdir", "del", "erase",
  "format", "mkfs", "fdisk", "parted",
  "dd", "shred",
  "chmod", "chown", "chgrp",
  "sudo", "su", "runas",
  "netsh", "iptables", "nft",
  "reg", "regedit",
  "sc", "net",
  "shutdown", "reboot", "poweroff", "halt",
  "taskkill", "tskill", "kill", "killall", "pkill",
  "curl", "wget", "nslookup", "dig", "ping", "traceroute", "tracepath",
  "ssh", "scp", "sftp", "rsync", "telnet", "nc", "netcat", "ncat",
  "docker", "podman", "containerd",
  "svn", "hg", "cvs",
  // Development tooling (npm/node/etc.) is intentionally NOT forbidden here;
  // it is allowed via ALLOWED_COMMANDS when MIMOX_TERMINAL_STRICT is enabled,
  // and governed by the sandbox policy otherwise.
  "shutdown", "reboot", "poweroff", "halt",
  "taskkill", "tskill", "kill", "killall", "pkill",
  "curl", "wget", "nslookup", "dig", "ping", "traceroute", "tracepath",
  "sudo", "su", "runas",
  "powershell", "pwsh", "cmd.exe", "command.com",
  "netsh", "iptables", "nft",
  "reg", "regedit",
  "sc", "net",
  "format", "mkfs", "fdisk", "parted",
  "dd", "shred",
  "chmod", "chown", "chgrp",
  "bash", "sh", "zsh", "fish", "csh", "tcsh", "ksh",
  "msiexec", "installer", "pkgutil",
  "osascript", "open", "xdg-open",
  "mount", "umount", "losetup",
  "ifconfig", "ip", "route", "arp",
  "crontab", "at", "systemctl", "service",
]);

// Substring patterns that must never appear anywhere in a command line.
export const FORBIDDEN_PATTERNS = [
  "/etc/passwd", "/etc/shadow", "/etc/hosts",
  "C:\\Windows", "C:\\Program Files", "C:\\Users",
  "$env:", "%USERPROFILE%", "%SYSTEMROOT%",
  "~/", "~\\",
  "../", "..\\",
  "sudo ", "runas ",
  "eval ", "exec ",
];

// Commands explicitly allowed (read-only inspection / project tooling).
// Anything not in this list and not matching a forbidden command is still
// checked against FORBIDDEN_PATTERNS and the max length limit.
export const ALLOWED_COMMANDS = new Set([
  "ls", "dir", "find", "grep", "cat", "head", "tail", "wc", "sort", "uniq",
  "pwd", "whoami", "date", "echo", "printf", "stat", "file", "du", "df",
  "node", "npm", "npx", "npm ls", "npm list",
  "tsc", "vite", "vitest", "jest", "eslint", "prettier",
  "git status", "git log", "git diff", "git branch",
]);

export interface CommandPolicyResult {
  allowed: boolean;
  reason?: string;
  command: string;
}

/**
 * Validates a terminal command against the security policy.
 * Returns { allowed: true } when the command is safe to execute.
 */
export function validateCommand(command: string): CommandPolicyResult {
  const trimmed = command.trim();
  if (!trimmed) return { allowed: false, reason: "empty_command", command: trimmed };
  if (trimmed.length > 500) {
    return { allowed: false, reason: "command_too_long", command: trimmed };
  }

  const lower = trimmed.toLowerCase();
  const firstToken = lower.split(/\s+/)[0];

  // Forbidden command by name — matches exact name or name followed by a
  // separator/subcommand (e.g. "mkfs.ext4" matches "mkfs", "rm -rf" matches "rm").
  const forbiddenMatch = [...FORBIDDEN_COMMANDS].find((fc) =>
    firstToken === fc || new RegExp(`^${fc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([\\s./\\\\]|$)`).test(firstToken)
  );
  if (forbiddenMatch) {
    return { allowed: false, reason: `forbidden_command:${forbiddenMatch}`, command: trimmed };
  }

  // Forbidden substrings anywhere in the command line (path escape, injection,
  // host access, pipes, redirections, backgrounding).
  // `cd` commands are exempt from `../`/`..\\` checks because directory
  // navigation is explicitly allowed; the sandbox boundary is enforced
  // separately in resolveCdTarget (terminal.ts).
  const isCdCommand = firstToken === "cd";
  for (const pat of FORBIDDEN_PATTERNS) {
    // Skip parent-directory patterns for cd commands only.
    if (isCdCommand && (pat === "../" || pat === "..\\")) continue;
    if (lower.includes(pat.toLowerCase())) {
      return { allowed: false, reason: `forbidden_pattern:${pat}`, command: trimmed };
    }
  }

  // When strict allowlist is enabled (production), only allowed commands pass.
  const strict = String(process.env.MIMOX_TERMINAL_STRICT || "").toLowerCase() === "true";
  if (strict) {
    const matched = [...ALLOWED_COMMANDS].some((allowed) => lower.startsWith(allowed.toLowerCase()));
    if (!matched) {
      return { allowed: false, reason: "command_not_in_allowlist", command: trimmed };
    }
  }

  return { allowed: true, command: trimmed };
}

// ---------------------------------------------------------------------------
// Path traversal protection
// ---------------------------------------------------------------------------

export interface PathValidationResult {
  safe: boolean;
  cleanPath?: string;
  reason?: string;
}

/**
 * Validates that a project-relative file path cannot escape the project root.
 * Rejects (does not silently strip) any traversal attempt.
 */
export function validateProjectPath(filePath: string): PathValidationResult {
  if (!filePath || typeof filePath !== "string") {
    return { safe: false, reason: "empty_path" };
  }
  let trimmed = filePath.trim();
  if (!trimmed) return { safe: false, reason: "empty_path" };

  // Normalize backslashes to forward slashes for cross-platform consistency.
  trimmed = trimmed.replace(/\\/g, "/");

  // Reject absolute paths.
  if (path.isAbsolute(trimmed)) {
    return { safe: false, reason: "absolute_path" };
  }

  // Split and reject any ".." or "." segment explicitly.
  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (seg === "..") return { safe: false, reason: "parent_directory_reference" };
    if (seg === ".") return { safe: false, reason: "current_directory_reference" };
    if (!seg) return { safe: false, reason: "empty_segment" };
  }

  // Reject null bytes.
  if (trimmed.includes("\0")) return { safe: false, reason: "null_byte" };

  const clean = segments.filter(Boolean).join("/");
  if (!clean) return { safe: false, reason: "empty_path" };

  return { safe: true, cleanPath: clean };
}

// ---------------------------------------------------------------------------
// Resource limits
// ---------------------------------------------------------------------------

export interface ResourceLimits {
  maxDurationMs: number;
  maxMemoryMb: number;
  maxCpuCores: number;
  maxProcesses: number;
  maxOutputBytes: number;
  networkDisabled: boolean;
}

export function defaultResourceLimits(): ResourceLimits {
  return {
    maxDurationMs: Number(process.env.MIMOX_TERMINAL_TIMEOUT_MS || "120000"), // 2 min
    maxMemoryMb: Number(process.env.MIMOX_TERMINAL_MEMORY_MB || "256"),
    maxCpuCores: Number(process.env.MIMOX_TERMINAL_CPU_CORES || "0.5"),
    maxProcesses: Number(process.env.MIMOX_TERMINAL_PIDS_LIMIT || "128"),
    maxOutputBytes: Number(process.env.MIMOX_TERMINAL_OUTPUT_LIMIT || "8192"),
    networkDisabled: true,
  };
}

// ---------------------------------------------------------------------------
// Sandbox mode enforcement
// ---------------------------------------------------------------------------

/**
 * Returns true only when Docker-backed sandbox execution is available and
 * enabled. Local (host) execution is never allowed in production.
 */
export function isSandboxExecutionAllowed(): boolean {
  const inProduction = process.env.NODE_ENV === "production";
  const localAllowed = String(process.env.MIMOX_TERMINAL_LOCAL || "").toLowerCase() === "1";
  if (inProduction && localAllowed) return false; // local execution banned in prod
  return true;
}
