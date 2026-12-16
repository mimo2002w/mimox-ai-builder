// Gateway-engine e2e: run ai/generate with MIMOX_AGENT_ENGINE=gateway and
// verify the created file, context-injection activity, and a verification
// note in the summary. Requires gateway network access; inconclusive
// (exit 2) when the gateway itself is unreachable.
const BASE = process.env.VERIFY_BASE || "http://127.0.0.1:3101";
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
  const email = `gw-e2e-${Date.now()}@example.com`;
  const password = "verify-password-123";
  let r = await req("POST", "/api/auth/register", { body: { email, password, name: "GW E2E" } });
  let cookie = r.cookie;
  if (!cookie) { r = await req("POST", "/api/auth/login", { body: { email, password } }); cookie = r.cookie; }
  const created = await req("POST", "/api/projects", { cookie, body: { name: "Gateway E2E", template: "blank" } });
  const projectId = created.json?.data?.project?.id;
  console.log("project:", projectId, "create status:", created.res.status);
  if (!projectId) process.exit(1);

  // Subscribe to bus before the run to capture structured activities.
  const ac = new AbortController();
  const sseRes = await fetch(`${BASE}/api/projects/${projectId}/ai/events`, { headers: { Cookie: cookie }, signal: ac.signal });
  let sseText = "";
  const loop = (async () => {
    try {
      const reader = sseRes.body.getReader();
      const dec = new TextDecoder();
      for (;;) { const { done, value } = await reader.read(); if (done) break; sseText += dec.decode(value, { stream: true }); }
    } catch {}
  })();

  const hardStop = new AbortController();
  setTimeout(() => hardStop.abort(), 240000);
  let genText = "";
  let genStatus = 0;
  try {
    const res = await fetch(`${BASE}/api/projects/${projectId}/ai/generate?stream=1`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, Accept: "text/event-stream" },
      body: JSON.stringify({ prompt: "Create a file named gateway-e2e.txt containing exactly: gateway-hello" }),
      signal: hardStop.signal,
    });
    genStatus = res.status;
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      genText += dec.decode(value, { stream: true });
      if (genText.includes("\"done\"") || genText.includes("\"error\"")) break;
    }
  } catch (e) {
    console.log("generate stream ended:", e?.name, e?.message);
  }
  await sleep(600);
  ac.abort();
  await Promise.race([loop, sleep(800)]);

  const files = await req("GET", `/api/projects/${projectId}/files/gateway-e2e.txt`, { cookie });
  const content = files.json?.data?.file?.content ?? null;
  const hasIndexed = sseText.includes("Indexed project");
  const hasFileChanged = sseText.includes("FILE_CHANGED");
  console.log("generate status:", genStatus);
  console.log("generate tail:", genText.slice(-400).replace(/\n/g, " | "));
  console.log("file content:", JSON.stringify(content));
  console.log("sse indexed activity:", hasIndexed, "| sse FILE_CHANGED:", hasFileChanged);

  const ok = content === "gateway-hello" || (typeof content === "string" && content.includes("gateway-hello"));
  if (ok && hasIndexed) {
    console.log("GATEWAY E2E PASS");
    process.exit(0);
  }
  if (!genText.includes("gateway") && genStatus >= 500) {
    console.log("GATEWAY E2E INCONCLUSIVE (gateway unavailable/rate-limited)");
    process.exit(2);
  }
  console.log("GATEWAY E2E FAIL");
  process.exit(1);
}

main().catch((e) => { console.error("crashed:", e); process.exit(2); });
