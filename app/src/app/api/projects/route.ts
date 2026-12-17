import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { createProjectSchema } from "@/lib/validate";
import { success, error } from "@/lib/response";
import { seedProjectTemplate } from "@/lib/templates";
import { logger } from "@/lib/logger";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { auditLog } from "@/lib/audit";
import { initProjectGit } from "@/lib/git-project";
import { parsePagination, buildPaginationResult } from "@/lib/pagination";
import { consumeIdempotencyKey } from "@/lib/db";

export async function GET(req: Request) {
  return handleAuth(async (user) => {
    const { searchParams } = new URL(req.url);
    const { skip, take, page, pageSize } = parsePagination({
      page: searchParams.get("page") ? Number(searchParams.get("page")) : undefined,
      pageSize: searchParams.get("pageSize") ? Number(searchParams.get("pageSize")) : undefined,
    });

    const [projects, total] = await Promise.all([
      prisma.project.findMany({
        where: { ownerId: user.id, isArchived: false },
        include: {
          _count: { select: { files: true, aiActivities: true, terminalSessions: true } },
          members: { include: { user: { select: { id: true, name: true, email: true } } } },
          workspace: { select: { id: true, name: true, slug: true } },
        },
        orderBy: { updatedAt: "desc" },
        skip,
        take,
      }),
      prisma.project.count({ where: { ownerId: user.id, isArchived: false } }),
    ]);

    return success({
      projects,
      pagination: buildPaginationResult(total, { skip, take, page, pageSize }),
    });
  });
}

export async function POST(req: Request) {
  return handleAuth(async (user) => {
    const rl = await rateLimit(`projects:create:${user.id}`, 30, 60 * 1000);
    if (!rl.allowed) {
      return error("Too many project creation requests. Please wait and retry.", 429);
    }
    const body = await req.json();
    const parsed = createProjectSchema.safeParse(body);
    if (!parsed.success) {
      return error("Validation failed", 400, parsed.error.flatten());
    }

    const { name, description, workspaceId, template } = parsed.data;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+$/, "");

    // Idempotency: a client-supplied key prevents duplicate project creation on
    // retry/resubmission. The key is consumed inside the same transaction.
    const idempotencyKey = req.headers.get("idempotency-key") || undefined;
    const idempotencyTtl = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    // Create project and audit log atomically. Template seeding writes to disk
    // and is intentionally outside the transaction.
    let project: any;
    try {
      project = await prisma.$transaction(async (tx: any) => {
        if (idempotencyKey) {
          const consumed = await consumeIdempotencyKey(tx, {
            key: idempotencyKey,
            userId: user.id,
            action: "project.create",
            expiresAt: idempotencyTtl,
          });
          if (!consumed) {
            const err: any = new Error("Duplicate project creation request (idempotency key already processed).");
            err.status = 409;
            err.code = "IDEMPOTENCY_DUPLICATE";
            throw err;
          }
        }
        const created = await tx.project.create({
          data: {
            name,
            slug,
            description: description || null,
            ownerId: user.id,
            workspaceId: workspaceId || null,
            status: "IDLE",
          },
          select: {
            id: true, name: true, slug: true, description: true, status: true,
            ownerId: true, workspaceId: true, createdAt: true, updatedAt: true,
          },
        });
        await tx.auditLog.create({
          data: {
            userId: user.id,
            action: "project.create",
            entityType: "project",
            entityId: created.id,
            metadata: { name, slug },
          },
        });
        return created;
      });
    } catch (e: any) {
      if (e?.code === "IDEMPOTENCY_DUPLICATE") {
        return error(e.message || "Duplicate request.", e?.status || 409);
      }
      logger.error("project_create_transaction_failed", { userId: user.id, error: e?.message || String(e) });
      return error("Project creation failed. Please try again.", 500);
    }

    initProjectGit(project.id);

    // Seed the chosen starter template as real project files.
    let seededFiles = 0;
    try {
      seededFiles = await seedProjectTemplate(project.id, user.id, template || "html", name);
    } catch (e) {
      logger.error("template_seed_failed", { projectId: project.id, error: e instanceof Error ? e.message : "unknown" });
    }

    return success({ project, seededFiles, template: template || "html" }, 201);
  });
}
