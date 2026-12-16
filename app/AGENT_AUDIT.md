# MIMOX Agent Architecture Audit (pre-Phase 1–10 upgrade)

## Existing capabilities (verified working, preserved)

| Area | State |
|---|---|
| Kilo server engine (`kilo/run`) | Auth+ownership, tool/text streaming, abort kills process tree, watcher syncs writes live, `file` frames on run stream |
| Kilo CLI + Gateway engines (`agent.ts`) | `runAgent` auto-selects CLI→Gateway fallback; Gateway tool loop with its own tools; both publish to the bus and persist `AIActivity` |
| File sync | `fs-watcher` (hash-diff, debounce), `project-files` helpers publish `FILE_CHANGED` after every DB write, DB↔disk mirroring for preview |
| SSE | `/ai/events` replays history; `agent-bus` has per-project seq + `replay(afterSeq)`; clients dedupe by event id and resync on reconnect |
| Preview | Static serving from DB (authenticated, MIME, base rewriting) + dev-server lifecycle (free port, install-once, health check, tree kill) |
| Editors | Workspace (textarea, multi-tab buffers, dirty/conflict protection) and Studio (Monaco, dirty flags, conflicts), both live-sync via SSE |
| Auth | Cookie JWT via proxy + `getCurrentUser`; every project route checks `ownerId` |
| Conversations | `Conversation`/`ChatMessage` models + API exist, but workspace/studio UIs never load history (messages always start empty) |

## Missing / weak

1. **No project understanding**: agent gets only `list_files` (paths+sizes) then reads whole files. No manifests parsing, symbols, imports, entrypoints, API-route discovery, ignore rules, or relevance retrieval. Whole-file reads waste tokens and miss structure.
2. **No planning surface**: Gateway has no plan tool; Kilo's `todowrite` output is reduced to the word "Todo" (todos payload discarded in `kilo/run`).
3. **Activity events are thin**: no `sessionId`, `path`, or `durationMs` fields; Kilo tool events carry only a basename target; no structured test results; `persistActivity` maps new types onto a restrictive Prisma enum (unknown types would fail on Postgres).
4. **No diffs**: file-change events carry new content only — no before/after, no +/- stats, so the UI cannot show changed lines or per-file summaries.
5. **Gateway tools are minimal**: list/read/write/delete only. No search, symbols, precise edit, rename, context retrieval, or check execution. No verify-after-edit step; `finish` is trusted blindly. No cancellation signal plumbed into the loop.
6. **Legacy `agent/run` route**: third, duplicated agent loop with a stubbed auth check (`user = null`) and direct Prisma writes that bypass `FILE_CHANGED` publishing and mirroring — a security and coherence hole.
7. **UI**: chat-only rendering of tool lines; no plan card, changed-file list, diff viewer, test-result card, or session history loading. Preview width fixed in workspace page.
8. **AIActivity enum** (`ANALYZING|READING_FILES|CREATING_CODE|EDITING_CODE|RUNNING_COMMANDS|TESTING|COMPLETED|FAILED` + status enum) constrains future event types on Postgres — persist layer must map new types to existing enum values.

## Reusable components

- `agent-bus` (seq, replay, globalThis state) — extend, don't replace.
- `project-files` helpers — single publish point for all mutations.
- `fs-watcher` + `mirrorFileToWorkspace` — live sync + echo suppression.
- `preview.ts` spawn/kill/health helpers — reuse for check execution.
- `preview-utils` pattern (pure core + DB layer) — same split for indexing/diff/activity reducer, enabling unit tests without a DB.

## Required modifications (implementation order)

1. **Phase 1**: `project-index-core.ts` (pure: gitignore matching, symbol/import extraction, scoring, excerpts) + `project-index.ts` (DB cache, incremental re-extraction by content hash, bus-driven invalidation) + `GET .../context` route.
2. **Phases 2–3**: extend `AgentStreamEvent` (`sessionId`, `path`, `durationMs`); `afterSeq` on events route; Kilo frames carry full path/session/todos/duration and publish structured activities; Gateway emits timed, session-scoped activities.
3. **Phase 4 support**: `diff.ts` (pure line diff) wired into `project-files` payloads (stats + capped hunks).
4. **Phases 6–7**: Gateway tools `search_code`, `search_symbols`, `edit_file`, `rename_file`, `get_project_context`, `update_plan`, `run_checks`; read-before-delete guard; bounded verify→repair loop (max 2 rounds) with honest reporting; abort signal through the loop. Harden legacy `agent/run` (real auth, shared helpers).
5. **Phases 4/5/8 UI**: pure `agent-activity` reducer folding both streams into plan/activities/changed-files/tests; `DiffViewer` component; plan + changed-files + test cards in both panels; active-file indicator; Monaco changed-line decorations; preview resize handle + agent-working badge; load latest conversation history on mount.
6. **Phase 10**: unit tests per pure module, watcher-style integration for indexing, live HTTP checks for context API/auth/replay, Kilo e2e re-run, typecheck + production build.

---

# Post-upgrade verification status (2026-12-15)

Phases 1–9 implemented as planned above. This session additionally closed:
kilo/run context injection (indexed summary + budgeted excerpts) and conversation persistence for the Kilo server engine, honest completion semantics (no unconditional "completed" after errors), SSE `id:` + `Last-Event-ID` replay, kilo-runtime spawn-error/timeout handling, safe Prisma-enum mapping in `persistActivity`, Gateway fallback in both editors when the Kilo server engine fails before any real work, real sandboxed terminal execution in the workspace UI, ownership gate on `GET terminal/exec`, and a mock-DB loader bugfix (legacy DB files lacked `conversations`/`chatMessages` arrays, silently breaking session history for every engine).

| Claim | Level | Evidence |
|---|---|---|
| Project indexing/search/symbols/API routes/gitignore/incremental reuse | Unit + Integration (live HTTP) | `npm test` (45 pass); `tests/agent-live-verify.mjs` ALL PASS vs running server |
| Activity/SSE: ordering, dedupe, replay (`afterSeq` + `Last-Event-ID`), per-project isolation | Unit + Integration (live HTTP) | `agent-bus.test.mjs`, `agent-activity.test.mjs`; live SSE checks in `kilo-run-verify.mjs` |
| Live file sync + watcher + no echo on mirror | Integration | `MIMOX_WATCHER_TEST=1 npm test` WATCHER CHECKS PASSED; `live-verify.mjs` ALL PASS |
| Diff generation (stats/hunks/truncation) | Unit | `diff.test.mjs` |
| Dirty-buffer conflict protection | Unit (reducer) + code-reviewed UI paths | `file-sync.test.mjs`; workspace/studio conflict banners |
| Preview: static + dev-server lifecycle, cross-user denial | Integration (live HTTP) | `live-verify.mjs` ALL PASS (incl. dev-server start/stop, dedupe) |
| Kilo server engine: context injection, live file frames, honest completion, conversation persistence | E2E (real Kilo 7.8.40 run) | `RUN_KILO_LIVE=1 node tests/kilo-run-verify.mjs` ALL PASS |
| Gateway engine tools + verify/repair loop | Unit-tested helpers; live gateway run NOT re-verified this session (needs dedicated server with `MIMOX_AGENT_ENGINE=gateway`) | `tests/gateway-e2e.mjs` preserved for that setup |
| Typecheck / production build | Pass | `tsc --noEmit` clean; `next build` exit 0 |
| Repo-wide lint | NOT clean (pre-existing) | 44 pre-existing `no-explicit-any` errors in legacy files; all files added/changed this session are lint-clean |
| "Cursor-level equivalence" | Not claimed | See manual-verification notes: UI paths reviewed in code, not click-tested in a browser this session |
