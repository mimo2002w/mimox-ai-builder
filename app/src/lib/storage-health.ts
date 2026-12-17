// Storage health — workspace directory writability plus best-effort free
// space via `df`. Never reports host paths or secret locations.
import * as fs from "fs";
import * as os from "os";
import { execFileSync } from "child_process";

export interface StorageHealth {
  writable: boolean;
  freeSpaceMb: number | null;
  detail: string;
}

export function checkStorageHealth(): StorageHealth {
  const workspaceDir = process.env.MIMOX_WORKSPACE_DIR || "/app/mimox-workspaces";
  let writable = false;
  let detail = "";

  try {
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.accessSync(workspaceDir, fs.constants.W_OK | fs.constants.R_OK);
    writable = true;
    detail = "workspace directory writable";
  } catch (e) {
    detail = `workspace directory not writable: ${(e as Error)?.message ?? String(e)}`;
  }

  let freeSpaceMb: number | null = null;
  try {
    const target = writable ? workspaceDir : os.tmpdir();
    const out = execFileSync("df", ["-k", target], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim();
    const lines = out.split(/\n/);
    if (lines.length >= 2) {
      const cols = lines[1].split(/\s+/);
      const available = Number(cols[3]);
      if (Number.isFinite(available)) freeSpaceMb = Math.floor(available / 1024);
      detail += `; free ${freeSpaceMb} MB`;
    }
  } catch {
    // df unavailable — report writability only.
  }

  return { writable, freeSpaceMb, detail };
}
