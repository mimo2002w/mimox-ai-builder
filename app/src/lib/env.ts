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

const envSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_SECRET: z
    .string()
    .min(32, "JWT_SECRET must be at least 32 characters")
    .refine((v) => !isKnownInsecure(v), "JWT_SECRET must not be a known insecure default"),
  NEXTAUTH_SECRET: z.string().min(1, "NEXTAUTH_SECRET is required"),
  NEXTAUTH_URL: z.string().url("NEXTAUTH_URL must be a valid URL"),
  REDIS_URL: z.string().optional(),
});

type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | null = null;

export function validateEnv(): Env {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`FATAL: invalid environment configuration — ${issues}`);
  }
  cachedEnv = parsed.data;
  return parsed.data;
}

export function env(): Env {
  return validateEnv();
}

export { KNOWN_INSECURE_DEFAULTS };
