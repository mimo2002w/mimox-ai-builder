import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { error } from "@/lib/response";
import { syncDiskToDb } from "@/lib/workspace-fs";
import { buildZipBuffer } from "@/lib/zip";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: projectId } = await params;
  try {
    const user = await getCurrentUser();
    if (!user) return error("Unauthorized", 401);

    const project = await prisma.project.findFirst({
      where: { id: projectId, ownerId: user.id },
    });
    if (!project) return error("Project not found", 404);

    // Sync any disk-side changes (e.g. from terminal) before archiving.
    await syncDiskToDb(projectId, user.id).catch(() => {});

    const files = await prisma.projectFile.findMany({
      where: { projectId, isArchived: false, isDirectory: false },
      orderBy: { path: "asc" },
    });

    const safeName = (project.name || "project")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "project";

    const zipBuffer = buildZipBuffer(
      files.map((f: { path: string; content: string | null }) => ({
        path: `${safeName}/${f.path.replace(/^\/+/, "")}`,
        content: f.content ?? "",
      }))
    );

    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(zipBuffer.length),
        "Content-Disposition": `attachment; filename="${safeName}.zip"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Failed to export project";
    return error(msg, 500);
  }
}
