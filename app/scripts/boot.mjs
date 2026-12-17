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
  NODE_ENV: z.string().default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  NEXTAUTH_SECRET: z.string().min(32, "NEXTAUTH_SECRET must be at least 32 characters"),
  NEXTAUTH_URL: z.string().url("NEXTAUTH_URL must be a valid URL"),
});

function isKnownInsecure(value) {
  return KNOWN_INSECURE_DEFAULTS.has(value) || value.length < 16;
}

function fatal(msg) {
  console.error(JSON.stringify({ ts: new Date().toISOString(), level: "fatal", event: "boot_failed", service: "mimox", error: msg }));
  process.exit(1);
}

if (!process.env.NEXTAUTH_URL && process.env.RENDER_EXTERNAL_URL) {
  process.env.NEXTAUTH_URL = process.env.RENDER_EXTERNAL_URL;
}

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
  fatal(`invalid environment configuration — ${issues}`);
}

const REQUIRED_FOR_PROD = ["DATABASE_URL", "REDIS_URL", "JWT_SECRET", "NEXTAUTH_SECRET", "NEXTAUTH_URL"];
const missing = REQUIRED_FOR_PROD.filter((k) => !process.env[k]);
if (missing.length > 0) fatal("missing required env vars: " + missing.join(", "));

if (process.env.NODE_ENV === "production") {
  if (process.env.DATA_STORE !== "postgres") {
    fatal("DATA_STORE=postgres is required in production");
  }
  if (isKnownInsecure(process.env.JWT_SECRET ?? "")) {
    fatal("JWT_SECRET must not be a known insecure default");
  }
  if (isKnownInsecure(process.env.NEXTAUTH_SECRET ?? "")) {
    fatal("NEXTAUTH_SECRET must not be a known insecure default");
  }
}

console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "boot_env_validated", service: "mimox" }));
console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "boot_migrate_deploy", service: "mimox" }));
const prismaEnv = {
  ...process.env,
  NODE_PATH: process.env.NODE_PATH
    ? `${process.env.NODE_PATH}:/usr/local/lib/node_modules`
    : "/usr/local/lib/node_modules",
};

try {
  execFileSync("prisma", ["migrate", "deploy"], { stdio: "pipe", env: prismaEnv });
} catch (err) {
  const out = `${err?.stdout?.toString?.() ?? ""}\n${err?.stderr?.toString?.() ?? ""}`;
  console.error(out);
  const match = out.match(/The `([^`]+)` migration started at .* failed/);
  if (out.includes("P3009") && match?.[1]) {
    console.log(JSON.stringify({ ts: new Date().toISOString(), level: "warn", event: "boot_migrate_resolve", migration: match[1], service: "mimox" }));
    execFileSync("prisma", ["migrate", "resolve", "--rolled-back", match[1]], { stdio: "inherit", env: prismaEnv });
    execFileSync("prisma", ["migrate", "deploy"], { stdio: "inherit", env: prismaEnv });
  } else {
    throw err;
  }
}

console.log(JSON.stringify({ ts: new Date().toISOString(), level: "info", event: "boot_starting_next", service: "mimox" }));
execFileSync("node", ["server.js"], { stdio: "inherit", env: process.env });
