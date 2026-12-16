// Audit logging for sensitive mutations. Never fails the caller — if the
// audit write itself fails the mutation still completes (logged as error).
import { prisma } from "./prisma";
import { logger } from "./logger";

export interface AuditInput {
  userId?: string;
  action: string; // e.g. "project.create", "file.edit", "file.delete"
  entityType?: string; // "project" | "projectFile" | ...
  entityId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

export async function auditLog(input: AuditInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: input.userId ?? null,
        action: input.action,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        metadata: input.metadata ?? null,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
      },
    });
  } catch (e: any) {
    logger.error("audit_log_failed", { action: input.action, error: e instanceof Error ? e.message : "unknown" });
  }
}
