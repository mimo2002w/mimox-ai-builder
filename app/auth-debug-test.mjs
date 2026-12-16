import fs from "fs";

function readEnvFile(f) {
  const out = {};
  if (!fs.existsSync(f)) return out;
  for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim().replace(/^"|"$/g, "");
  }
  return out;
}

const envFiles = [".env.local", ".env.development.local", ".env.development", ".env"];
const perFile = envFiles.map((f) => ({ file: f, env: readEnvFile(f) }));
for (const f of envFiles) console.log("env file present:", f, fs.existsSync(f));

const store = JSON.parse(fs.readFileSync(".mimox_dev_db.json", "utf8"));
const project = store.projects.find((p) => p.id === "c2l1a9jz0xpo5krtv");
const user = store.users.find((u) => u.id === project.ownerId);
console.log("user keys:", Object.keys(user).join(","));
console.log("role:", user.role ?? "(missing)", "| tokenVersion:", user.tokenVersion ?? "(missing)");

const jwt = (await import("jsonwebtoken")).default;
const payload = {
  userId: user.id,
  email: user.email,
  role: user.role ?? "USER",
  tv: user.tokenVersion ?? 0,
};

async function probe(label, cookie) {
  const res = await fetch(`http://127.0.0.1:3000/api/projects/${project.id}/files`, {
    headers: { Cookie: cookie },
    redirect: "manual",
  });
  const body = await res.text();
  console.log(label, "->", res.status, "| body:", body.slice(0, 120));
}

const candidates = [
  ...perFile.filter((x) => x.env.JWT_SECRET).map((x) => ({ label: `secret from ${x.file}`, secret: x.env.JWT_SECRET })),
  { label: "dev default secret", secret: "mimox-dev-secret-change-in-production" },
];

for (const c of candidates) {
  const fresh = jwt.sign(payload, c.secret, { expiresIn: "15m" });
  await probe(`fresh [${c.label}]`, `mimox_access=${fresh}`);
}
