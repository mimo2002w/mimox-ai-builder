// Production boot entry for MIMOX BUILDER AI.
// 1. Fail-fast validation of required environment variables (Zod).
// 2. Run `prisma migrate deploy` to apply the schema to PostgreSQL.
// 3. Start the Next.js production server (standalone output).
import { execFileSync } from "node:child_process";
import { z } from "zod";

const KNOWN_INSECURE_DEFAULTS = new Set([
  "mimox-dev-secret-change-in-production-min-32-chars",
  "mimox-dev-secret-change-in-production",
  "mimox-jwt-secret-change-in-production",
  "change-me",
  "please-change-me",
  "insecure",
  "default",
  "secret",
  "password",
]);

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_SECRET: z
    .string()
    .min(32, "JWT_SECRET must be at least 32 characters")
    .refine((v) => !KNOWN_INSECURE_DEFAULTS.has(v) && v.length >= 16, "JWT_SECRET must not be a known insecure default"),
  NEXTAUTH_SECRET: z.string().min(1, "NEXTAUTH_SECRET is required"),
  NEXTAUTH_URL: z.string().url("NEXTAUTH_URL must be a valid URL"),
});

function fatal(msg: string) {
  console.error(JSON.stringify({ ts: new Date().toISOString(), level: "fatal", event: "boot_failed", service: "mimox", error: msg }));
  process.exit(1);
}

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  fatal(`invalid environment configuration — ${issues}`);
}

const REQUIRED_FOR_PROD = ["DATABASE_URL", "JWT_SECRET", "NEXTAUTH_SECRET"];
const missing = REQUIRED_FOR_PROD.filter((k) => !process.env[k]);
if (missing.length > 0) fatal("missing required env vars: " + missing.join(", "));

if (process.env.DATA_STORE !== "postgres") {
  fatal("DATA_STORE=postgres is required in production");
}

console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "boot_env_validated", service: "mimox" }));
console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "boot_migrate_deploy", service: "mimox" }));
execFileSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit", env: process.env });

console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "boot_starting_next", service: "mimox" }));
execFileSync("node", ["server.js"], { stdio: "inherit", env: process.env });
