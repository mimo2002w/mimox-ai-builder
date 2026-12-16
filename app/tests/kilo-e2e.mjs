// End-to-end: real Kilo run via /kilo/run; assert a FILE_CHANGED/file frame
// for the agent-created file arrives BEFORE the completed event.
const BASE = process.env.VERIFY_BASE || "http://127.0.0.1:3100";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

async function main() {
  const email = `kilo-e2e-${Date.now()}@example.com`;
  const password = "verify-password-123";
  let r = await req("POST", "/api/auth/register", { body: { email, password, name: "Kilo E2E" } });
  let cookie = r.cookie;
  if (!cookie) {
    r = await req("POST", "/api/auth/login", { body: { email, password } });
    cookie = r.cookie;
  }
  const created = await req("POST", "/api/projects", { cookie, body: { name: "Kilo E2E", template: "blank" } });
  const projectId = created.json?.data?.project?.id;
  console.log("project:", projectId, "status:", created.res.status);
  if (!projectId) process.exit(1);

  const controller = new AbortController();
  const hardStop = setTimeout(() => controller.abort(), 240000);
  const startedAt = Date.now();
  const res = await fetch(`${BASE}/api/projects/${projectId}/kilo/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ prompt: "Create a file named watcher-e2e.txt containing exactly: hello-live-editing" }),
    signal: controller.signal,
  });
  console.log("kilo/run status:", res.status);
  if (!res.ok || !res.body) {
    console.log("body:", await res.text().catch(() => ""));
    process.exit(1);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let fileFrameAt = null;
  let completedAt = null;
  let sawToolWrite = false;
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
        const at = Date.now() - startedAt;
        if (ev.type === "tool") console.log(`[${at}ms] tool ${ev.name} ${ev.status} ${ev.target ?? ""}`);
        if (ev.type === "file") {
          console.log(`[${at}ms] FILE ${ev.action} ${ev.path}`);
          if (ev.path?.includes("watcher-e2e.txt")) fileFrameAt = at;
        }
        if (ev.type === "tool" && ev.name === "write" && ev.status === "completed") sawToolWrite = true;
        if (ev.type === "error") console.log(`[${at}ms] ERROR ${ev.message}`);
        if (ev.type === "completed" && completedAt === null) {
          completedAt = at;
          console.log(`[${at}ms] COMPLETED`);
        }
      }
    }
  } catch (e) {
    console.log("stream ended:", e?.name);
  } finally {
    clearTimeout(hardStop);
  }

  const filesRes = await req("GET", `/api/projects/${projectId}/files`, { cookie });
  const flat = [];
  const walk = (nodes) => {
    for (const n of nodes || []) {
      if (n.isDirectory) walk(n.children);
      else flat.push(n.path);
    }
  };
  walk(filesRes.json?.data?.files);
  const hasFile = flat.includes("watcher-e2e.txt");
  const fileRes = hasFile
    ? await req("GET", `/api/projects/${projectId}/files/watcher-e2e.txt`, { cookie })
    : null;
  const content = fileRes?.json?.data?.file?.content ?? null;
  const contentOk = typeof content === "string" && content.includes("hello-live-editing");

  console.log("---");
  console.log("saw write tool completed:", sawToolWrite);
  console.log("file frame during run at:", fileFrameAt, "completed at:", completedAt);
  const liveBeforeComplete =
    fileFrameAt !== null && (completedAt === null || fileFrameAt < completedAt);
  console.log("file in DB:", hasFile, "content ok:", contentOk, JSON.stringify(content)?.slice(0, 80));
  console.log(liveBeforeComplete && hasFile && contentOk ? "E2E PASS" : "E2E INCONCLUSIVE/FAIL");
  await sleep(200);
  process.exit(liveBeforeComplete && hasFile && contentOk ? 0 : 1);
}

main().catch((e) => { console.error("crashed:", e); process.exit(1); });
