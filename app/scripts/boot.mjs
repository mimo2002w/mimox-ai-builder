// Production boot entry for MIMOX BUILDER AI.
// 1. Fail-fast validation of required environment variables.
// 2. Run `prisma migrate deploy` to apply the schema to PostgreSQL.
// 3. Start the Next.js production server.
import { execFileSync } from "node:child_process";

const REQUIRED = ["DATABASE_URL", "JWT_SECRET", "NEXTAUTH_SECRET"];
const missing = REQUIRED.filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(JSON.stringify({
    ts: new Date().toISOString(), level: "fatal", event: "boot_failed",
    service: "mimox", error: "missing required env vars: " + missing.join(", "),
  }));
  process.exit(1);
}

if (process.env.DATA_STORE !== "postgres") {
  console.error(JSON.stringify({
    ts: new Date().toISOString(), level: "fatal", event: "boot_failed",
    service: "mimox", error: "DATA_STORE=postgres is required in production",
  }));
  process.exit(1);
}

console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "boot_migrate_deploy", service: "mimox" }));
execFileSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit", env: process.env });

console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "boot_starting_next", service: "mimox" }));
execFileSync("node", ["server.js"], { stdio: "inherit", env: process.env });
