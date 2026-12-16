import { NextRequest, NextResponse } from "next/server";
import { handleAuth } from "@/lib/response";
import { projectGitLog, projectGitCurrentHash } from "@/lib/git-project";
import { rateLimit, clientIp } from "@/lib/rate-limit";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const rl = await rateLimit(`git:log:${user.id}`, 60, 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json({ ok: false, error: "Too many requests." }, { status: 429, headers: rl.headers });
    }
    const log = projectGitLog(resolvedParams.id);
    const head = projectGitCurrentHash(resolvedParams.id);
    return NextResponse.json({ ok: true, data: { log, head } });
  });
}
