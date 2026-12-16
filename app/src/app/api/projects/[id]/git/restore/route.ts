import { NextRequest, NextResponse } from "next/server";
import { handleAuth } from "@/lib/response";
import { restoreProjectGitVersion, commitProjectGit } from "@/lib/git-project";
import { rateLimit, clientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = await params;
  return handleAuth(async (user) => {
    const rl = await rateLimit(`git:restore:${user.id}`, 10, 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json({ ok: false, error: "Too many requests." }, { status: 429, headers: rl.headers });
    }
    const body = await req.json();
    const version: string | undefined = body?.version;
    if (!version || typeof version !== "string") {
      return NextResponse.json({ ok: false, error: "version is required" }, { status: 400 });
    }
    const ok = restoreProjectGitVersion(resolvedParams.id, version);
    if (!ok) {
      return NextResponse.json({ ok: false, error: "Failed to restore version." }, { status: 500 });
    }
    commitProjectGit(resolvedParams.id, `mimox: restored version ${version}`);
    return NextResponse.json({ ok: true, data: { restored: version } });
  });
}
