// Live checks for the project-context API + incremental indexing + SSE
// afterSeq replay against a running server (mock JSON DB).
// Usage: VERIFY_BASE=http://127.0.0.1:3100 node tests/agent-live-verify.mjs
import * as fs from "node:fs";
import * as path from "node:path";

const BASE = process.env.VERIFY_BASE || "http://127.0.0.1:3100";
let failures = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failures++;
};

function jar(res) {
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  return sc.map((c) => c.split(";")[0]).join("; ");
}
async function req(method, p, { body, cookie } = {}) {
  const res = await fetch(BASE + p, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { res, text, json, cookie: jar(res) };
}
async function register(tag) {
  const email = `ctx-${tag}-${Date.now()}@example.com`;
  const password = "verify-password-123";
  let r = await req("POST", "/api/auth/register", { body: { email, password, name: `Ctx ${tag}` } });
  let cookie = r.cookie;
  if (!cookie) { r = await req("POST", "/api/auth/login", { body: { email, password } }); cookie = r.cookie; }
  const me = await req("GET", "/api/auth/me", { cookie });
  return { cookie, userId: me.json?.data?.user?.id || null };
}
async function putFile(projectId, cookie, p, content) {
  return req("POST", `/api/projects/${projectId}/files`, { cookie, body: { path: p, content } });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const unauth = await req("GET", "/api/projects/x/context");
  check("unauthenticated context rejected", unauth.res.status === 401, `status=${unauth.res.status}`);

  const A = await register("a");
  const B = await register("b");
  const created = await req("POST", "/api/projects", { cookie: A.cookie, body: { name: "Ctx Verify", template: "blank" } });
  const pid = created.json?.data?.project?.id;
  check("create project", Boolean(pid));

  await putFile(pid, A.cookie, ".gitignore", "node_modules/\n*.log\n");
  await putFile(pid, A.cookie, "package.json", JSON.stringify({
    name: "ctx-verify", private: true,
    scripts: { dev: "vite", build: "vite build", test: "node --test" },
    dependencies: { react: "^19.0.0" }, devDependencies: { vite: "^6.0.0" },
  }));
  await putFile(pid, A.cookie, "index.html", "<!DOCTYPE html><html><head><title>Ctx</title></head><body><div id=\"root\"></div><script type=\"module\" src=\"/src/main.tsx\"></script></body></html>");
  await putFile(pid, A.cookie, "src/main.tsx", "import { fetchUsers } from './lib/users';\nfetchUsers();\n");
  await putFile(pid, A.cookie, "src/lib/users.ts", "export async function fetchUsers() {\n  const res = await fetch('/api/users');\n  return res.json();\n}\nexport class UserService {\n  async findById(id: string) { return fetchUsers(); }\n}\n");
  await putFile(pid, A.cookie, "src/app/api/users/route.ts", "export async function GET() { return Response.json([]); }\nexport async function POST() { return Response.json({}); }\n");
  await putFile(pid, A.cookie, "debug.log", "fetchUsers should not be found via ignored log\n");

  const summary1 = await req("GET", `/api/projects/${pid}/context?mode=summary&refresh=1`, { cookie: A.cookie });
  const s = summary1.json?.data?.summary;
  check("summary: frameworks detected", Boolean(s?.frameworks?.includes("React") && s?.frameworks?.includes("Vite")), JSON.stringify(s?.frameworks));
  check("summary: entrypoints", Boolean(s?.entryPoints?.includes("index.html") && s?.entryPoints?.includes("src/main.tsx")), JSON.stringify(s?.entryPoints));
  check("summary: api routes", Boolean(s?.apiRoutes?.some((r) => r.method === "GET" && r.path === "/api/users")), JSON.stringify(s?.apiRoutes));
  check("summary: gitignore respected (debug.log excluded)", !summary1.text.includes("debug.log"), `stats=${JSON.stringify(summary1.json?.data?.stats)}`);
  check("summary: manifests", Boolean(s?.manifests?.some((m) => m.path === "package.json" && m.scripts.includes("test"))));

  const summary2 = await req("GET", `/api/projects/${pid}/context?mode=summary`, { cookie: A.cookie });
  const stats2 = summary2.json?.data?.stats;
  check("incremental: unchanged files reused", stats2 && stats2.reused > 0 && stats2.rebuilt === 0, JSON.stringify(stats2));

  const search = await req("GET", `/api/projects/${pid}/context?mode=search&q=${encodeURIComponent("fetchUsers")}`, { cookie: A.cookie });
  const matches = search.json?.data?.matches || [];
  check("search finds symbol usages with lines", matches.some((m) => m.path === "src/lib/users.ts" && m.line === 1) && matches.some((m) => m.path === "src/main.tsx"), JSON.stringify(matches.slice(0, 3)));
  check("search excludes ignored files", !matches.some((m) => m.path === "debug.log"));

  const symbols = await req("GET", `/api/projects/${pid}/context?mode=symbols&q=${encodeURIComponent("fetchUsers")}`, { cookie: A.cookie });
  check("symbol search finds function", Boolean((symbols.json?.data?.symbols || []).some((x) => x.name === "fetchUsers" && x.kind === "function")));

  const ctx = await req("GET", `/api/projects/${pid}/context?mode=context&q=${encodeURIComponent("fetch users api")}`, { cookie: A.cookie });
  const ctxData = ctx.json?.data;
  check("context returns bounded excerpts", Boolean(ctxData?.context?.includes("src/lib/users.ts") && ctxData.context.length < 60000), `len=${ctxData?.context?.length} files=${JSON.stringify(ctxData?.filesUsed)}`);
  check("context summary mentions architecture", Boolean(ctxData?.context?.includes("Entry points")), "");

  const foreign = await req("GET", `/api/projects/${pid}/context?mode=summary`, { cookie: B.cookie });
  check("other user context denied", foreign.res.status === 404, `status=${foreign.res.status}`);

  // Incremental invalidation: edit a file, index must reflect it without refresh.
  await req("PATCH", `/api/projects/${pid}/files/${encodeURIComponent("src/lib/users.ts")}`, {
    cookie: A.cookie,
    body: { content: "export async function fetchUsers() { return []; }\nexport function deletedSymbolMarker() { return 1; }\n" },
  });
  await sleep(300);
  const symbols2 = await req("GET", `/api/projects/${pid}/context?mode=symbols&q=${encodeURIComponent("deletedSymbolMarker")}`, { cookie: A.cookie });
  check("index invalidated after file change (new symbol found)", Boolean((symbols2.json?.data?.symbols || []).some((x) => x.name === "deletedSymbolMarker")));

  // SSE afterSeq: far-future seq replays nothing; 0 replays FILE_CHANGED history.
  async function collectStream(path, ms) {
    const ac = new AbortController();
    const res = await fetch(BASE + path, { headers: { Cookie: A.cookie }, signal: ac.signal });
    let text = "";
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    const loop = (async () => {
      try {
        for (;;) { const { done, value } = await reader.read(); if (done) break; text += dec.decode(value, { stream: true }); }
      } catch {}
    })();
    await sleep(ms);
    ac.abort();
    await Promise.race([loop, sleep(500)]);
    return text;
  }
  const future = await collectStream(`/api/projects/${pid}/ai/events?afterSeq=999999999`, 1200);
  check("afterSeq=future replays no stale events", !future.includes("FILE_CHANGED"), `len=${future.length}`);
  const replay = await collectStream(`/api/projects/${pid}/ai/events?afterSeq=0`, 1500);
  check("afterSeq=0 replays FILE_CHANGED history (incl. diff stats)", replay.includes("FILE_CHANGED") && replay.includes("\"diff\""), `hasDiff=${replay.includes("\"diff\"")}`);

  if (A.userId) {
    try { fs.rmSync(path.join(process.cwd(), ".mimox-workspaces", A.userId), { recursive: true, force: true }); } catch {}
  }

  console.log(failures === 0 ? "\nALL CONTEXT CHECKS PASSED" : `\n${failures} CONTEXT CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error("crashed:", e); process.exit(1); });
