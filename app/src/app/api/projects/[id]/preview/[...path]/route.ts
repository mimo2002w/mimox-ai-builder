import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { PreviewHttpError, serveStaticAsset } from "@/lib/preview";

export const dynamic = "force-dynamic";

// Static preview asset server: GET /api/projects/[id]/preview/<path...>
// Serves project files from the DB with correct MIME types so relative
// CSS/JS/image references from index.html resolve. Ownership is enforced
// on every single asset request; path traversal is rejected.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; path: string[] }> }) {
  const { id: projectId, path } = await params;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

  const project = await prisma.project.findFirst({ where: { id: projectId, ownerId: user.id } });
  if (!project) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });

  const rel = (path || []).join("/");
  try {
    const asset = await serveStaticAsset(projectId, rel);
    const isHtml = asset.contentType.startsWith("text/html");
    return new NextResponse(asset.content, {
      headers: {
        "Content-Type": asset.contentType,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        ...(isHtml
          ? {
              "Content-Security-Policy": [
                "default-src 'self'",
                "script-src 'self' 'unsafe-inline'",
                "style-src 'self' 'unsafe-inline'",
                "img-src 'self' data: https:",
                "connect-src 'self'",
                "frame-ancestors 'self'",
                "base-uri 'self'",
              ].join("; "),
            }
          : {}),
      },
    });
  } catch (e) {
    if (e instanceof PreviewHttpError) {
      return new NextResponse(e.message, { status: e.status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    return new NextResponse("Preview asset failed to load.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
