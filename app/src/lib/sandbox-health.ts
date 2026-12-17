// Sandbox health — Docker daemon reachability for project Sandbox execution.
// Docker is optional for the core platform; when MIMOX_SANDBOX_RUN=true it
// becomes a hard requirement.
import { spawnSync } from "child_process";

export interface SandboxHealth {
  available: boolean;
  detail: string;
}

function dockerAvailable(): boolean {
  try {
    spawnSync("docker", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function checkSandboxHealth(): SandboxHealth {
  const sandboxEnabled = process.env.MIMOX_SANDBOX_RUN === "true";
  const docker = dockerAvailable();
  if (!docker) {
    return { available: false, detail: sandboxEnabled ? "docker daemon unreachable (sandbox required)" : "docker not available (sandbox optional)" };
  }
  return { available: true, detail: "docker daemon reachable" };
}
