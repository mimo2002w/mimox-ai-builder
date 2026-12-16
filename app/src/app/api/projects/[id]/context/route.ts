import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { success, error } from "@/lib/response";
import {
  getProjectIndex,
  getRelevantContext,
  searchProjectCode,
  searchProjectSymbols,
  summarizeIndexForPrompt,
} from "@/lib/project-index";

export const dynamic = "force-dynamic";

// Project understanding endpoint.
//  GET ?mode=summary   -> structure, languages, frameworks, entrypoints,
//                         manifests, API routes (no file contents)
//  GET ?mode=search&q=...&regex=1&limit=50 -> code matches with line numbers
//  GET ?mode=symbols&q=... -> symbol index hits
//  GET ?mode=context&q=... -> relevant excerpts within a char budget
//  &refresh=1 forces a full re-extraction (otherwise incremental by hash).
// Ownership is enforced; only derived index data and bounded excerpts of
// the caller's own project are returned.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = await params;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
  if (!project) return error("Project not found", 404);

  const sp = req.nextUrl.searchParams;
  const mode = sp.get("mode") || "summary";
  const q = sp.get("q") || "";
  const refresh = sp.get("refresh") === "1";
  const limit = Math.min(Math.max(parseInt(sp.get("limit") || "50", 10) || 50, 1), 200);

  if (mode === "search") {
    if (!q) return error("Query parameter q is required", 400);
    const matches = await searchProjectCode(projectId, q, { regex: sp.get("regex") === "1", limit });
    return success({ mode, query: q, matches });
  }

  if (mode === "symbols") {
    if (!q) return error("Query parameter q is required", 400);
    const symbols = await searchProjectSymbols(projectId, q, limit);
    return success({ mode, query: q, symbols });
  }

  if (mode === "context") {
    const budget = Math.min(Math.max(parseInt(sp.get("budget") || "12000", 10) || 12000, 1000), 60000);
    const result = await getRelevantContext(projectId, q, budget);
    return success({ mode, query: q, context: result.context, filesUsed: result.filesUsed, summary: result.summary });
  }

  const { index, summary } = await getProjectIndex(projectId, { refresh });
  return success({
    mode: "summary",
    summary,
    promptSummary: summarizeIndexForPrompt(summary, index.fileCount, index.indexedCount),
    stats: {
      fileCount: index.fileCount,
      indexedCount: index.indexedCount,
      rebuilt: index.lastRebuilt,
      reused: index.lastReused,
      builtAt: index.builtAt,
    },
  });
}
