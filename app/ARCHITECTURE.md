# MIMOX BUILDER AI — System Architecture

## 1. Overview
Browser-based AI-powered software development platform.
Frontend: Next.js 16 (React 19, TypeScript, Tailwind CSS v4).
Backend: Next.js API routes (App Router) + PostgreSQL.
Real-time: Server-Sent Events (SSE) via the agent-bus — NOT Socket.io.
Editor: Monaco Editor.
Terminal: Kilo sandbox agent executed via API routes — NOT xterm.js in the browser.
Storage: Project file content stored in PostgreSQL (`ProjectFile.content`) with an on-disk mirror under `mimox-workspaces/.mimox_workspaces/<projectId>/` — NOT S3/object storage.

## 2. Tech Stack
| Layer | Technology | Status |
|-------|-----------|--------|
| Framework | Next.js 16.5.1 (App Router, Turbopack) | Implemented |
| Language | TypeScript 5 (strict) | Implemented |
| Styling | Tailwind CSS v4 | Implemented |
| Database | PostgreSQL + Prisma ORM | Implemented |
| Auth | Custom JWT + bcrypt (HttpOnly cookies) | Implemented |
| Real-time | SSE via agent-bus (Socket.io NOT implemented) | Implemented (SSE) |
| Editor | @monaco-editor/react | Implemented |
| Terminal | Kilo sandbox via API (xterm.js NOT implemented) | Implemented (API) |
| Icons | Lucide React | Implemented |
| Storage | PostgreSQL + on-disk mirror (S3/MinIO NOT implemented) | Implemented |
| Sandbox | Docker containers per workspace (planned; Docker not verified on host) | Planned |

## 3. Database Schema (Prisma)
Multi-tenant. Every resource belongs to a `User`. Workspaces isolate projects.

Models: User, Account, Session, VerificationToken, Project, Workspace, ProjectFile (with version/optimistic locking, binary flag, mimeType), AIActivity, TerminalSession, ProjectMember, ProjectInvite, AuditLog, Setting, Conversation, ChatMessage, KiloSession, KiloSessionMessage.

Key relations:
- User 1:N Projects
- User :N Workspaces
- Project 1:N Files, 1:N AIActivity, 1:N TerminalSession
- Workspace 1:N Projects

Application-level isolation enforced on every query by `ownerId`/`userId`.

## 4. API Routes (Next.js App Router)
- `GET /api/health` — live DB check + ready status
- `POST /api/auth/register`, `/api/auth/login`
- `GET/POST /api/projects`
- `GET/PATCH/DELETE /api/projects/[id]`
- `GET/POST /api/projects/[id]/files`
- `GET/PATCH/DELETE /api/projects/[id]/files/[...path]`
- `POST /api/projects/[id]/files/rename`
- `GET/POST /api/projects/[id]/git/log` — project version history
- `POST /api/projects/[id]/git/restore` — restore a project version
- `POST /api/projects/[id]/kilo/run` — unified Kilo agent engine
- `POST /api/projects/[id]/agent/run` — legacy engine (disabled by default)
- `POST /api/auth/forgot-password`, `/api/auth/reset-password`

## 5. Kilo Code Integration Layer
Unified engine at `/api/projects/[id]/kilo/run`:
- Syncs DB <-> on-disk workspace mirror both directions.
- Runs the Kilo server in the project mirror; streams tool events (read/write/edit/bash) as SSE.
- Verify→Repair loop: runs project checks (test/typecheck/lint/build) and feeds failures back for a bounded number of repair rounds (default 2, configurable via `MIMOX_VERIFY_REPAIR_ROUNDS`).
- Usage counters (runs/tools per user) are logged to the audit trail.

Legacy `/api/projects/[id]/agent/run` is disabled by default (`MIMOX_LEGACY_AGENT_RUN_ENABLED=true` to re-enable as a documented fallback).

## 6. Security
- Passwords hashed with bcrypt (12 rounds).
- JWT access (15m) + refresh (7d) tokens in HttpOnly cookies.
- `DATA_STORE=postgres` required in production; fail-fast boot if `JWT_SECRET`/`DATABASE_URL` missing or insecure defaults (Zod validation).
- No hardcoded secrets; all configuration via `.env`/environment at runtime.
- CSRF (Origin) check on cookie-authenticated mutating API requests.
- Security headers: CSP, HSTS, X-Content-Type-Options, X-Frame-Options.
- Rate limiting per user (Redis in production, in-memory dev-only).
- Audit log for all sensitive mutations.
- Terminal execution sandboxed (Docker, no host access, resource limits) — planned.
- File path traversal protection.

## 7. Real-Time Activity
AI activity events broadcast per project via SSE (agent-bus) — WebSocket rooms NOT implemented.
Events: analyzing, reading, creating, editing, installing, running, testing, detecting, fixing, completed.

## 8. Deployment
- Dockerfile (Next.js standalone output, non-root user, `.env` NOT copied into image) + docker-compose.prod.yml (app, postgres, redis, minio).
- Secrets supplied as environment variables only; never baked into the image.
- `prisma migrate deploy` runs in the production boot path (`scripts/boot.mjs`).
- Health check endpoint `/api/health`.
- Backups: `pg_dump` of PostgreSQL + copy of `.mimox_dev_db.json` before any data change (see DEPLOYMENT.md).
- `MIMOX_TERMINAL_LOCAL=0` in production: terminal runs inside the project Sandbox Docker, not on the platform host.

## 9. Phases
PHASE 0: Security & baseline (Git, backups, tsc/tests/curl, data counts)
PHASE 1: Real database migration (Mock JSON -> PostgreSQL, fail-fast datastore, migrate deploy)
PHASE 2: Docker & real isolation (standalone image, secure compose, central port guard)
PHASE 3: Security (Zod env validation, CSRF, security headers, Redis rate-limit, audit log)
PHASE 4: Professional workspace (unified mirror, per-project Git, versioning, binaries, quotas)
PHASE 5: Professional agent (sandbox run, repair rounds, legacy engine disabled, usage counters, disk-walker layer)
PHASE 6: Operations & documentation (health DB check, structured logging, lint scoping, docs)
