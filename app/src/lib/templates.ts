import { upsertProjectFile } from "./project-files";

export type ProjectTemplate = "blank" | "html" | "vite-react" | "node-api";

export function getTemplateFiles(template: ProjectTemplate, projectName: string): Array<{ path: string; content: string }> {
  switch (template) {
    case "html":
      return [
        {
          path: "index.html",
          content: `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>${projectName}</title>\n  <link rel="stylesheet" href="style.css" />\n</head>\n<body>\n  <main class="app">\n    <h1>${projectName}</h1>\n    <p>Built with MIMOX BUILDER AI</p>\n    <button id="btn">Click me</button>\n  </main>\n  <script src="app.js"></script>\n</body>\n</html>\n`,
        },
        {
          path: "style.css",
          content: `* { margin: 0; padding: 0; box-sizing: border-box; }\nbody { font-family: system-ui, sans-serif; background: #0B0B0D; color: #f5f5f5; min-height: 100vh; display: flex; align-items: center; justify-content: center; }\n.app { text-align: center; }\nh1 { color: #FF0000; font-size: 2.5rem; margin-bottom: 0.75rem; }\np { color: #A1A1AA; margin-bottom: 1.25rem; }\nbutton { background: #FF0000; color: #fff; border: 0; padding: 10px 22px; border-radius: 8px; font-weight: 600; cursor: pointer; }\nbutton:hover { background: #FF3333; }\n`,
        },
        {
          path: "app.js",
          content: `document.getElementById('btn')?.addEventListener('click', () => {\n  alert('${projectName} — welcome to MIMOX BUILDER AI');\n});\n`,
        },
        { path: "README.md", content: `# ${projectName}\n\nCreated with MIMOX BUILDER AI (HTML template).\nOpen \`index.html\` in the Live Preview, or ask the MIMOX AI Agent to build on it.\n` },
      ];
    case "vite-react":
      return [
        {
          path: "package.json",
          content: `{\n  "name": "mimox-vite-app",\n  "private": true,\n  "version": "0.1.0",\n  "type": "module",\n  "scripts": { "dev": "vite", "build": "vite build", "preview": "vite preview" },\n  "dependencies": { "react": "^19.0.0", "react-dom": "^19.0.0" },\n  "devDependencies": { "@vitejs/plugin-react": "^4.3.0", "vite": "^6.0.0" }\n}\n`,
        },
        {
          path: "index.html",
          content: `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>${projectName}</title>\n</head>\n<body>\n  <div id="root"></div>\n  <script type="module" src="/src/main.jsx"></script>\n</body>\n</html>\n`,
        },
        { path: "vite.config.js", content: `import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({ plugins: [react()] });\n` },
        { path: "src/main.jsx", content: `import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App.jsx';\nimport './index.css';\n\ncreateRoot(document.getElementById('root')).render(<App />);\n` },
        {
          path: "src/App.jsx",
          content: `export default function App() {\n  return (\n    <main style={{ fontFamily: 'system-ui', padding: 40 }}>\n      <h1>${projectName}</h1>\n      <p>Built with MIMOX BUILDER AI + Vite + React.</p>\n    </main>\n  );\n}\n`,
        },
        { path: "src/index.css", content: `body { background: #0B0B0D; color: #f5f5f5; }\n` },
        { path: "README.md", content: `# ${projectName}\n\nVite + React template created with MIMOX BUILDER AI.\nRun \`npm install\` then \`npm run dev\` in the Terminal.\n` },
      ];
    case "node-api":
      return [
        {
          path: "package.json",
          content: `{\n  "name": "mimox-node-api",\n  "private": true,\n  "version": "0.1.0",\n  "type": "commonjs",\n  "scripts": { "start": "node src/index.js" },\n  "dependencies": { "express": "^4.19.0" }\n}\n`,
        },
        {
          path: "src/index.js",
          content: `const express = require('express');\nconst app = express();\n\napp.use(express.json());\n\napp.get('/', (req, res) => {\n  res.json({ message: '${projectName} API is running', poweredBy: 'MIMOX BUILDER AI' });\n});\n\nconst port = process.env.PORT || 4000;\napp.listen(port, () => console.log(\`${projectName} listening on :\${port}\`));\n`,
        },
        { path: "README.md", content: `# ${projectName}\n\nNode.js + Express API template created with MIMOX BUILDER AI.\nRun \`npm install\` then \`npm start\` in the Terminal.\n` },
      ];
    case "blank":
    default:
      return [
        { path: "README.md", content: `# ${projectName}\n\nCreated with MIMOX BUILDER AI.\nAdd files from the explorer, run commands in the terminal, or ask the MIMOX AI Agent to build something.\n` },
      ];
  }
}

export async function seedProjectTemplate(projectId: string, userId: string, template: string, projectName: string) {
  const key = (["blank", "html", "vite-react", "node-api"].includes(template) ? template : "blank") as ProjectTemplate;
  const files = getTemplateFiles(key, projectName);
  for (const f of files) {
    await upsertProjectFile(projectId, userId, f.path, f.content);
  }
  return files.length;
}

