// Sandbox executor: runs verification/check commands inside the project's
// Docker Sandbox container instead of spawning on the platform host.
// Disabled by default: set MIMOX_SANDBOX_RUN=true and provide a running
// Docker container (name via MIMOX_SANDBOX_CONTAINER, default "mimox-app")
// whose workdir is /app. When Docker is unavailable the caller degrades
// gracefully (host execution) with a clear logged obstacle — see DEPLOYMENT.md.
import { spawnSync } from "node:child_process";
import { logger } from "./logger";

const SANDBOX_CONTAINER = process.env.MIMOX_SANDBOX_CONTAINER || "mimox-app";
const SANDBOX_WORKDIR = "/app";

export interface ShellOutcome {
  code: number;
  tail: string;
  timedOut: boolean;
}

function dockerAvailable(): boolean {
  try {
    spawnSync("docker", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function isSandboxEnabled(): boolean {
  return String(process.env.MIMOX_SANDBOX_RUN || "").toLowerCase() === "true" && dockerAvailable();
}

export function runInSandbox(command: string, args: string[], cwd: string, timeoutMs: number): ShellOutcome {
  if (!dockerAvailable()) {
    return { code: -1, tail: "sandbox unavailable: Docker daemon is not reachable on this host.\n", timedOut: false };
  }
  const shellCmd = `cd ${SANDBOX_WORKDIR} && ${command} ${args.map((a) => JSON.stringify(a)).join(" ")}`;
  const res = spawnSync("docker", ["exec", "-i", SANDBOX_CONTAINER, "sh", "-c", shellCmd], {
    cwd: SANDBOX_WORKDIR,
    maxBuffer: 32 * 1024 * 1024,
    timeout: timeoutMs,
    encoding: "utf8",
  });
  const out = res.stdout ?? "";
  const err = res.stderr ?? "";
  const combined = out + (err ? `\n--- stderr ---\n${err}` : "") || String(res.error?.message || "sandbox command failed");
  const timedOut = res.signal !== null || res.status === null;
  return { code: typeof res.status === "number" ? res.status : timedOut ? -1 : -1, tail: combined.slice(-8000), timedOut };
}
