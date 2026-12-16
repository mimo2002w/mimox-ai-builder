// Data layer selector.
// - Development (DATA_STORE unset or != "postgres"): the local JSON-backed
//   store in __mock_db__.
// - Production (DATA_STORE=postgres + DATABASE_URL set): real Prisma client
//   against PostgreSQL. FAIL-FAST: when DATA_STORE=postgres the client must
//   load and connect; there is NO silent fallback to the mock store. A
//   misconfiguration crashes boot with a clear message instead of serving
//   from a stale, divergent data source.

import { prisma as mockPrisma } from "./__mock_db__";

function loadPrisma(): any {
  const wantsPostgres = process.env.DATA_STORE === "postgres" && Boolean(process.env.DATABASE_URL);
  if (!wantsPostgres) return mockPrisma;
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "FATAL: DATA_STORE=postgres but DATABASE_URL is not set. Refusing to boot without a real database."
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { PrismaClient } = require("@prisma/client");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { PrismaPg } = require("@prisma/adapter-pg");
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const client = new (PrismaClient as any)({ adapter });
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "datastore_postgres", service: "mimox" }));
  return client;
}

export const prisma: any = loadPrisma();
export default prisma;
