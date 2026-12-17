import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const rand = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");
const outPath = path.resolve(process.cwd(), "..", ".env");

if (fs.existsSync(outPath)) {
  console.error(`Refusing to overwrite existing ${outPath}`);
  process.exit(1);
}

const pgPass = rand(24);
const redisPass = rand(24);
const minioPass = rand(24);

const content = `# Auto-generated production environment for docker-compose.prod.yml
DATA_STORE="postgres"
POSTGRES_USER="mimox"
POSTGRES_PASSWORD="${pgPass}"
POSTGRES_DB="mimox"
DATABASE_URL="postgresql://mimox:${pgPass}@postgres:5432/mimox?schema=public"

REDIS_PASSWORD="${redisPass}"
REDIS_URL="redis://:${redisPass}@redis:6379"

JWT_SECRET="${rand(48)}"
NEXTAUTH_SECRET="${rand(36)}"
NEXTAUTH_URL="http://localhost:3200"
NEXT_PUBLIC_APP_NAME="MIMOX BUILDER AI"
NEXT_PUBLIC_APP_URL="http://localhost:3200"

MINIO_ROOT_USER="minioadmin"
MINIO_ROOT_PASSWORD="${minioPass}"
STORAGE_ENDPOINT="http://minio:9000"
STORAGE_ACCESS_KEY="minioadmin"
STORAGE_SECRET_KEY="${minioPass}"
STORAGE_BUCKET="mimox"
STORAGE_REGION="us-east-1"

KILO_CODE_API_URL=""
KILO_CODE_API_KEY=""
KILO_API_KEY=""
MIMOX_AGENT_MODEL="kilo-auto/free"
SANDBOX_IMAGE="node:20-alpine"
MIMOX_TERMINAL_LOCAL="false"
`;

fs.writeFileSync(outPath, content, "utf8");
console.log(`Generated production secrets at ${outPath}`);
