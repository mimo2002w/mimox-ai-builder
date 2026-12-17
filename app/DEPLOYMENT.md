# MIMOX BUILDER AI — Production Deployment Guide

This guide covers deploying MIMOX BUILDER AI to a production server using Docker Compose. All secrets are supplied as environment variables only — **no secrets are baked into the image**.

---

## Prerequisites

- **Docker** (20.10+) and **Docker Compose** (v2+)
- A Linux server with Docker daemon running
- Domain name with DNS pointing to the server (for `NEXTAUTH_URL`)
- SSL/TLS termination (recommended: reverse proxy like Nginx/Traefik/Caddy)

---

## Quick Start (TL;DR)

```bash
# 1. Clone and enter project root
git clone <your-repo>
cd MIMOX-BUILDER-AI

# 2. Create production .env from example
cp app/.env.example .env
# Edit .env with REAL secrets (see "Required Secrets" below)

# 3. Build and start the stack
docker compose -f docker-compose.prod.yml up --build -d

# 4. Verify
curl http://localhost:3200/api/health
# Expect: {"ok":true,"service":"MIMOX BUILDER AI","status":"healthy",...}
```

---

## Required Secrets (`.env` at project root)

| Variable | Description | Generation Hint |
|----------|-------------|-----------------|
| `DATABASE_URL` | PostgreSQL connection string (internal network) | `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?schema=public` |
| `JWT_SECRET` | Signing key for access/refresh tokens (≥32 chars, not a known default) | `openssl rand -base64 48` |
| `NEXTAUTH_SECRET` | NextAuth session encryption key | `openssl rand -base64 32` |
| `NEXTAUTH_URL` | Canonical origin (HTTPS in production) | `https://your-domain.com` |
| `DATA_STORE` | **Must be `postgres` in production** | `postgres` |
| `POSTGRES_USER` | Database superuser name | `mimox` |
| `POSTGRES_PASSWORD` | Database superuser password | `openssl rand -base64 24` |
| `POSTGRES_DB` | Database name | `mimox` |
| `REDIS_PASSWORD` | Redis auth password | `openssl rand -base64 24` |

**Boot fails fast** if any required secret is missing or matches a known insecure default (see `src/lib/env.ts` and `scripts/boot.mjs`).

---

## Optional Secrets (enable features)

| Variable | Feature | Notes |
|----------|---------|-------|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth sign-in | Configure in Google Cloud Console |
| `GOOGLE_REDIRECT_URI` | Override OAuth callback | Defaults to `${NEXTAUTH_URL}/api/auth/google/callback` |
| `STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`, `STORAGE_BUCKET`, `STORAGE_REGION` | MinIO/S3 object storage | For file uploads in projects |
| `KILO_CODE_API_URL`, `KILO_CODE_API_KEY` | Kilo Code AI agent integration | If using external AI provider |
| `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD` | MinIO admin credentials | Only if using bundled MinIO |
| `NEXT_PUBLIC_ENABLE_WS`, `NEXT_PUBLIC_ENABLE_TERMINAL` | Enable WebSocket/Terminal UI | `"true"` or `"false"` |
| `MIMOX_TERMINAL_LOCAL` | **Production: `"false"`** | Local host terminal disabled in prod; uses project Sandbox Docker |

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                    Host Server (Port 3200)                  │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  mimox-app (Next.js standalone, non-root user)      │   │
│  │  - Exposes 3200 → host 3200                         │   │
│  │  - Mounts /var/run/docker.sock for Sandbox          │   │
│  │  - Mounts ./mimox-workspaces for project isolation  │   │
│  └─────────────────────────────────────────────────────┘   │
│         │              │              │                    │
│         ▼              ▼              ▼                    │
│  ┌──────────┐   ┌──────────┐   ┌──────────┐               │
│  │ postgres │   │  redis   │   │  minio   │               │
│  │  :5432   │   │  :6379   │   │  :9000   │               │
│  │(internal)│   │(internal)│   │(internal)│               │
│  └──────────┘   └──────────┘   └──────────┘               │
│         │              │              │                    │
│         └──────────────┴──────────────┘                    │
│                    mimox-network (bridge)                  │
└─────────────────────────────────────────────────────────────┘
```

- **Only port 3200** is exposed on the host.
- PostgreSQL, Redis, MinIO are **internal only** (no host ports).
- App container runs as **non-root user** (`nextjs:nodejs`, UID 1001).
- Resource limits: 2 CPU, 2GB RAM, 200 pids.

---

## Step-by-Step Deployment

### 1. Prepare the Server

```bash
# Update and install Docker
sudo apt update && sudo apt install -y docker.io docker-compose-plugin
sudo systemctl enable --now docker

# Add your user to docker group (logout/login after)
sudo usermod -aG docker $USER
```

### 2. Configure Reverse Proxy (Recommended)

**Nginx example** (`/etc/nginx/sites-available/mimox`):

```nginx
server {
    listen 80;
    server_name your-domain.com;

    location / {
        proxy_pass http://localhost:3200;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 86400;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/mimox /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

**Get TLS with Certbot:**

```bash
sudo certbot --nginx -d your-domain.com
```

Update `NEXTAUTH_URL=https://your-domain.com` in `.env` after TLS is active.

### 3. Create Production `.env`

```bash
cd /path/to/MIMOX-BUILDER-AI
cp app/.env.example .env
```

Edit `.env` with **real generated secrets** (see table above). **Never use the example values in production.**

Key production values:
```env
DATA_STORE=postgres
DATABASE_URL=postgresql://mimox:${POSTGRES_PASSWORD}@postgres:5432/mimox?schema=public
NEXTAUTH_URL=https://your-domain.com
JWT_SECRET=<openssl rand -base64 48>
NEXTAUTH_SECRET=<openssl rand -base64 32>
POSTGRES_PASSWORD=<openssl rand -base64 24>
REDIS_PASSWORD=<openssl rand -base64 24>
MINIO_ROOT_PASSWORD=<openssl rand -base64 24>
MIMOX_TERMINAL_LOCAL=false
```

### 4. Build and Start

```bash
docker compose -f docker-compose.prod.yml up --build -d
```

First run pulls base images and builds the Next.js standalone output (~2–5 min).

### 5. Verify Deployment

```bash
# Health check (should return "healthy" once DB is ready)
curl https://your-domain.com/api/health

# Liveness (process alive)
curl https://your-domain.com/api/health/live

# Readiness (db + redis + storage; 503 when not ready)
curl https://your-domain.com/api/health/ready

# Expected (JSON): {"ok":true,"service":"MIMOX BUILDER AI","status":"healthy","ready":true,"live":true,...}

# Check container logs
docker compose -f docker-compose.prod.yml logs -f mimox-app
```

**Optional Sandbox profile** — run project terminal/preview in an isolated
container instead of the app container:

```bash
docker compose -f docker-compose.prod.yml --profile sandbox up -d mimox-sandbox
```

Set `MIMOX_SANDBOX_RUN=true` in `.env` to require the sandbox for project
execution.

**Boot sequence logged by `scripts/boot.mjs`:**
```
{"ts":"...","level":"info","event":"boot_env_validated","service":"mimox"}
{"ts":"...","level":"info","event":"boot_migrate_deploy","service":"mimox"}
{"ts":"...","level":"info","event":"boot_starting_next","service":"mimox"}
```

### 6. Create First Admin User

The platform has no default users. Register via the UI at `https://your-domain.com/register`, then promote to admin:

```bash
docker compose -f docker-compose.prod.yml exec postgres psql -U mimox -d mimox -c \
  "UPDATE \"User\" SET role='ADMIN' WHERE email='your@email.com';"
```

---

## Operations

### View Logs

```bash
# All services
docker compose -f docker-compose.prod.yml logs -f

# App only
docker compose -f docker-compose.prod.yml logs -f mimox-app

# Database
docker compose -f docker-compose.prod.yml logs -f postgres
```

### Restart Services

```bash
docker compose -f docker-compose.prod.yml restart mimox-app
docker compose -f docker-compose.prod.yml restart postgres redis
```

### Database Migrations

Migrations run automatically on boot (`prisma migrate deploy` in `scripts/boot.mjs`). To run manually:

```bash
docker compose -f docker-compose.prod.yml exec mimox-app npx prisma migrate deploy
```

### Backup Database

```bash
# PostgreSQL dump
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U mimox mimox > backup-$(date +%F).sql

# Or from host (if port exposed temporarily)
pg_dump -h localhost -U mimox mimox > backup.sql
```

### Update Application

```bash
git pull
docker compose -f docker-compose.prod.yml up --build -d
# Zero-downtime: new container starts health checks before old stops
```

### Scale Down (Maintenance)

```bash
docker compose -f docker-compose.prod.yml stop mimox-app
# postgres/redis/minio keep running
docker compose -f docker-compose.prod.yml start mimox-app
```

### Full Teardown (Data Loss!)

```bash
docker compose -f docker-compose.prod.yml down -v
# -v removes named volumes (PostgreSQL, Redis, MinIO data)
```

---

## Security Checklist

- [ ] All secrets in `.env` are **generated**, not copied from examples
- [ ] `JWT_SECRET` ≥ 32 chars, not a known default
- [ ] `NEXTAUTH_URL` uses **HTTPS** in production
- [ ] Reverse proxy terminates TLS (app sees `X-Forwarded-Proto: https`)
- [ ] PostgreSQL/Redis/MinIO **not exposed** on host ports
- [ ] App container runs as **non-root** user
- [ ] Docker socket mounted **read-only** if possible (app needs it for Sandbox)
- [ ] `.env` file permissions: `chmod 600 .env`
- [ ] Regular `pg_dump` backups scheduled
- [ ] Log aggregation / monitoring configured

---

## Troubleshooting

### Health check returns `degraded` / `live: false`

- `DATA_STORE` not set to `postgres`
- `DATABASE_URL` incorrect or postgres not healthy
- Check: `docker compose -f docker-compose.prod.yml logs postgres`

### Boot fails with "FATAL: invalid environment configuration"

- Missing required var (`DATABASE_URL`, `JWT_SECRET`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL`)
- `JWT_SECRET` too short (<32) or matches known insecure default
- `NEXTAUTH_URL` not a valid URL

### Container exits immediately

```bash
docker compose -f docker-compose.prod.yml logs mimox-app
# Look for boot.mjs fatal errors
```

### WebSocket / Terminal not working

- Ensure reverse proxy passes `Upgrade` headers (see Nginx config above)
- `NEXT_PUBLIC_ENABLE_WS=true` and `NEXT_PUBLIC_ENABLE_TERMINAL=true` in `.env`
- `MIMOX_TERMINAL_LOCAL=false` (production uses Sandbox Docker)

### Permission errors on `mimox-workspaces`

```bash
# Fix ownership (host UID may differ from container UID 1001)
sudo chown -R 1001:1001 ./mimox-workspaces
```

---

## File Reference

| File | Purpose |
|------|---------|
| `docker-compose.prod.yml` | Production service definitions |
| `Dockerfile` | Multi-stage build (builder → runner, non-root) |
| `app/scripts/boot.mjs` | Production entry: env validation → migrate → start |
| `app/src/lib/env.ts` | Shared Zod schema for env validation |
| `app/.env.example` | Template for all environment variables |
| `app/prisma/schema.prisma` | Database schema (auto-migrated on boot) |

---

## Support

- Application logs: `docker compose -f docker-compose.prod.yml logs -f mimox-app`
- Health endpoint: `GET /api/health` (returns `ready`, `live`, `checks.database`)
- Prisma Studio (dev only): `npx prisma studio` (requires `DATABASE_URL`)