import { NextRequest } from "next/server";
import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { fileSchema } from "@/lib/validate";
import { success, error } from "@/lib/response";
import { upsertProjectFile } from "@/lib/project-files";
import { mirrorFileToWorkspace } from "@/lib/fs-watcher";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { auditLog } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { parsePagination, buildPaginationResult } from "@/lib/pagination";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const { searchParams } = new URL(req.url);
    const { skip, take, page, pageSize } = parsePagination({
      page: searchParams.get("page") ? Number(searchParams.get("page")) : undefined,
      pageSize: searchParams.get("pageSize") ? Number(searchParams.get("pageSize")) : undefined,
    });

    // Verify project ownership first (IDOR protection).
    const project = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id, isArchived: false },
      select: { id: true },
    });
    if (!project) {
      return error("Project not found", 404);
    }

    const [files, total] = await Promise.all([
      prisma.projectFile.findMany({
        where: { projectId: resolvedParams.id, isDirectory: false, isArchived: false },
        orderBy: [{ path: "asc" }],
        skip,
        take,
      }),
      prisma.projectFile.count({
        where: { projectId: resolvedParams.id, isDirectory: false, isArchived: false },
      }),
    ]);

    return success({
      files,
      pagination: buildPaginationResult(total, { skip, take, page, pageSize }),
    });
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const rl = await rateLimit(`files:write:${user.id}`, 120, 60 * 1000);
    if (!rl.allowed) {
      return error("Too many file write requests. Please wait and retry.", 429);
    }
    const body = await req.json();
    const parsed = fileSchema.safeParse(body);
    if (!parsed.success) {
      return error("Validation failed", 400, parsed.error.flatten());
    }

    const { path: filePath, content, isDirectory } = parsed.data;

    const project = await prisma.project.findFirst({
      where: { id: resolvedParams.id, ownerId: user.id, isArchived: false },
    });
    if (!project) {
      return error("Project not found", 404);
    }

    if (isDirectory) {
      const name = filePath.split("/").pop() || filePath;
      const existing = await prisma.projectFile.findFirst({
        where: { projectId: resolvedParams.id, path: filePath },
      });
      let file: any;
      try {
        file = await prisma.$transaction(async (tx: any) => {
          const created = existing ?? await tx.projectFile.create({
            data: {
              projectId: resolvedParams.id,
              path: filePath,
              name,
              content: null,
              size: 0,
              modifiedById: user.id,
              isDirectory: true,
            },
          });
          await tx.auditLog.create({
            data: {
              userId: user.id,
              action: "file.create",
              entityType: "projectFile",
              entityId: created.id,
              metadata: { projectId: resolvedParams.id, path: filePath, isDirectory: true },
            },
          });
          return created;
        });
      } catch (e: any) {
        if (e?.code === "P2002") return error("Directory already exists", 409);
        logger.error("file_directory_create_failed", { projectId: resolvedParams.id, error: e?.message || String(e) });
        return error("Failed to create directory", 500);
      }

      return success({ file }, 201);
    }

    // Shared helper: creates parent dirs, writes the row, and publishes a
    // FILE_CHANGED event to connected editors/explorer/preview.
    let file: any;
    try {
      file = await prisma.$transaction(async (tx: any) => {
        const created = await upsertProjectFile(resolvedParams.id, user.id, filePath, content ?? "");
        await tx.auditLog.create({
          data: {
            userId: user.id,
            action: "file.edit",
            entityType: "projectFile",
            entityId: created.id,
            metadata: { projectId: resolvedParams.id, path: filePath },
          },
        });
        return created;
      });
    } catch (e: any) {
      logger.error("file_upsert_transaction_failed", { projectId: resolvedParams.id, path: filePath, error: e?.message || String(e) });
      return error("Failed to write file", 500);
    }

    await mirrorFileToWorkspace(resolvedParams.id, user.id, file.path, content ?? "");

    return success({ file }, 201);
  });
}
