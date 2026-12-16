# MIMOX BUILDER AI — System Architecture

## 1. Overview
Browser-based AI-powered software development platform.
Frontend: Next.js 16 (React 19, TypeScript, Tailwind CSS v4).
Backend: Next.js API routes (Server Actions) + PostgreSQL.
Real-time: WebSockets (Socket.io) for live AI activity & terminal output.
Editor: Monaco Editor.
Terminal: xterm.js + isolated sandbox.
Storage: Object storage (S3-compatible) for project files.

## 2. Tech Stack
| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16.5.1 (App Router, Turbopack) |
| Language | TypeScript 5 |
| Styling | Tailwind CSS v4 |
| Database | PostgreSQL + Prisma ORM |
| Auth | NextAuth.js / custom JWT + bcrypt |
| Real-time | Socket.io |
| Editor | @monaco-editor/react |
| Terminal | xterm.js + xterm-addon-fit |
| Icons | Lucide React |
| Storage | AWS S3 / MinIO / local FS (dev) |
| Sandbox | Docker containers per workspace (prod) |

## 3. Database Schema (Prisma)
Multi-tenant. Every resource belongs to a `User`. Workspaces isolate projects.

Models: User, Account, Session, VerificationToken, Project, Workspace, File, AIActivity, TerminalSession, ProjectMember, Invite, AuditLog.

Key relations:
- User 1:N Projects
- User :N Workspaces
- Project 1:N Files, 1:N AIActivity, 1:N TerminalSession
- Workspace 1:N Projects

RLS / application-level isolation enforced on every query by `userId`.

## 4. API Routes (Next.js App Router)
- `POST /api/auth/register`, `/api/auth/login`, `/api/auth/logout`
- `GET /api/auth/me`
- `GET/POST /api/projects`
- `GET/PATCH/DELETE /api/projects/[id]`
- `GET/POST /api/projects/[id]/files`
- `GET/PATCH/PUT/DELETE /api/projects/[id]/files/[...path]`
- `POST /api/projects/[id]/ai/generate` — Kilo Code integration entrypoint
- `GET /api/projects/[id]/ai/activity` — streamed AI events (SSE / WS)
- `POST /api/projects/[id]/terminal/exec`
- `WS /api/terminal/[id]/socket`
- `GET /api/health`

## 5. Kilo Code Integration Layer
Interface `KiloAgent`:
- `analyzeRequest(project, prompt) -> ActivityEvent[]`
- `readFiles(paths) -> FileContent[]`
- `createFile(path, content) -> void`
- `editFile(path, edits) -> void`
- `runCommand(cmd, cwd) -> Stream<output>`
- `installPackage(pkg) -> Stream<output>`
- `testProject() -> TestResult[]`
- `detectErrors() -> Error[]`
- `fixIssues() -> Fix[]`

Real Kilo Code engine to be wired via its official SDK/API. Until available, a mock adapter implements the same interface for UI development.

## 6. Security
- Passwords hashed with bcrypt (12 rounds).
- JWT access (15m) + refresh (7d) tokens in HttpOnly cookies.
- CSRF protection on state-changing routes.
- Rate limiting per IP + per user.
- Input validation with Zod.
- Terminal execution sandboxed (Docker, no host access, resource limits).
- File path traversal protection.
- XSS / SQL injection protection (Prisma parameterized, React auto-escape).
- Audit log for all mutations.

## 7. Real-Time Activity
AI activity events broadcast per project via WebSocket rooms (`project:<id>`).
Events: analyzing, reading, creating, editing, installing, running, testing, detecting, fixing, completed.
Each event has: type, message, timestamp, status (pending/in_progress/completed/failed), optional payload.

## 8. Deployment
- Dockerfile + docker-compose (app, postgres, redis, minio).
- Environment variables: DATABASE_URL, NEXTAUTH_SECRET, JWT_SECRET, STORAGE_ENDPOINT, etc.
- Health check endpoint `/api/health`.
- Backups: daily pg_dump + object storage versioning.

## 9. Phases
PHASE 1: Research & Architecture (this document)
PHASE 2: Backend & Database (Prisma schema, PostgreSQL, API routes)
PHASE 3: Authentication & Multi-tenant
PHASE 4: Workspace Infrastructure (Monaco, terminal, explorer, preview)
PHASE 5: Kilo Code Integration Layer
PHASE 6: MIMOX Brand Identity & UI/UX (all screens)
PHASE 7: Security & Stability
PHASE 8: Testing
PHASE 9: Production Deployment
