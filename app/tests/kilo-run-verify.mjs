// Live verification for the upgraded kilo/run route + terminal auth:
//  1. GET terminal/exec without auth -> 401 (new ownership gate)
//  2. SSE frames carry `id: <seq>` lines and Last-Event-ID replay works
//  3. A real Kilo task creates a file, completes honestly (no error frame),
//     and both conversation turns are persisted (session history works
//     for the server engine, not just Gateway).
// Opt-in (spawns a real Kilo server + model call):
//   RUN_KILO_LIVE=1 VERIFY_BASE=http://127.0.0.1:3000 node tests/kilo-run-verify.mjs
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BASE = process.env.VERIFY_BASE || "http://127.0.0.1:3000";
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
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { res, text, json, cookie: jar(res) };
}

async function main() {
  // 1) Terminal status requires auth + ownership now.
  const unauth = await fetch(`${BASE}/api/projects/whatever/terminal/exec`);
  check("terminal status unauthenticated rejected", unauth.status === 401, `status=${unauth.status}`);

  const email = `kilo-run-verify-${Date.now()}@example.com`;
  const password = "verify-password-123";
  let r = await req("POST", "/api/auth/register", { body: { email, password, name: "Kilo Run Verify" } });
  let cookie = r.cookie;
  if (!cookie) {
    r = await req("POST", "/api/auth/login", { body: { email, password } });
    cookie = r.cookie;
  }
  const created = await req("POST", "/api/projects", { cookie, body: { name: "Kilo Run Verify", template: "blank" } });
  const projectId = created.json?.data?.project?.id;
  check("create project", !!projectId, `status=${created.res.status}`);
  if (!projectId) process.exit(1);
  await req("POST", `/api/projects/${projectId}/files`, { cookie, body: { path: "index.html", content: "<h1>verify</h1>" } });

  const term = await req("GET", `/api/projects/${projectId}/terminal/exec`, { cookie });
  check("terminal status with auth", term.res.status === 200 && typeof term.json?.data?.dockerAvailable === "boolean", `status=${term.res.status} docker=${term.json?.data?.dockerAvailable}`);

  // 2) SSE id: lines + Last-Event-ID resume.
  async function readSseFrames(headers, ms) {
    const res = await fetch(`${BASE}/api/projects/${projectId}/ai/events`, { headers: { Cookie: cookie, ...headers } });
    if (!res.ok || !res.body) return { status: res.status, raw: "" };
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let raw = "";
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const part = await Promise.race([reader.read(), sleep(250).then(() => null)]);
      if (part === null) continue;
      if (part.done) break;
      raw += dec.decode(part.value, { stream: true });
      if (raw.includes("data: ")) break;
    }
    try { await reader.cancel(); } catch {}
    return { status: res.status, raw };
  }
  const first = await readSseFrames({}, 4000);
  const idMatch = first.raw.match(/^id: (\d+)$/m);
  check("SSE frames carry id: <seq>", !!idMatch, idMatch ? `id=${idMatch[1]}` : `raw=${first.raw.slice(0, 120)}`);
  if (idMatch) {
    const resumed = await readSseFrames({ "Last-Event-ID": idMatch[1] }, 2500);
    const replayedIds = [...resumed.raw.matchAll(/^id: (\d+)$/gm)].map((m) => Number(m[1]));
    check("Last-Event-ID resumes without replaying seen events", replayedIds.every((n) => n > Number(idMatch[1])), `replayed=${replayedIds.join(",") || "none"}`);
  }

  // 3) Real Kilo task (opt-in).
  if (process.env.RUN_KILO_LIVE !== "1") {
    console.log("SKIP  real Kilo task (set RUN_KILO_LIVE=1 to run)");
    process.exit(failures ? 1 : 0);
  }
  const controller = new AbortController();
  const hardStop = setTimeout(() => controller.abort(), 420000);
  const startedAt = Date.now();
  const res = await fetch(`${BASE}/api/projects/${projectId}/kilo/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ prompt: "Create a file named kilo-verify.txt containing exactly: context-injected-ok" }),
    signal: controller.signal,
  });
  check("kilo/run accepted", res.ok && !!res.body, `status=${res.status}`);
  if (!res.ok || !res.body) process.exit(1);

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let completed = false;
  let errorFrame = null;
  let sawFile = false;
  let conversationId = null;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split("\n\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        let ev;
        try { ev = JSON.parse(line.slice(6)); } catch { continue; }
        if (ev.type === "session") conversationId = ev.conversationId || conversationId;
        if (ev.type === "file" && ev.path === "kilo-verify.txt") sawFile = true;
        if (ev.type === "error") errorFrame = ev.message;
        if (ev.type === "completed") completed = true;
      }
      if (Date.now() - startedAt > 420000) break;
    }
  } catch {}
  clearTimeout(hardStop);
  check("kilo run completed honestly (no error frame)", completed && !errorFrame, errorFrame ? `error=${errorFrame}` : `completed=${completed}`);
  check("file frame streamed during run", sawFile);

  const file = await req("GET", `/api/projects/${projectId}/files/kilo-verify.txt`, { cookie });
  check("agent-created file persisted with content", (file.json?.data?.file?.content || "").includes("context-injected-ok"), `status=${file.res.status}`);

  const conv = await req("GET", `/api/projects/${projectId}/conversations?latest=1`, { cookie });
  const msgs = conv.json?.data?.messages || [];
  const roles = msgs.map((m) => m.role).join(",");
  check("conversation persisted for kilo/run (user+assistant)", msgs.some((m) => m.role === "user") && msgs.some((m) => m.role === "assistant"), `roles=${roles} convId=${conversationId ? "frame" : "none"}`);

  console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL KILO-RUN CHECKS PASSED");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error("verify crashed:", e);
  process.exit(1);
});
