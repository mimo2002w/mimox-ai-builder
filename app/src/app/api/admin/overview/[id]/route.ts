import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { getCurrentUser } from "@/lib/auth-db";

export const dynamic = "force-dynamic";

// PATCH /api/admin/overview/<userId> { role: "USER" | "ADMIN" }
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: targetId } = await params;

  const me = await getCurrentUser();
  if (!me) return error("Unauthorized", 401);
  if (me.role !== "ADMIN") return error("Forbidden: administrator role required", 403);

  const body = await req.json().catch(() => ({}));
  const role = body?.role;
  if (role !== "USER" && role !== "ADMIN") return error("role must be USER or ADMIN", 400);
  if (targetId === me.id && role !== "ADMIN") return error("You cannot demote your own administrator account", 400);

  const target = await (prisma as any).user.findUnique({ where: { id: targetId } });
  if (!target) return error("User not found", 404);

  const updated = await (prisma as any).user.update({
    where: { id: targetId },
    data: { role },
    select: { id: true, email: true, name: true, role: true },
  });

  return success({ user: updated });
}
