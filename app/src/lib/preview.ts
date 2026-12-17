import * as fs from "fs";
import * as path from "path";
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
import {
  previewManager,
  PreviewSessionEntry,
  type PreviewSessionStatus,
} from "./preview-manager";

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
//
// Session management is now centralized in PreviewSessionManager
// (src/lib/preview-manager.ts). This module preserves the original
// exported API for backward compatibility while delegating state
// transitions, port allocation, and process lifecycle to the manager.
// ---------------------------------------------------------------------------

export type PreviewStatus = "stopped" | "starting" | "running" | "stopping" | "stopped" | "error" | "crashed";

export interface PreviewSession {
  projectId: string;
  userId: string;
  sessionId: string;
  status: PreviewStatus;
  kind: "static" | "dev-server";
  mode: "static" | "dev-server";
  url: string | null;
  port: number | null;
  procId: string | null;
  dir: string | null;
  script: string | null;
  framework: string | null;
  startedAt: string | null;
  stoppedAt: string | null;
  error: string | null;
  logs: string[];
  dirReady: boolean;
}

export function staticPreviewUrl(projectId: string): string {
  return `/api/projects/${projectId}/preview`;
}

export async function getPreviewSession(projectId: string): Promise<PreviewSession | null> {
  const entry = previewManager.getSession(projectId);
  if (!entry) return null;
  return entryToSession(entry);
}

export async function startPreview(projectId: string, userId: string): Promise<PreviewSession> {
  const entry = await previewManager.startPreview(projectId, userId);
  return entryToSession(entry);
}

export async function stopPreview(projectId: string): Promise<PreviewSession | null> {
  const entry = await previewManager.stopPreview(projectId);
  if (!entry) return null;
  return entryToSession(entry);
}

export async function restartPreview(projectId: string, userId: string): Promise<PreviewSession> {
  const entry = await previewManager.restartPreview(projectId, userId);
  return entryToSession(entry);
}

export function previewSessionView(session: PreviewSession | null) {
  if (!session) {
    return { status: "stopped" as PreviewStatus, mode: null, url: null, port: null, error: null, logs: [], script: null, framework: null, startedAt: null, stoppedAt: null };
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
    stoppedAt: session.stoppedAt,
  };
}

export function listPreviewSessions(): PreviewSession[] {
  return previewManager.listSessions().map(entryToSession);
}

export function reapOrphanedPreviewSessions() {
  return previewManager.reapOrphanedSessions();
}

export async function healthCheckPreview(projectId: string) {
  return previewManager.healthCheck(projectId);
}

export function isPreviewPortProtected(port: number): boolean {
  return previewManager.isPortProtected(port);
}

export function getPreviewPortAllocation(port: number) {
  return previewManager.getPortAllocation(port);
}

export function getPreviewUsedPorts() {
  return previewManager.getUsedPorts();
}

// ---------------------------------------------------------------------------
// Entry conversion (manager entry → legacy PreviewSession shape)
// ---------------------------------------------------------------------------

function entryToSession(entry: PreviewSessionEntry): PreviewSession {
  return {
    projectId: entry.projectId,
    userId: entry.userId,
    sessionId: entry.sessionId,
    status: entry.status as PreviewStatus,
    kind: entry.kind,
    mode: entry.mode,
    url: entry.url,
    port: entry.port,
    procId: entry.procId,
    dir: entry.dir,
    script: entry.script,
    framework: entry.framework,
    startedAt: entry.startedAt,
    stoppedAt: entry.stoppedAt,
    error: entry.error,
    logs: entry.logs,
    dirReady: entry.dirReady,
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
