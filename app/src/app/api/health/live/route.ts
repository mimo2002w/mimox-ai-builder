// Liveness endpoint — answers "is the application process alive?".
// Returns 200 while the process can serve requests; a non-200 (or timeout)
// tells the orchestrator to restart the container.
// Never logs secrets.
import type { NextRequest } from "next/server";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const requestId = request.headers.get("x-request-id") || undefined;
  const startedAt = Date.now();

  // If this handler executes, the process is alive.
  const live = true;
  const durationMs = Date.now() - startedAt;

  logger.info("health_live", { requestId, live, durationMs });

  return new Response(
    JSON.stringify({
      ok: live,
      service: "MIMOX BUILDER AI",
      live,
      status: live ? "healthy" : "unhealthy",
      requestId,
      timestamp: new Date().toISOString(),
      durationMs,
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json", "x-request-id": requestId || "" },
    },
  );
}
