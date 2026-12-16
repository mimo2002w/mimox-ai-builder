import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth-db";
import { z } from "zod";
import { listProjectFiles, readProjectFile, upsertProjectFile } from "@/lib/project-files";
import { mirrorFileToWorkspace } from "@/lib/fs-watcher";

// Legacy OpenAI-compatible agent loop (kept for compatibility). Hardened:
// real authentication + project ownership before any streaming, and all
// file mutations go through the shared project-files helpers so they
// publish FILE_CHANGED events and mirror to the preview workspace.

const bodySchema = z.object({ prompt: z.string().min(1), conversationId: z.string().optional() });

const tools = [
  { type: "function", function: { name: "list_files", description: "List project files", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "read_file", description: "Read a file", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } } },
  { type: "function", function: { name: "write_file", description: "Create or update a file", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } } },
];

async function execTool(projectId: string, userId: string, name: string, args: any) {
  if (name === "list_files") {
    const files = await listProjectFiles(projectId);
    return JSON.stringify(files.map((f) => ({ path: f.path, size: f.size ?? (f.content?.length || 0) })));
  }
  if (name === "read_file") {
    const f = await readProjectFile(projectId, String(args?.path || ""));
    return f ? (f.content ?? "") : "NOT_FOUND";
  }
  if (name === "write_file") {
    const target = String(args?.path || "");
    const content = String(args?.content ?? "");
    const file = await upsertProjectFile(projectId, userId, target, content);
    await mirrorFileToWorkspace(projectId, userId, file.path, content);
    return "OK";
  }
  return "UNKNOWN_TOOL";
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // Legacy agent engine (kilo-code compatible tool loop). Disabled by default
  // in favor of the unified /api/projects/[id]/kilo/run engine. Re-enable only
  // with MIMOX_LEGACY_AGENT_RUN_ENABLED=true (documented fallback).
  if (String(process.env.MIMOX_LEGACY_AGENT_RUN_ENABLED || "").toLowerCase() !== "true") {
    return NextResponse.json(
      { ok: false, error: "Legacy agent/run is disabled. Use /api/projects/[id]/kilo/run (set MIMOX_LEGACY_AGENT_RUN_ENABLED=true to re-enable as a documented fallback)." },
      { status: 410 },
    );
  }
  const resolvedParams = await params;

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const owned = await prisma.project.findFirst({ where: { id: resolvedParams.id, ownerId: user.id } });
  if (!owned) return NextResponse.json({ ok: false, error: "Project not found" }, { status: 404 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: any) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      try {
        const body = await req.json();
        const parsed = bodySchema.safeParse(body);
        if (!parsed.success) { send({ type: "error", message: "Validation failed" }); controller.close(); return; }

        const apiKey = process.env.OPENAI_API_KEY || process.env.KILO_API_KEY;
        const baseUrl = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
        if (!apiKey) { send({ type: "error", message: "Missing OPENAI_API_KEY/KILO_API_KEY" }); controller.close(); return; }

        send({ type: "status", message: "Analyzing request" });
        const messages: any[] = [{ role: "system", content: "You are MIMOX AI coding agent. Use tools to modify project files." }, { role: "user", content: parsed.data.prompt }];

        let running = true;
        while (running) {
          if (req.signal.aborted) break;
          const res = await fetch(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ model: process.env.OPENAI_MODEL || "gpt-4o-mini", messages, tools, tool_choice: "auto" }),
            signal: req.signal,
          });
          const data = await res.json();
          const choice = data.choices?.[0];
          const msg = choice?.message;
          if (msg?.content) send({ type: "message", content: msg.content });
          if (msg?.tool_calls?.length) {
            messages.push(msg);
            for (const tc of msg.tool_calls) {
              const args = JSON.parse(tc.function.arguments || "{}");
              send({ type: "tool", name: tc.function.name, args });
              const result = await execTool(resolvedParams.id, user.id, tc.function.name, args);
              send({ type: "tool_result", name: tc.function.name, result });
              messages.push({ role: "tool", tool_call_id: tc.id, content: result });
            }
          } else {
            running = false;
            send({ type: "completed" });
          }
        }
      } catch (e: any) {
        send({ type: "error", message: e?.message || "Unknown error" });
      } finally {
        controller.close();
      }
    },
  });
  return new NextResponse(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" } });
}
