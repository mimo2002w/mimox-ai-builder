import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { getCurrentUser } from "@/lib/auth-db";

export const dynamic = "force-dynamic";

// GET /api/projects/[id]/conversations            -> list conversations
// GET /api/projects/[id]/conversations?id=<cid>   -> conversation with messages
// GET /api/projects/[id]/conversations?latest=1   -> most recent conversation with messages (or null)
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;

  const user = await getCurrentUser();
  if (!user) return error("Unauthorized", 401);

  const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
  if (!project) return error("Project not found", 404);

  const conversations = await (prisma as any).conversation.findMany({
    where: { projectId, userId: user.id },
    orderBy: { updatedAt: "desc" },
  });

  const wantedId = req.nextUrl.searchParams.get("id");
  const latest = req.nextUrl.searchParams.get("latest") === "1";
  const target = wantedId
    ? conversations.find((c: any) => c.id === wantedId)
    : latest
      ? conversations[0]
      : null;

  if (!target) return success({ conversations: conversations || [], conversation: null, messages: [] });
  if (wantedId && !target) return error("Conversation not found", 404);

  const messages = await (prisma as any).chatMessage.findMany({
    where: { conversationId: target.id },
    orderBy: { createdAt: "asc" },
  });

  return success({ conversations: conversations || [], conversation: target, messages: messages || [] });
}
