# MIMOX BUILDER AI

Professional AI-powered software development platform (Next.js 16.5.1 + React 19 + TypeScript strict + PostgreSQL).

## Platform
- App: `app/` (Next.js 16, React 19, Tailwind CSS v4)
- Port: `3200` (platform; deliberately NOT used by generated projects)
- Database: PostgreSQL (Prisma ORM) — production datastore
- Dev datastore: `.mimox_dev_db.json` (mock, never committed)
- Sessions/JWT: HttpOnly cookies + bcrypt

## Requirements
- Node.js 20+, npm
- PostgreSQL 15+ (production)
- Redis (production rate limiting)
- Docker (production sandbox; Docker daemon is required for `docker compose up`)

## Local development

```bash
cd app

# 1. Copy the environment example and fill in the values
cp .env.example .env
# Edit .env: DATABASE_URL, JWT_SECRET (>=32 chars), NEXTAUTH_SECRET, NEXTAUTH_URL

# 2. Install dependencies
npm install

# 3. Generate Prisma client
npx prisma generate

# 4. Run the dev server (port 3200)
npm run dev   # next dev -p 3200
```

The dev server uses the JSON mock store by default (`DATA_STORE` unset), so no
PostgreSQL is required for local development.

## Verify the baseline
```bash
npx tsc --noEmit          # must be zero errors
npm test                  # 48/48 passing
curl http://localhost:3200/api/health   # 200
curl -X POST http://localhost:3200/api/auth/login -H "Content-Type: application/json" -d '{"email":"...","password":"..."}'
```

## Production deployment

See `DEPLOYMENT.md` and `OPERATIONS.md`.

Short version:
```bash
# Build and run with Docker Compose (secrets from environment only)
docker compose -f docker-compose.prod.yml up --build
```
The app container exposes port `3200`. PostgreSQL/Redis/MinIO are NOT exposed on the host.
Required environment variables: `DATABASE_URL`, `JWT_SECRET`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, `REDIS_URL`, `DATA_STORE=postgres`.
Boot fails fast if any required secret is missing or insecure.

Health endpoints:
- `GET /api/health` — aggregate status (healthy / degraded / unhealthy)
- `GET /api/health/live` — liveness (process alive)
- `GET /api/health/ready` — readiness (db + redis + storage; 503 when not ready)

## Data safety
- Before any data change: back up `.mimox_dev_db.json` and run `pg_dump` of PostgreSQL.
- No data is ever deleted or replaced by migrations; the Mock->Postgres migration is idempotent and skips already-present rows.
- `.env`, `.mimox_dev_db.json`, `backups/`, `node_modules`, `.next`, and `mimox-workspaces/` are never committed to Git.

## Repository
- Git is initialized at the project root; commits are made after each phase.
- Secrets and the database are never tracked.
