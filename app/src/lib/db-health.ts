// Database health and connection management for MIMOX BUILDER AI.
// Provides connection pool status, health checks, and graceful disconnection.
//
// Works against both the real Prisma client (PostgreSQL) and the mock store
// (__mock_db__). The mock never performs network I/O, so health checks against
// it always report "connected" without requiring PostgreSQL.

import { prisma, POOL_SIZE, CONNECTION_TIMEOUT_MS, STATEMENT_TIMEOUT_MS } from "./prisma";
import { logger } from "./logger";

export interface DbHealthStatus {
  connected: boolean;
  latencyMs: number;
  poolSize: number;
  activeConnections: number | null;
  statementTimeoutMs: number;
  error: string | null;
  datastore: "mock" | "postgres";
}

export async function checkDbHealth(): Promise<DbHealthStatus> {
  const start = Date.now();
  const mock = isMockDatastore();

  if (mock) {
    return {
      connected: true,
      latencyMs: 0,
      poolSize: POOL_SIZE,
      activeConnections: null,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
      error: null,
      datastore: "mock",
    };
  }

  try {
    // Simple query to verify PostgreSQL connectivity.
    await prisma.$queryRaw`SELECT 1 as health_check`;
    const latencyMs = Date.now() - start;

    let activeConnections: number | null = null;
    try {
      // Best-effort: count active backend connections for diagnostics.
      const rows: any[] = await prisma.$queryRawUnsafe(
        `SELECT count(*)::int AS active_connections FROM pg_stat_activity WHERE datname = current_database() AND state = 'active'`,
      );
      activeConnections = rows?.[0]?.active_connections ?? null;
    } catch {
      // Not fatal: health check itself succeeded.
    }

    return {
      connected: true,
      latencyMs,
      poolSize: POOL_SIZE,
      activeConnections,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
      error: null,
      datastore: "postgres",
    };
  } catch (e: any) {
    return {
      connected: false,
      latencyMs: Date.now() - start,
      poolSize: POOL_SIZE,
      activeConnections: null,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
      error: e?.message || String(e),
      datastore: "postgres",
    };
  }
}

export async function assertDbConnected(): Promise<void> {
  const health = await checkDbHealth();
  if (!health.connected) {
    throw new Error(`Database connection failed: ${health.error}`);
  }
}

export async function gracefulDbDisconnect(): Promise<void> {
  try {
    await prisma.$disconnect();
    logger.info("db_disconnected", { event: "db_disconnect", service: "mimox" });
  } catch (e: any) {
    logger.warn("db_disconnect_warn", { error: e?.message || String(e) });
  }
}

export function isMockDatastore(): boolean {
  return process.env.DATA_STORE !== "postgres" || !process.env.DATABASE_URL;
}
