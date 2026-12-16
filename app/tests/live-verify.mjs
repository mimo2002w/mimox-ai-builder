// Live verification against a running server (mock JSON DB).
// Usage: VERIFY_BASE=http://127.0.0.1:3100 node tests/live-verify.mjs
// Exercises: auth rejection, static preview + assets, SSE FILE_CHANGED on
// editor save, cross-user preview denial, dev-server start/health/stop.
import * as fs from "node:fs";
import * as path from "node:path";

const BASE = process.env.VERIFY_BASE || "http://127.0.0.1:3100";
let failures = 0;
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failures++;
}

function cookieJarFrom(res) {
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  return setCookies.map((c) => c.split(";")[0]).join("; ");
}

async function req(method, urlPath, { body, cookie } = {}) {
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { res, text, json, cookie: cookieJarFrom(res) };
}

async function registerAndLogin(tag) {
  const email = `verify-${tag}-${Date.now()}@example.com`;
  const password = "verify-password-123";
  let r = await req("POST", "/api/auth/register", { body: { email, password, name: `Verify ${tag}` } });
  let cookie = r.cookie;
  if (!cookie || r.res.status >= 400) {
    r = await req("POST", "/api/auth/login", { body: { email, password } });
    cookie = r.cookie;
  }
  check(`register/login user ${tag}`, r.res.status < 400 && Boolean(cookie), `status=${r.res.status}`);
  const me = await req("GET", "/api/auth/me", { cookie });
  const userId = me.json?.data?.user?.id || me.json?.data?.id || null;
  return { cookie, userId };
}

const cleanupDirs = [];

async function main() {
  // 1. Unauthenticated rejection (proxy + route auth)
  const unauthPreview = await req("GET", "/api/projects/whatever/preview");
  check("unauthenticated preview rejected", unauthPreview.res.status === 401, `status=${unauthPreview.res.status}`);
  const unauthKilo = await req("POST", "/api/projects/whatever/kilo/run", { body: { prompt: "hi" } });
  check("unauthenticated kilo/run rejected", unauthKilo.res.status === 401, `status=${unauthKilo.res.status}`);

  const userA = await registerAndLogin("a");
  const userB = await registerAndLogin("b");
  if (userA.userId) cleanupDirs.push(path.join(process.cwd(), ".mimox-workspaces", userA.userId));

  // 2. Static HTML project preview
  const created = await req("POST", "/api/projects", {
    cookie: userA.cookie,
    body: { name: "Verify HTML", template: "html" },
  });
  const projectA = created.json?.data?.project?.id;
  check("create html project", Boolean(projectA), `status=${created.res.status}`);

  const started = await req("POST", `/api/projects/${projectA}/preview`, {
    cookie: userA.cookie,
    body: { action: "start" },
  });
  const view = started.json?.data;
  check("static preview starts", view?.status === "running" && view?.mode === "static", JSON.stringify(view));

  const entry = await req("GET", `/api/projects/${projectA}/preview`, { cookie: userA.cookie });
  check("entry page served with base href", entry.res.status === 200 && entry.text.includes(`<base href="/api/projects/${projectA}/preview/">`), `status=${entry.res.status}`);

  const css = await req("GET", `/api/projects/${projectA}/preview/style.css`, { cookie: userA.cookie });
  check("CSS asset served", css.res.status === 200 && (css.res.headers.get("content-type") || "").includes("text/css") && css.text.includes("margin"), `status=${css.res.status} ct=${css.res.headers.get("content-type")}`);

  const js = await req("GET", `/api/projects/${projectA}/preview/app.js`, { cookie: userA.cookie });
  check("JS asset served", js.res.status === 200 && js.text.includes("addEventListener"), `status=${js.res.status}`);

  const missing = await req("GET", `/api/projects/${projectA}/preview/nope.txt`, { cookie: userA.cookie });
  check("missing asset returns 404 with message", missing.res.status === 404 && missing.text.length > 0, `status=${missing.res.status}`);

  // 3. Live-edit SSE: subscribe, then PATCH a file; event must arrive on the stream.
  const sseController = new AbortController();
  const sseRes = await fetch(`${BASE}/api/projects/${projectA}/ai/events`, {
    headers: { Cookie: userA.cookie },
    signal: sseController.signal,
  });
  check("SSE events stream opens", sseRes.status === 200 && Boolean(sseRes.body));

  const marker = `/* LIVE-EDIT-MARKER-${Date.now()} */`;
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();
  let streamText = "";
  const readLoop = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        streamText += decoder.decode(value, { stream: true });
        if (streamText.includes(marker)) break;
      }
    } catch {}
  })();

  // Give the subscription a moment to register server-side.
  await new Promise((r) => setTimeout(r, 600));
  const patch = await req("PATCH", `/api/projects/${projectA}/files/${encodeURIComponent("style.css")}`, {
    cookie: userA.cookie,
    body: { content: `${marker}\nbody { color: rgb(1, 2, 3); }` },
  });
  check("editor save succeeds", patch.res.status === 200, `status=${patch.res.status}`);

  await Promise.race([readLoop, new Promise((r) => setTimeout(r, 6000))]);
  const sawEvent =
    streamText.includes("FILE_CHANGED") &&
    streamText.includes(marker);
  check("FILE_CHANGED event with new content received live over SSE", sawEvent);
  sseController.abort();

  const cssAfter = await req("GET", `/api/projects/${projectA}/preview/style.css`, { cookie: userA.cookie });
  check("preview serves updated content after edit (refresh path)", cssAfter.text.includes(marker));

  // New file appears via event-driven APIs too.
  const newFile = await req("POST", `/api/projects/${projectA}/files`, {
    cookie: userA.cookie,
    body: { path: "extra.html", content: "<p>extra</p>" },
  });
  check("create file via API", newFile.res.status < 300, `status=${newFile.res.status}`);
  const extra = await req("GET", `/api/projects/${projectA}/preview/extra.html`, { cookie: userA.cookie });
  check("new file immediately previewable", extra.res.status === 200 && extra.text.includes("extra"));

  // 4. Ownership isolation
  const foreign = await req("GET", `/api/projects/${projectA}/preview`, { cookie: userB.cookie });
  check("other user's preview access denied", foreign.res.status === 404, `status=${foreign.res.status}`);
  const foreignStart = await req("POST", `/api/projects/${projectA}/preview`, {
    cookie: userB.cookie,
    body: { action: "start" },
  });
  check("other user cannot start preview", foreignStart.res.status === 404, `status=${foreignStart.res.status}`);

  // 5. Dev-server project (zero-dependency Node server via start script)
  const devProjectRes = await req("POST", "/api/projects", {
    cookie: userA.cookie,
    body: { name: "Verify Dev", template: "blank" },
  });
  const projectD = devProjectRes.json?.data?.project?.id;
  check("create dev project", Boolean(projectD));

  await req("POST", `/api/projects/${projectD}/files`, {
    cookie: userA.cookie,
    body: {
      path: "package.json",
      content: JSON.stringify({ name: "verify-dev", private: true, type: "commonjs", scripts: { start: "node server.js" } }),
    },
  });
  await req("POST", `/api/projects/${projectD}/files`, {
    cookie: userA.cookie,
    body: {
      path: "server.js",
      content: `const http = require('http');\nconst port = process.env.PORT || 4000;\nhttp.createServer((req, res) => { res.writeHead(200, {'Content-Type':'text/plain'}); res.end('DEVPREVIEWOK'); }).listen(port, '127.0.0.1', () => console.log('listening ' + port));\n`,
    },
  });

  const devStart = await req("POST", `/api/projects/${projectD}/preview`, {
    cookie: userA.cookie,
    body: { action: "start" },
  });
  const devView = devStart.json?.data;
  check("dev-server preview starts", devView?.status === "running" && devView?.mode === "dev-server" && Boolean(devView?.url), JSON.stringify(devView));

  if (devView?.url) {
    const devRes = await fetch(devView.url).catch(() => null);
    const devText = devRes ? await devRes.text() : "";
    check("dev server serves project content", devText.includes("DEVPREVIEWOK"), `status=${devRes?.status}`);

    const dupStart = await req("POST", `/api/projects/${projectD}/preview`, {
      cookie: userA.cookie,
      body: { action: "start" },
    });
    check("second start dedupes to same session/port", dupStart.json?.data?.port === devView.port && dupStart.json?.data?.status === "running", `port=${dupStart.json?.data?.port}`);

    const stopped = await req("POST", `/api/projects/${projectD}/preview`, {
      cookie: userA.cookie,
      body: { action: "stop" },
    });
    check("preview stop succeeds", stopped.json?.data?.status === "stopped" || stopped.res.status === 200);
    await new Promise((r) => setTimeout(r, 800));
    const afterStop = await fetch(devView.url).then(() => "up").catch(() => "down");
    check("dev server process actually stopped", afterStop === "down");
  }

  // Cleanup on-disk workspaces created for the test user.
  for (const dir of cleanupDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }

  console.log(failures === 0 ? "\nALL LIVE CHECKS PASSED" : `\n${failures} LIVE CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("verification crashed:", e);
  process.exit(1);
});
