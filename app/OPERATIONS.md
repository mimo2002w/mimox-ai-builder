# MIMOX BUILDER AI — Operations Guide

Production operations: backups, restore, updates, health monitoring, process
management, and troubleshooting. All secrets are supplied as environment
variables only — never baked into the Docker image.

---

## 1. Architecture (runtime)

```
Host (port 3200)
└── mimox-app  (Next.js standalone, non-root user nextjs:1001)
    ├── /api/health        — aggregate health (healthy / degraded / unhealthy)
    ├── /api/health/live   — liveness (process alive)
    └── /api/health/ready  — readiness (db + redis + storage)
         │
    mimox-network (internal bridge)
    ├── postgres:15-alpine  (named volume mimox_postgres_data) — no host port
    ├── redis:7-alpine      (named volume mimox_redis_data)    — no host port
    └── minio               (optional, named volume)           — no host port

Optional (--profile sandbox):
    mimox-sandbox (node:20-alpine) — isolated project terminal/preview host
```

Only port `3200` is exposed on the host. PostgreSQL, Redis, and MinIO are
internal-only.

---

## 2. Local development

```bash
cd app

# 1. Copy the environment example
cp .env.example .env
# Edit .env: DATABASE_URL, JWT_SECRET (>=32 chars), NEXTAUTH_SECRET, NEXTAUTH_URL

# 2. Install dependencies
npm install

# 3. Generate Prisma client
npx prisma generate

# 4. Run the dev server (port 3200)
npm run dev   # next dev -p 3200

# 5. Baseline checks
npx tsc --noEmit   # zero errors
npm test           # all tests pass
curl http://localhost:3200/api/health
```

Local dev uses the JSON mock store by default (`DATA_STORE` unset); no
PostgreSQL required.

---

## 3. Production deployment (Docker Compose)

```bash
# 1. Create production .env at the project root
cp app/.env.example .env
# Edit .env with REAL generated secrets (never the example values).

# 2. Build and start the stack
docker compose -f docker-compose.prod.yml up --build -d

# 3. Verify
curl http://localhost:3200/api/health
# Expect {"ok":true,"status":"healthy",...}
curl http://localhost:3200/api/health/live
curl http://localhost:3200/api/health/ready
```

Required secrets (generate with `openssl rand -base64 N`):
- `DATABASE_URL`, `JWT_SECRET` (≥32), `NEXTAUTH_SECRET` (≥32), `NEXTAUTH_URL`
- `REDIS_URL`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`

Boot fails fast (`scripts/boot.mjs` + `src/lib/env.ts`) if any required
secret is missing, insecure, or `DATA_STORE != postgres` in production.

### Optional sandbox profile

Project terminal/preview can run in an isolated sandbox container:

```bash
docker compose -f docker-compose.prod.yml --profile sandbox up -d mimox-sandbox
```

---

## 4. Health monitoring

| Endpoint | Meaning | Returns 200 when |
|----------|---------|------------------|
| `/api/health/live` | Liveness | process is alive |
| `/api/health/ready` | Readiness | db + redis + storage reachable |
| `/api/health` | Aggregate | full dependency report |

Status values: `healthy`, `degraded`, `unhealthy`.
- `healthy`: process up, database/redis/storage all reachable.
- `degraded`: process up, but one or more dependencies are down.
- `unhealthy`: process cannot serve.

Every response includes `x-request-id`. Logs are structured JSON with one
line per event; secrets (password, token, secret, key, database_url,
redis_url, authorization) are redacted as `[REDACTED]`.

Configure your orchestrator (systemd, Docker restart policy, k8s probes):
- `live` → container liveness probe (restart on failure)
- `ready` → readiness probe (stop traffic on 503)

---

## 5. Backups and restore

### PostgreSQL (production datastore)

```bash
# Backup
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" > backups/mimox-$(date +%F).sql

# Restore (drops and recreates data — review before running in prod)
docker compose -f docker-compose.prod.yml exec -T postgres \
  psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" < backups/mimox-YYYY-MM-DD.sql
```

### Project workspaces (on-disk mirror)

```bash
# The workspace mirror lives under ./mimox-workspaces (bind-mounted into the
# app container). Back up the whole directory:
tar -czf backups/workspaces-$(date +%F).tar.gz mimox-workspaces
```

### Before any migration/data change

Take a `pg_dump` of PostgreSQL **and** copy the workspace directory. Never
delete user data; migrations are additive and idempotent.

```bash
npm run db:backup   # wrapper around pg_dump (see scripts/db-backup.mjs)
npm run db:verify   # verify backup integrity with pg_restore --list
```

---

## 6. Updates

```bash
git pull
# Rebuild with no downtime: new container passes health checks before old stops
docker compose -f docker-compose.prod.yml up --build -d
# Apply pending migrations
docker compose -f docker-compose.prod.yml exec mimox-app npx prisma migrate deploy
```

---

## 7. Process management

The platform tracks every project terminal/preview/agent process in-memory.
A production reaper (`src/lib/process-reaper.ts`) runs every
`MIMOX_REAP_INTERVAL_MS` (default 60s) and:

- reaps exited/orphaned processes (never active project processes)
- removes terminalised entries older than `MIMOX_PROCESS_TTL_MS` (default 1h)
- warns when tracked-process counts exceed `MIMOX_MAX_TRACKED_PROCESSES` /
  `MIMOX_MAX_TRACKED_TERMINALS`

Resource limits are enforced per container (cpus, mem_limit, pids_limit) in
`docker-compose.prod.yml`.

Preview and Terminal run isolated from the platform core:
- Preview dev servers spawn on free loopback ports, never port 3200.
- Production terminal (`MIMOX_TERMINAL_LOCAL=false`) runs inside the project
  Sandbox Docker, not on the platform host.
- Port 3200 is reserved for the platform (`assertPortNotProtected`).

---

## 8. Logs

```bash
# All services
docker compose -f docker-compose.prod.yml logs -f

# App only (structured JSON, one line per event)
docker compose -f docker-compose.prod.yml logs -f mimox-app

# Database
docker compose -f docker-compose.prod.yml logs -f postgres
```

Secret values are redacted from logs. Do not pipe logs to untrusted
destinations without reviewing redaction.

---

## 9. Troubleshooting

| Symptom | Likely cause | Check |
|---------|-------------|-------|
| Boot fails: "invalid environment configuration" | Missing/weak secret | `.env` values; `scripts/boot.mjs` logs |
| `/api/health` status `degraded` | DB/Redis/storage down | `docker compose logs postgres redis` |
| `/api/health/ready` returns 503 | Readiness dependency down | same as above |
| Container exits immediately | Boot.mjs fatal | `docker compose logs mimox-app` |
| Health check `live: false` | `DATA_STORE != postgres` or DB unreachable | `.env`, postgres health |
| Permission errors on `mimox-workspaces` | UID mismatch (container 1001) | `chown -R 1001:1001 mimox-workspaces` |
| Terminal/preview unavailable | Sandbox off / docker unavailable | `MIMOX_SANDBOX_RUN`, docker daemon |

### Secret safety checklist

- [ ] No secrets in `.env.example` (all illustrative placeholders)
- [ ] `JWT_SECRET` / `NEXTAUTH_SECRET` ≥ 32 chars, not known defaults
- [ ] `NEXTAUTH_URL` uses HTTPS in production
- [ ] `.env` permissions `chmod 600`
- [ ] PostgreSQL / Redis / MinIO not exposed on host ports
- [ ] App container runs as non-root (`nextjs`)
- [ ] `.env` not copied into the Docker image (`.dockerignore`)
- [ ] Regular `pg_dump` backups scheduled
