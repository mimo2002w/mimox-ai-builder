import { NextRequest } from "next/server";
import { handleAuth } from "@/lib/response";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; activityId: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const body = await req.json();
    const { status, payload, completedAt } = body;

    const activity = await prisma.aIActivity.findFirst({
      where: { id: resolvedParams.activityId, projectId: resolvedParams.id },
    });

    if (!activity) {
      return error("Activity not found", 404);
    }

    const updated = await prisma.aIActivity.update({
      where: { id: resolvedParams.activityId },
      data: {
        status: status || activity.status,
        payload: payload || activity.payload,
        completedAt: completedAt ? new Date(completedAt) : activity.completedAt,
      },
    });

    return success({ activity: updated });
  });
}
