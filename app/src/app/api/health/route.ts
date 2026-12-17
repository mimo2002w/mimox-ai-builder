// Platform health endpoint — MIMOX BUILDER AI.
//
// Status model:
//   healthy   — process up AND database, redis, storage all reachable
//   degraded  — process up, but one or more dependencies are down/slow
//   unhealthy — process cannot serve (not reachable; this handler won't run)
//
// Never logs secrets. Every line carries the request ID.
import type { NextRequest } from "next/server";
import { logger } from "@/lib/logger";
import { checkDbHealth } from "@/lib/db-health";
import { checkRedisHealth } from "@/lib/redis-health";
import { checkSandboxHealth } from "@/lib/sandbox-health";
import { checkStorageHealth } from "@/lib/storage-health";
import { isProdDatastore, isRedisConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const startedAt = Date.now();
  const requestId = request.headers.get("x-request-id") || undefined;

  const db = await checkDbHealth();
  const redis = isRedisConfigured() ? await checkRedisHealth() : { connected: false, latencyMs: 0, error: "redis not configured" };
  const storage = await checkStorageHealth();
  const sandbox = await checkSandboxHealth();

  // "ready": the application process itself is up and serving requests.
  const ready = true;
  // "live": the backing database is reachable (production datastore only).
  const live = isProdDatastore() ? db.connected : false;

  const criticalOk = live && redis.connected && storage.writable;
  const status: "healthy" | "degraded" | "unhealthy" =
    !ready ? "unhealthy" : criticalOk ? "healthy" : "degraded";

  const durationMs = Date.now() - startedAt;

  const payload = {
    ok: ready,
    service: "MIMOX BUILDER AI",
    status,
    ready,
    live,
    requestId,
    checks: {
      database: { live: db.connected, latencyMs: db.latencyMs, datastore: db.datastore, error: db.error },
      redis: { connected: redis.connected, latencyMs: redis.latencyMs, error: redis.error },
      storage: { writable: storage.writable, detail: storage.detail },
      sandbox: { available: sandbox.available, detail: sandbox.detail },
    },
    timestamp: new Date().toISOString(),
    durationMs,
  };

  logger.info("health_check", {
    requestId,
    status,
    durationMs,
    database: { connected: db.connected, datastore: db.datastore },
    redis: { connected: redis.connected },
    storage: { writable: storage.writable },
    sandbox: { available: sandbox.available },
  });

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json", "x-request-id": requestId || "" },
  });
}
