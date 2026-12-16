import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { success, error } from "@/lib/response";
import {
  PreviewHttpError,
  getPreviewSession,
  previewSessionView,
  serveStaticAsset,
  startPreview,
  stopPreview,
} from "@/lib/preview";
import { detectPreviewKind } from "@/lib/preview-utils";
import { listProjectFiles } from "@/lib/project-files";

export const dynamic = "force-dynamic";

// Preview entry point + control endpoint.
//  GET  /api/projects/[id]/preview          → serves the static entry page
//                                             (index.html etc.) for static
//                                             projects; JSON status for
//                                             dev-server projects.
//  POST /api/projects/[id]/preview          → { action: "start"|"stop"|"status"|"restart" }
// Every request requires the authenticated project owner — assets are
// scoped to this projectId, so one user can never preview another's files.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
  if (!project) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });

  const files = await listProjectFiles(projectId);
  const kind = detectPreviewKind(files);
  if (kind.kind === "dev-server") {
    const session = await getPreviewSession(projectId);
    return NextResponse.json(
      { ok: false, error: "This project runs a dev server — start the preview from the workspace panel.", data: previewSessionView(session) },
      { status: 409 }
    );
  }

  try {
    const asset = await serveStaticAsset(projectId, null);
    return new NextResponse(asset.content, {
      headers: {
        "Content-Type": asset.contentType,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PreviewHttpError) {
      return new NextResponse(e.message, { status: e.status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    return new NextResponse("Preview failed to load.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
  if (!project) return error("Project not found", 404);

  let action = "start";
  try {
    const body = await req.json().catch(() => ({}));
    if (typeof body?.action === "string") action = body.action;
  } catch {}

  if (action === "stop") {
    const stopped = await stopPreview(projectId);
    return success(previewSessionView(stopped));
  }

  if (action === "status") {
    const session = await getPreviewSession(projectId);
    return success(previewSessionView(session));
  }

  if (action === "restart") {
    await stopPreview(projectId);
  }

  const session = await startPreview(projectId, user.id);
  return success(previewSessionView(session));
}
