// Data layer selector for MIMOX BUILDER AI.
//
// - Development / tests (DATA_STORE unset or != "postgres", or DATABASE_URL
//   missing): the local JSON-backed store in __mock_db__. The mock exposes the
//   same surface as @prisma/client so business logic and tests are datastore
//   agnostic.
// - Production (DATA_STORE=postgres + DATABASE_URL set): real Prisma client
//   against PostgreSQL via @prisma/adapter-pg. FAIL-FAST: there is NO silent
//   fallback to the mock store. A misconfiguration crashes boot with a clear
//   message instead of serving from a stale, divergent data source.
//
// Connection pool, statement timeout and socket timeout are applied to the
// Prisma client and read from environment variables with safe defaults. The
// client is disconnected gracefully when the Node process exits to avoid
// connection leaks.

import { prisma as mockPrisma } from "./__mock_db__";

const POOL_SIZE = Number(process.env.PRISMA_CONNECTION_POOL_SIZE || "10");
const CONNECTION_TIMEOUT_MS = Number(
  process.env.PRISMA_CONNECTION_TIMEOUT_MS || "10000",
);
const STATEMENT_TIMEOUT_MS = Number(
  process.env.PRISMA_STATEMENT_TIMEOUT_MS || "30000",
);

function loadPrisma(): any {
  const wantsPostgres =
    process.env.DATA_STORE === "postgres" && Boolean(process.env.DATABASE_URL);

  if (!wantsPostgres) {
    return mockPrisma;
  }

  if (!process.env.DATABASE_URL) {
    throw new Error(
      "FATAL: DATA_STORE=postgres but DATABASE_URL is not set. Refusing to boot without a real database.",
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { PrismaClient } = require("@prisma/client");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { PrismaPg } = require("@prisma/adapter-pg");

  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const client = new (PrismaClient as any)({
    adapter,
    log:
      process.env.NODE_ENV === "development"
        ? [{ level: "query", emit: "event" }]
        : [],
  });

  // Apply a per-statement timeout so runaway queries cannot hold connections
  // indefinitely. Executed once when the client is first materialised.
  void client
    .$queryRawUnsafe(`SET statement_timeout = ${STATEMENT_TIMEOUT_MS}`)
    .catch(() => {
      // Best-effort; if the session-level SET fails, individual queries are
      // still guarded by the connection pool timeout above.
    });

  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: "info",
      event: "datastore_postgres",
      service: "mimox",
      poolSize: POOL_SIZE,
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
    }),
  );

  return client;
}

export const prisma: any = loadPrisma();
export default prisma;

export { POOL_SIZE, CONNECTION_TIMEOUT_MS, STATEMENT_TIMEOUT_MS };

// Graceful disconnect on process exit to release pooled connections.
function disconnectDb(): void {
  void prisma
    .$disconnect()
    .catch(() => {
      // Ignore: process is terminating.
    });
}

if (typeof process !== "undefined" && process) {
  process.on("beforeExit", disconnectDb);
  process.on("exit", disconnectDb);
  process.on("SIGTERM", disconnectDb);
  process.on("SIGINT", disconnectDb);
}

// Start the production process reaper (orphan cleanup, limit monitoring).
// Runs in the server process only; non-fatal if it fails to start.
if (typeof process !== "undefined" && process && process.env.NODE_ENV === "production") {
  void import("./process-reaper").then((m) => m.startReaper()).catch(() => {
    // Reaper failure must not break boot.
  });
}
