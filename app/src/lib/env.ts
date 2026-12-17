// Strict environment validation with Zod.
// Production boot FAILS FAST when a required variable is missing or still
// holds a known insecure default. Never log secret values.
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

function isKnownInsecure(value: string): boolean {
  return KNOWN_INSECURE_DEFAULTS.has(value) || value.length < 16;
}

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

const envSchema = z.object({
  NODE_ENV: z.string().default("development"),
  DATA_STORE: z.string().optional(),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  JWT_SECRET: z
    .string()
    .min(32, "JWT_SECRET must be at least 32 characters")
    .refine((v) => !isKnownInsecure(v), "JWT_SECRET must not be a known insecure default"),
  NEXTAUTH_SECRET: z
    .string()
    .min(32, "NEXTAUTH_SECRET must be at least 32 characters")
    .refine((v) => !isKnownInsecure(v), "NEXTAUTH_SECRET must not be a known insecure default"),
  NEXTAUTH_URL: z.string().url("NEXTAUTH_URL must be a valid URL"),
});

type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | null = null;

export function validateEnv(opts?: { production?: boolean }): Env {
  if (cachedEnv) return cachedEnv;
  const production = opts?.production ?? isProduction();

  // In production, every service-backed variable is mandatory.
  // In development, DATABASE_URL/REDIS_URL are relaxed (mock store /
  // in-memory rate limiter) but JWT/NEXTAUTH secrets are still validated
  // when present to avoid shipping weak defaults.
  if (!process.env.NEXTAUTH_URL && process.env.RENDER_EXTERNAL_URL) {
    process.env.NEXTAUTH_URL = process.env.RENDER_EXTERNAL_URL;
  }
  const base = envSchema.safeParse(process.env);
  if (!base.success) {
    const issues = base.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`FATAL: invalid environment configuration — ${issues}`);
  }

  // Production-only hardening: refuse weak/insecure secrets even when
  // technically present, and ensure the real datastore is selected.
  if (production) {
    if (process.env.DATA_STORE !== "postgres") {
      throw new Error("FATAL: DATA_STORE=postgres is required in production");
    }
    if (!process.env.DATABASE_URL || process.env.DATABASE_URL.length < 10) {
      throw new Error("FATAL: DATABASE_URL must be set to a real PostgreSQL connection string in production");
    }
    if (!process.env.REDIS_URL || process.env.REDIS_URL.length < 10) {
      throw new Error("FATAL: REDIS_URL must be set to a real Redis connection string in production");
    }
    if (isKnownInsecure(process.env.JWT_SECRET ?? "")) {
      throw new Error("FATAL: JWT_SECRET must not be a known insecure default");
    }
    if (isKnownInsecure(process.env.NEXTAUTH_SECRET ?? "")) {
      throw new Error("FATAL: NEXTAUTH_SECRET must not be a known insecure default");
    }
  }

  cachedEnv = base.data;
  return base.data;
}

export function env(): Env {
  return validateEnv();
}

export function isProdDatastore(): boolean {
  return process.env.DATA_STORE === "postgres" && Boolean(process.env.DATABASE_URL);
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.REDIS_URL);
}

export { KNOWN_INSECURE_DEFAULTS, isProduction };
