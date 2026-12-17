// Readiness endpoint — answers "is the platform ready to serve traffic?",
// i.e. database, redis and storage are reachable.
// Returns 200 when ready, 503 when not ready (orchestrator stops sending
// traffic). Never logs secrets.
import type { NextRequest } from "next/server";
import { logger } from "@/lib/logger";
import { checkDbHealth } from "@/lib/db-health";
import { checkRedisHealth } from "@/lib/redis-health";
import { checkStorageHealth } from "@/lib/storage-health";
import { isProdDatastore, isRedisConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const requestId = request.headers.get("x-request-id") || undefined;
  const startedAt = Date.now();

  const db = await checkDbHealth();
  const redis = isRedisConfigured() ? await checkRedisHealth() : { connected: false, latencyMs: 0, error: "redis not configured" };
  const storage = await checkStorageHealth();

  const live = isProdDatastore() ? db.connected : false;
  const ready = live && redis.connected && storage.writable;
  const durationMs = Date.now() - startedAt;

  logger.info("health_ready", { requestId, ready, durationMs, database: db.connected, redis: redis.connected, storage: storage.writable });

  const payload = {
    ok: ready,
    service: "MIMOX BUILDER AI",
    ready,
    live,
    status: ready ? "healthy" : "degraded",
    requestId,
    checks: {
      database: { live: db.connected, latencyMs: db.latencyMs, datastore: db.datastore, error: db.error },
      redis: { connected: redis.connected, latencyMs: redis.latencyMs, error: redis.error },
      storage: { writable: storage.writable, detail: storage.detail },
    },
    timestamp: new Date().toISOString(),
    durationMs,
  };

  return new Response(JSON.stringify(payload), {
    status: ready ? 200 : 503,
    headers: { "Content-Type": "application/json", "x-request-id": requestId || "" },
  });
}
