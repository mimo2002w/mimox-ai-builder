import fs from "fs";
import path from "path";

const ROOT = "C:\\Users\\dell\\Desktop\\MIMOX BUILDER AI\\app";
const PROJECT_ID = "c2l1a9jz0xpo5krtv";

console.log("=== MIMOX DIAGNOSTIC ===");
console.log("Project ID:", PROJECT_ID);

const wsBase = path.join(ROOT, ".mimox-workspaces");
console.log("\nWorkspace dirs:");
if (fs.existsSync(wsBase)) {
  for (const d of fs.readdirSync(wsBase)) console.log(" -", d);
}

const candidates = [
  path.join(wsBase, "local", PROJECT_ID),
  path.join(wsBase, PROJECT_ID),
];
for (const c of candidates) {
  console.log("\nChecking:", c, fs.existsSync(c));
  if (fs.existsSync(c)) {
    for (const f of fs.readdirSync(c)) {
      const full = path.join(c, f);
      const st = fs.statSync(full);
      console.log("   ", f, st.size, "bytes");
    }
  }
}

const dbPath = path.join(ROOT, ".mimox_dev_db.json");
console.log("\nDB exists:", fs.existsSync(dbPath));
if (fs.existsSync(dbPath)) {
  const db = JSON.parse(fs.readFileSync(dbPath, "utf8"));
  const files = (db.projectFiles || []).filter((f) => f.projectId === PROJECT_ID);
  console.log("DB file records for project:", files.length);
  for (const f of files) console.log("   ", f.path, (f.content || "").length, "chars");
}

const apiRoute = path.join(ROOT, "src", "app", "api", "projects", "[id]", "files", "route.ts");
console.log("\nFiles API route exists:", fs.existsSync(apiRoute));
console.log("Kilo run route exists:", fs.existsSync(path.join(ROOT, "src", "app", "api", "projects", "[id]", "kilo", "run", "route.ts")));
console.log("Kilo workspace exists:", fs.existsSync(path.join(ROOT, "src", "lib", "kilo-workspace.ts")));
console.log("Mock DB exists:", fs.existsSync(path.join(ROOT, "src", "lib", "__mock_db__", "index.ts")));
console.log("\nDONE");
