"use client";

import { useEffect, useRef, useState, useCallback, use, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import MimoxAiAgentHeader from "@/components/MimoxAiAgentHeader";
import AgentWorkingIndicator from "@/components/AgentWorkingIndicator";
import PreviewPanel from "@/components/PreviewPanel";
import AgentConversation from "@/components/AgentConversation";
import AgentComposer from "@/components/AgentComposer";
import { MimoxSpinner, MimoxPulseDot } from "@/components/LoadingIndicator";
import { applyActivityEvent, createAgentActivityState, type AgentActivityState } from "@/lib/agent-activity";
import { applyAgentEvent, applyAgentBusFrame, type AgentChatMessage } from "@/lib/agent-stream";
import { streamAgentRun } from "@/lib/agent-run-client";
import { unlockAgentSound, playTypeTick, playCompleteSound } from "@/lib/agent-sound";
import { fileChangeFromEvent, resolveRemoteContent, type FileChangePayload } from "@/lib/file-sync";
import { FileCode, Folder, Save, X, ChevronRight, ChevronDown, Search, Play, MessageCircle, Terminal, Trash2, Bot } from "lucide-react";

type FileNode = { id: string; name: string; path: string; isDirectory: boolean; children?: FileNode[] };

export default function StudioPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const { id: projectId } = use(params);
  const [projectName, setProjectName] = useState("Project");
  const [files, setFiles] = useState<FileNode[]>([]);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [contents, setContents] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [aiMessages, setAiMessages] = useState<AgentChatMessage[]>([]);
  const [aiInput, setAiInput] = useState("");
  const [aiModel, setAiModel] = useState(() => {
    try { return window.localStorage.getItem("mimox-agent-model") || "kilo-auto/free"; } catch { return "kilo-auto/free"; }
  });
  const [running, setRunning] = useState(false);
  const [soundOn, setSoundOn] = useState(() => {
    try { return window.localStorage.getItem("mimox-agent-sound") !== "0"; } catch { return true; }
  });
  const toggleSound = useCallback(() => {
    setSoundOn((v) => {
      const next = !v;
      try { window.localStorage.setItem("mimox-agent-sound", next ? "1" : "0"); } catch {}
      return next;
    });
  }, []);
  const [aiPanelWidth, setAiPanelWidth] = useState(320);
  const resizingRef = useRef(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [previewReloadKey, setPreviewReloadKey] = useState(0);
  const [activity, setActivity] = useState<AgentActivityState>(() => createAgentActivityState());
  const [terminalStatus, setTerminalStatus] = useState<string>("Checking terminal sandbox…");
  const monacoDecorationsRef = useRef<string[]>([]);
  const [conflicts, setConflicts] = useState<Record<string, string>>({});
  const contentsRef = useRef<Record<string, string>>({});
  const savedRef = useRef<Record<string, string>>({});
  const activeTabRef = useRef<string | null>(null);
  const previewOpenRef = useRef(false);
  const previewReloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appliedEventIdsRef = useRef<Set<string>>(new Set());

  const updateContents = useCallback((path: string, value: string) => {
    contentsRef.current = { ...contentsRef.current, [path]: value };
    setContents((c) => ({ ...c, [path]: value }));
  }, []);

  const schedulePreviewReload = useCallback(() => {
    if (!previewOpenRef.current) return;
    if (previewReloadTimerRef.current) clearTimeout(previewReloadTimerRef.current);
    previewReloadTimerRef.current = setTimeout(() => setPreviewReloadKey((k) => k + 1), 350);
  }, []);

  useEffect(() => { previewOpenRef.current = previewOpen; }, [previewOpen]);
  useEffect(() => { activeTabRef.current = activeTab; }, [activeTab]);
  // Disarm the two-step delete confirmation whenever the active file changes.
  useEffect(() => { setDeleteArmed(false); setDeleteError(null); }, [activeTab]);

  const refreshTree = useCallback(async () => {
    try {
      const fr = await fetch(`/api/projects/${projectId}/files`);
      if (fr.ok) { const fd = await fr.json(); setFiles(fd.data?.files || []); }
    } catch {}
  }, [projectId]);

  // Apply a live file change to open Monaco tabs. Clean tabs update in
  // place; dirty tabs are never overwritten — the remote content becomes
  // an explicit conflict resolved from the banner above the editor.
  const applyRemoteFile = useCallback((change: FileChangePayload) => {
    schedulePreviewReload();
    if (change.action === "deleted") {
      if (change.path in contentsRef.current) {
        if (dirty[change.path]) {
          setConflicts((c) => ({ ...c, [change.path]: "__deleted__" }));
        } else {
          const next = { ...contentsRef.current };
          delete next[change.path];
          contentsRef.current = next;
          setContents(next);
          delete savedRef.current[change.path];
          setOpenTabs((t) => t.filter((p) => p !== change.path));
          if (activeTabRef.current === change.path) setActiveTab(null);
        }
      }
      void refreshTree();
      return;
    }
    if (change.action === "renamed" && change.oldPath) {
      if (change.oldPath in contentsRef.current) {
        const val = contentsRef.current[change.oldPath];
        const next = { ...contentsRef.current };
        delete next[change.oldPath];
        next[change.path] = val;
        contentsRef.current = next;
        setContents(next);
        savedRef.current[change.path] = savedRef.current[change.oldPath] ?? val;
        delete savedRef.current[change.oldPath];
        setDirty((d) => { const nd = { ...d, [change.path]: d[change.oldPath!] }; delete nd[change.oldPath!]; return nd; });
        setOpenTabs((t) => t.map((p) => (p === change.oldPath ? change.path : p)));
        if (activeTabRef.current === change.oldPath) setActiveTab(change.path);
      }
      void refreshTree();
      return;
    }
    if (change.action === "created") void refreshTree();
    if (typeof change.content !== "string") return;
    if (!(change.path in contentsRef.current)) return;
    const current = contentsRef.current[change.path];
    const saved = savedRef.current[change.path] ?? current;
    const decision = resolveRemoteContent(current, saved, change.content);
    if (decision === "apply") {
      savedRef.current[change.path] = change.content;
      updateContents(change.path, change.content);
      setDirty((d) => ({ ...d, [change.path]: false }));
      setConflicts((c) => { const n = { ...c }; delete n[change.path]; return n; });
    } else if (decision === "conflict") {
      setConflicts((c) => ({ ...c, [change.path]: change.content as string }));
    }
  }, [dirty, refreshTree, schedulePreviewReload, updateContents]);

  // Live sync over SSE (agent bus): file changes arrive during agent
  // execution and from editor saves in other tabs. Reconnect resyncs.
  useEffect(() => {
    const es = new EventSource(`/api/projects/${projectId}/ai/events`);
    let openedOnce = false;
    es.onopen = () => {
      if (openedOnce) {
        void refreshTree();
        const active = activeTabRef.current;
        if (active && !dirty[active]) {
          void fetch(`/api/projects/${projectId}/files/${active.split("/").map(encodeURIComponent).join("/")}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              const c = d?.data?.file?.content;
              if (typeof c === "string") applyRemoteFile({ path: active, action: "updated", content: c });
            })
            .catch(() => {});
        }
      }
      openedOnce = true;
    };
    es.onmessage = (e) => {
      try {
        const ev = JSON.parse(e.data);
        if (ev?.id) {
          const seen = appliedEventIdsRef.current;
          if (seen.has(ev.id)) return;
          seen.add(ev.id);
          if (seen.size > 1000) {
            let evicted = 0;
            for (const k of seen) { seen.delete(k); if (++evicted >= 500) break; }
          }
        }
        const fc = fileChangeFromEvent(ev);
        if (fc) applyRemoteFile(fc);
        setActivity((prev) => applyActivityEvent(prev, ev));
      } catch {}
    };
    return () => es.close();
  }, [projectId, applyRemoteFile, dirty, refreshTree]);

  const abortRef = useRef<AbortController | null>(null);
  const lastActivityRef = useRef(0);
  const stopReasonRef = useRef<"user" | "timeout" | null>(null);
  const stopRunning = useCallback(() => { stopReasonRef.current = "user"; abortRef.current?.abort(); }, []);

  const sendPrompt = async () => {
    if (!aiInput.trim() || running) return;
    unlockAgentSound();
    const controller = new AbortController();
    abortRef.current = controller;
    setAiMessages((m) => [...m, { role: "user", content: aiInput }]);
    setActivity(createAgentActivityState());
    setRunning(true);
    stopReasonRef.current = null;
    lastActivityRef.current = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastActivityRef.current > 180000) {
        stopReasonRef.current = "timeout";
        controller.abort();
      }
    }, 5000);
    try {
      // Kilo server engine first; transparent Gateway fallback if it is
      // unavailable before producing any real work (see agent-run-client).
      const promptText = aiInput;
      setAiInput("");
      await streamAgentRun({
        projectId,
        prompt: promptText,
        model: aiModel,
        signal: controller.signal,
        onFrame: (ev: any) => {
          lastActivityRef.current = Date.now();
          if (ev.type === "delta" || ev.type === "message") playTypeTick(soundOn);
          if (ev.type === "completed" || ev.type === "done") playCompleteSound(soundOn);
          // File frames stream in during execution (watcher-synced);
          // apply immediately instead of refreshing at completion.
          const fc = fileChangeFromEvent(ev);
          if (fc) applyRemoteFile(fc);
          setActivity((prev) => applyActivityEvent(prev, ev));
          setAiMessages((m) => (ev.type === "done" ? applyAgentBusFrame(m, ev) : applyAgentEvent(m, ev)));
        },
      });
    } catch (e: any) {
      if (e?.name === "AbortError") {
        const reason = stopReasonRef.current === "timeout" ? "Stopped — no activity for 3 minutes" : "Stopped by you";
        setAiMessages((m) => [...m, { role: "assistant", kind: "tool", content: reason }]);
      }
      else setAiMessages((m) => [...m, { role: "assistant", content: `Error: ${e?.message || "failed"}` }]);
    } finally {
      clearInterval(watchdog);
      setRunning(false);
      abortRef.current = null;
    }
    setRunning(false);
  };
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const newW = window.innerWidth - e.clientX;
      setAiPanelWidth(Math.min(520, Math.max(260, newW)));
    };
    const onUp = () => { resizingRef.current = false; };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("mouseup", onUp); };
  }, []);
  const editorRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);

  useEffect(() => {
    (async () => {
      const r = await fetch(`/api/projects/${projectId}`);
      if (r.ok) { const d = await r.json(); setProjectName(d.data?.project?.name || "Project"); }
      const fr = await fetch(`/api/projects/${projectId}/files`);
      if (fr.ok) { const fd = await fr.json(); setFiles(fd.data?.files || []); }
      // Restore latest conversation history for this project session.
      try {
        const cr = await fetch(`/api/projects/${projectId}/conversations?latest=1`);
        if (cr.ok) {
          const cd = await cr.json();
          const msgs = (cd.data?.messages || []).filter((m: any) => m.role === "user" || m.role === "assistant");
          if (msgs.length) setAiMessages((prev) => (prev.length ? prev : msgs.map((m: any) => ({ role: m.role, content: m.content }))));
        }
      } catch {}
      try {
        const tr = await fetch(`/api/projects/${projectId}/terminal/exec`);
        if (tr.ok) {
          const td = await tr.json();
          setTerminalStatus(
            td.data?.dockerAvailable
              ? `Terminal sandbox ready (${td.data.image}, network off) — run commands from the Workspace terminal.`
              : td.data?.localAvailable
                ? `Local terminal ready (${td.data.shell}) — commands execute for real in the project workspace on this machine. Open the Workspace terminal to run them.`
                : "Terminal sandbox unavailable on this deployment (Docker not reachable, local terminal not enabled). Agent checks still run via the agent panel."
          );
        } else {
          setTerminalStatus("Terminal sandbox status unavailable.");
        }
      } catch {
        setTerminalStatus("Terminal sandbox status unavailable.");
      }
    })();
  }, [projectId]);

  // load monaco
  useEffect(() => {
    if ((window as any).monaco) { monacoRef.current = (window as any).monaco; return; }
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/monaco-editor@0.52.0/min/vs/loader.js";
    script.onload = () => {
      const req = (window as any).require;
      req.config({ paths: { vs: "https://cdn.jsdelivr.net/npm/monaco-editor@0.52.0/min/vs" } });
      req(["vs/editor/editor.main"], () => { monacoRef.current = (window as any).monaco; initEditor(); });
    };
    document.head.appendChild(script);
  }, []);

  const initEditor = () => {
    const el = document.getElementById("monaco-container");
    if (!el || editorRef.current) return;
    monacoRef.current.editor.defineTheme("mimox-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": "#09090B",
        "editor.foreground": "#C9C9D1",
        "editor.lineHighlightBackground": "#FFFFFF08",
        "editorLineNumber.foreground": "#34343C",
        "editorLineNumber.activeForeground": "#8A8A94",
        "editorCursor.foreground": "#E8000D",
        "editor.selectionBackground": "#E8000D4D",
        "editor.inactiveSelectionBackground": "#E8000D26",
        "editorIndentGuide.background1": "#FFFFFF0D",
        "editorIndentGuide.activeBackground1": "#FFFFFF1F",
        "editorWidget.background": "#101014",
        "editorWidget.border": "#26262D",
      },
    });
    editorRef.current = monacoRef.current.editor.create(el, {
      value: "",
      language: "javascript",
      theme: "mimox-dark",
      automaticLayout: true,
      fontSize: 12.5,
      lineHeight: 1.55,
      fontFamily: "'JetBrains Mono', ui-monospace, 'Cascadia Mono', Consolas, monospace",
      minimap: { enabled: false },
      padding: { top: 10, bottom: 16 },
      smoothScrolling: true,
      cursorBlinking: "smooth",
      renderLineHighlight: "all",
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
    });
    editorRef.current.onDidChangeModelContent(() => {
      const at = activeTabRef.current;
      if (!at || !editorRef.current) return;
      const val = editorRef.current.getValue();
      // Programmatic model swaps (remote sync) already match contentsRef;
      // genuine typing diverges from it and marks the tab dirty.
      if (val !== (contentsRef.current[at] ?? "")) {
        setDirty((d) => ({ ...d, [at]: true }));
      }
    });
  };

  const openFile = useCallback(async (path: string) => {
    if (!(path in contentsRef.current)) {
      const r = await fetch(`/api/projects/${projectId}/files/${path.split("/").map(encodeURIComponent).join("/")}`);
      let initial = "";
      if (r.ok) {
        const d = await r.json();
        initial = d.data?.file?.content ?? "";
      }
      savedRef.current[path] = initial;
      updateContents(path, initial);
    }
    setOpenTabs((t) => (t.includes(path) ? t : [...t, path]));
    setActiveTab(path);
  }, [projectId, updateContents]);

  const activeContent = activeTab ? contents[activeTab] : undefined;
  const activeChanged = activeTab ? activity.changedFiles.find((f) => f.path === activeTab) : undefined;
  const workingLabel = (() => {
    const run = [...activity.activities].reverse().find((a) => a.status === "running");
    if (run) return run.title;
    return activity.activities[activity.activities.length - 1]?.title;
  })();
  useEffect(() => {
    if (activeTab && editorRef.current) {
      const lang = activeTab.endsWith(".ts") || activeTab.endsWith(".tsx") ? "typescript"
        : activeTab.endsWith(".css") ? "css"
        : activeTab.endsWith(".html") ? "html"
        : activeTab.endsWith(".json") ? "json"
        : "javascript";
      const current = editorRef.current.getModel()?.getValue();
      if (current !== (activeContent ?? "")) {
        const model = monacoRef.current?.editor.createModel(activeContent ?? "", lang);
        if (model) editorRef.current.setModel(model);
      }
      // Changed-line decorations from the latest remote diff for this file:
      // added lines get a green tint until the user edits/saves the buffer.
      const monaco = monacoRef.current;
      if (monaco && editorRef.current.getModel() && activeChanged?.diff) {
        const decorations: any[] = [];
        for (const hunk of activeChanged.diff.hunks) {
          for (const line of hunk.lines) {
            if (line.type === "add" && line.newLine) {
              decorations.push({
                range: new monaco.Range(line.newLine, 1, line.newLine, 1),
                options: { isWholeLine: true, inlineClassName: "mimox-diff-add", linesDecorationsClassName: "mimox-diff-add-gutter" },
              });
            }
          }
        }
        monacoDecorationsRef.current = editorRef.current.deltaDecorations(monacoDecorationsRef.current, decorations);
      }
    }
  }, [activeTab, activeContent, activeChanged]);

  const save = useCallback(async () => {
    if (!activeTab) return;
    const val = editorRef.current?.getValue() ?? contentsRef.current[activeTab] ?? "";
    setSaving(true);
    try {
      await fetch(`/api/projects/${projectId}/files/${activeTab.split("/").map(encodeURIComponent).join("/")}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: val }),
      });
    } finally {
      setSaving(false);
    }
    savedRef.current[activeTab] = val;
    updateContents(activeTab, val);
    setDirty((d) => ({ ...d, [activeTab]: false }));
    setConflicts((c) => { const n = { ...c }; delete n[activeTab]; return n; });
    schedulePreviewReload();
  }, [activeTab, projectId, schedulePreviewReload, updateContents]);

  // Real delete: DELETE /files/[path] removes the DB row, publishes a
  // FILE_CHANGED(deleted) event to all tabs, and removes the workspace
  // mirror file. On success the tab and its Monaco model are discarded
  // (even if dirty — explicit user action). A 404 means the file is
  // already gone server-side, so local cleanup proceeds the same way.
  const handleDeleteActiveFile = useCallback(async () => {
    const path = activeTabRef.current;
    if (!path || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      const res = await fetch(`/api/projects/${projectId}/files/${encoded}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        const d = await res.json().catch(() => null);
        setDeleteError(d?.error || `Delete failed (${res.status}). The file was not deleted.`);
        setDeleting(false);
        return;
      }
      const nextContents = { ...contentsRef.current };
      delete nextContents[path];
      contentsRef.current = nextContents;
      setContents(nextContents);
      delete savedRef.current[path];
      setDirty((d) => { const n = { ...d }; delete n[path]; return n; });
      setConflicts((c) => { const n = { ...c }; delete n[path]; return n; });
      const remaining = openTabs.filter((p) => p !== path);
      setOpenTabs(remaining);
      if (activeTabRef.current === path) {
        setActiveTab(remaining[remaining.length - 1] ?? null);
        editorRef.current?.setValue("");
      }
      setDeleteArmed(false);
      schedulePreviewReload();
      void refreshTree();
    } catch {
      setDeleteError("Could not reach the server. The file was not deleted.");
    } finally {
      setDeleting(false);
    }
  }, [deleting, projectId, openTabs, refreshTree, schedulePreviewReload]);

  const closeTab = (path: string) => {
    setOpenTabs((t) => t.filter((p) => p !== path));
    setConflicts((c) => { const n = { ...c }; delete n[path]; return n; });
    if (activeTab === path) setActiveTab(openTabs.filter((p) => p !== path).pop() || null);
  };

  const resolveConflict = (mode: "reload" | "keep") => {
    if (!activeTab) return;
    const remote = conflicts[activeTab];
    if (!remote) return;
    if (mode === "reload") {
      if (remote === "__deleted__") {
        closeTab(activeTab);
        return;
      }
      savedRef.current[activeTab] = remote;
      updateContents(activeTab, remote);
      setDirty((d) => ({ ...d, [activeTab]: false }));
    }
    setConflicts((c) => { const n = { ...c }; delete n[activeTab]; return n; });
  };

  const toggleFolder = (path: string) => setExpanded((e) => ({ ...e, [path]: !e[path] }));

  const renderTree = (nodes: FileNode[], depth = 0) => (
    <div>
      {nodes.map((n) => {
        const isActive = !n.isDirectory && n.path === activeTab;
        return (
          <div key={n.path}>
            <button
              className={`flex h-[26px] w-full items-center gap-1.5 rounded-md px-2 text-left text-[12px] transition-colors ${
                isActive ? "bg-[#E8000D]/[0.1] text-[#EDEDF2]" : n.isDirectory ? "text-[#C9C9D1] hover:bg-white/[0.04]" : "text-[#8A8A94] hover:bg-white/[0.04] hover:text-[#C9C9D1]"
              }`}
              style={{ paddingLeft: 6 + depth * 13 }}
              onClick={() => (n.isDirectory ? toggleFolder(n.path) : openFile(n.path))}
              aria-current={isActive ? "true" : undefined}
              title={n.path}
            >
              {n.isDirectory ? (
                <>
                  {expanded[n.path] ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#62626B]" aria-hidden="true" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#62626B]" aria-hidden="true" />}
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[#E8A90C]/80" aria-hidden="true" />
                </>
              ) : (
                <>
                  <span className="w-3.5 shrink-0" aria-hidden="true" />
                  <FileCode className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-[#FF6B73]" : "text-[#4B4B55]"}`} aria-hidden="true" />
                </>
              )}
              <span className="min-w-0 flex-1 truncate">{n.name}</span>
              {dirty[n.path] && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E8000D]" title="Unsaved changes" aria-hidden="true" />}
            </button>
            {n.isDirectory && expanded[n.path] && n.children && renderTree(n.children, depth + 1)}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="mimox-monaco flex h-screen flex-col bg-[#09090B] text-white">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-white/[0.06] bg-[#0D0D10] px-3">
        <span className="text-[12px] font-extrabold tracking-[0.08em] text-white">
          MIMOX <span className="text-gradient-accent">STUDIO</span>
        </span>
        <span className="hidden max-w-[360px] truncate text-[12px] text-[#8A8A94] sm:inline">{projectName}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            onClick={save}
            disabled={!activeTab || saving}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/[0.1] px-2.5 text-[11.5px] font-semibold text-[#C9C9D1] transition-colors hover:border-[#E8000D]/45 hover:text-white disabled:opacity-40"
            title="Save file"
          >
            {saving ? <MimoxSpinner size={12} /> : <Save className="h-3.5 w-3.5" aria-hidden="true" />}
            {activeTab && dirty[activeTab] ? "Save •" : "Save"}
          </button>
          <button
            onClick={() => setAiOpen(!aiOpen)}
            className={`relative grid h-7 w-7 place-items-center rounded-md transition-colors ${aiOpen ? "bg-[#E8000D]/12 text-[#FF6B73]" : "text-[#8A8A94] hover:bg-white/[0.05] hover:text-white"}`}
            title="MIMOX AI Agent"
            aria-label="Toggle MIMOX AI Agent panel"
            aria-pressed={aiOpen}
          >
            <MessageCircle className="h-3.5 w-3.5" />
            {running && <span className="absolute right-1 top-1 h-1 w-1 rounded-full bg-[#E8000D]" aria-hidden="true" />}
          </button>
          <button
            onClick={() => setPreviewOpen(!previewOpen)}
            aria-pressed={previewOpen}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] font-semibold transition-colors ${
              previewOpen
                ? "bg-[#E8000D] text-white shadow-[0_4px_14px_-4px_rgba(232,0,13,0.65)] hover:bg-[#FF2A33]"
                : "border border-white/[0.1] text-[#C9C9D1] hover:border-[#E8000D]/45 hover:text-white"
            }`}
          >
            <Play className="h-3 w-3" aria-hidden="true" /> Preview
          </button>
        </div>
      </header>

      <div className="relative flex flex-1 overflow-hidden">
        <aside className="hidden w-[240px] shrink-0 flex-col border-r border-white/[0.06] bg-[#0D0D10] md:flex" aria-label="Explorer">
          <div className="flex items-center gap-1.5 px-3 pb-2 pt-3 text-[10px] font-bold uppercase tracking-[0.12em] text-[#8A8A94]">
            <Search className="h-3 w-3 text-[#E8000D]" aria-hidden="true" /> Explorer
          </div>
          <div className="mimox-scroll min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
            {renderTree(files)}
            {files.length === 0 && <p className="px-2 py-3 text-[11.5px] leading-relaxed text-[#62626B]">No files yet — ask MIMOX AI Agent to create one.</p>}
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="mimox-scroll flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-white/[0.06] bg-[#0D0D10]" role="tablist" aria-label="Open files">
            {openTabs.map((t) => {
              const isActive = activeTab === t;
              return (
                <div
                  key={t}
                  role="tab"
                  aria-selected={isActive}
                  className={`group/tab relative flex shrink-0 cursor-pointer items-center gap-1.5 px-3 transition-colors ${
                    isActive ? "bg-[#09090B] text-white" : "text-[#8A8A94] hover:bg-white/[0.03] hover:text-[#C9C9D1]"
                  }`}
                  onClick={() => setActiveTab(t)}
                  title={t}
                >
                  {isActive && <span className="absolute inset-x-0 top-0 h-[2px] bg-[#E8000D]" aria-hidden="true" />}
                  <FileCode className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-[#FF6B73]" : "text-[#4B4B55]"}`} aria-hidden="true" />
                  <span className="font-mono text-[11.5px]">{t.split("/").pop()}</span>
                  <span className="grid h-4 w-4 place-items-center">
                    {dirty[t] ? (
                      <>
                        <span className="h-1.5 w-1.5 rounded-full bg-[#E8000D] group-hover/tab:hidden" title="Unsaved changes" aria-hidden="true" />
                        <button className="hidden text-[#8A8A94] transition-colors hover:text-white group-hover/tab:block" onClick={(e) => { e.stopPropagation(); closeTab(t); }} aria-label={`Close ${t}`}>
                          <X className="h-3 w-3" />
                        </button>
                      </>
                    ) : (
                      <button className="hidden text-[#8A8A94] transition-colors hover:text-white group-hover/tab:block" onClick={(e) => { e.stopPropagation(); closeTab(t); }} aria-label={`Close ${t}`}>
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
            <div className="ml-auto flex shrink-0 items-center gap-1.5 self-center pr-2">
              {deleteArmed && activeTab ? (
                <span className="inline-flex items-center gap-1.5" role="alertdialog" aria-label={`Confirm deleting ${activeTab}`}>
                  <span className="hidden max-w-[180px] truncate text-[11px] text-[#FF8A80] sm:inline">
                    Delete <span className="font-mono font-semibold">{activeTab.split("/").pop()}</span>?
                  </span>
                  <button
                    onClick={() => { void handleDeleteActiveFile(); }}
                    disabled={deleting}
                    className="inline-flex h-6 items-center gap-1 rounded-md bg-[#E8000D] px-2 text-[11px] font-semibold text-white transition-colors hover:bg-[#FF2A33] disabled:opacity-50"
                    title={`Permanently delete ${activeTab}`}
                  >
                    {deleting ? <MimoxSpinner size={11} /> : <Trash2 className="h-3 w-3" aria-hidden="true" />}
                    {deleting ? "Deleting…" : "Delete"}
                  </button>
                  <button
                    onClick={() => setDeleteArmed(false)}
                    disabled={deleting}
                    className="inline-flex h-6 items-center rounded-md border border-white/15 px-2 text-[11px] font-medium text-[#C9C9D1] transition-colors hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  onClick={() => activeTab && setDeleteArmed(true)}
                  disabled={!activeTab}
                  className="grid h-6 w-6 place-items-center rounded-md text-[#62626B] transition-colors hover:bg-[#E8000D]/10 hover:text-[#FF6B73] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[#62626B]"
                  title={activeTab ? `Delete ${activeTab}` : "Delete file"}
                  aria-label={activeTab ? `Delete ${activeTab}` : "Delete file"}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {activeTab && (
            <nav className="flex h-6 shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.04] bg-[#09090B] px-3" aria-label="Breadcrumb">
              {activeTab.split("/").map((seg, i, arr) => (
                <span key={i} className="flex shrink-0 items-center gap-1">
                  {i > 0 && <ChevronRight className="h-3 w-3 text-[#3F3F47]" aria-hidden="true" />}
                  <span className={`whitespace-nowrap font-mono text-[10.5px] ${i === arr.length - 1 ? "text-[#C9C9D1]" : "text-[#4B4B55]"}`}>{seg}</span>
                </span>
              ))}
            </nav>
          )}

          {deleteError && (
            <div className="flex shrink-0 items-center gap-3 border-b border-[#E8000D]/35 bg-[#E8000D]/[0.08] px-3 py-2 text-[11.5px] text-[#FFB3B8]" role="alert">
              <span className="min-w-0 flex-1">{deleteError}</span>
              <button onClick={() => setDeleteError(null)} className="grid h-5 w-5 shrink-0 place-items-center rounded text-[#FF8A80] transition-colors hover:bg-white/[0.06] hover:text-white" aria-label="Dismiss delete error">
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {activeTab && conflicts[activeTab] && (
            <div className="flex shrink-0 items-center gap-3 border-b border-[#E8A90C]/35 bg-[#E8A90C]/[0.08] px-3 py-2 text-[11.5px] leading-snug text-[#F2C94C]">
              <span className="min-w-0 flex-1">
                {conflicts[activeTab] === "__deleted__"
                  ? "This file was deleted on disk while you had unsaved edits. Your edits are kept in this tab — save to recreate it, or discard them."
                  : "This file changed on disk while you had unsaved edits. Your edits are kept — reload to accept the disk version, or save to overwrite it."}
              </span>
              <button onClick={() => resolveConflict("reload")} className="shrink-0 rounded-md border border-[#E8A90C]/45 px-2 py-1 text-[11px] font-medium transition-colors hover:bg-[#E8A90C]/15">
                {conflicts[activeTab] === "__deleted__" ? "Discard & close" : "Reload file"}
              </button>
              <button onClick={() => resolveConflict("keep")} className="shrink-0 rounded-md border border-white/15 px-2 py-1 text-[11px] font-medium transition-colors hover:bg-white/[0.06]">Keep mine</button>
            </div>
          )}

          <div id="monaco-container" className="min-h-0 flex-1 bg-[#09090B]" />
          {!activeTab && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <p className="text-[12px] text-[#4B4B55]">Select a file to start editing</p>
            </div>
          )}
          {running && activity.activePath && (
            <div className="flex shrink-0 items-center gap-2 border-t border-white/[0.06] bg-[#E8000D]/[0.06] px-3 py-1.5 text-[11px] text-[#FFB3B8]" role="status">
              <MimoxPulseDot tone="red" />
              <span className="truncate">Agent working on <span className="font-mono">{activity.activePath}</span></span>
            </div>
          )}
        </div>

        {previewOpen && (
          <>
            <button className="absolute inset-0 z-20 bg-black/55 lg:hidden" onClick={() => setPreviewOpen(false)} aria-label="Close preview" />
            <div className="z-30 flex min-h-0 w-[42%] shrink-0 flex-col border-l border-white/[0.06] max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:w-[min(540px,96vw)] max-lg:shadow-2xl">
              <PreviewPanel projectId={projectId} reloadSignal={previewReloadKey} agentWorking={running} onClose={() => setPreviewOpen(false)} />
            </div>
          </>
        )}

        {aiOpen && (
          <>
            <button className="absolute inset-0 z-30 bg-black/55 lg:hidden" onClick={() => setAiOpen(false)} aria-label="Close MIMOX AI Agent panel" />
            <div
              className="hidden w-1.5 shrink-0 cursor-col-resize transition-colors hover:bg-[#E8000D]/60 lg:block"
              role="separator"
              aria-label="Resize agent panel"
              aria-orientation="vertical"
              onMouseDown={() => { resizingRef.current = true; }}
            />
            <aside
              className="z-40 flex min-h-0 w-[var(--aiw)] shrink-0 flex-col border-l border-white/[0.06] bg-[#0D0D10] max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:w-[min(350px,94vw)] max-lg:shadow-2xl"
              style={{ "--aiw": `${aiPanelWidth}px` } as CSSProperties}
              aria-label="MIMOX AI Agent panel"
            >
              <MimoxAiAgentHeader
                running={running}
                soundOn={soundOn}
                onToggleSound={toggleSound}
                onNewChat={() => { abortRef.current?.abort(); setRunning(false); setAiMessages([]); }}
                onClose={() => setAiOpen(false)}
              />
              <div className="shrink-0 border-t border-white/[0.06] bg-[#0D0D10] px-3 py-2">
                <label className="flex items-center gap-2 text-[10px] text-[#8A8A94] uppercase tracking-wider font-bold">
                  <Bot className="h-3 w-3 shrink-0 text-[#E8000D]" aria-hidden="true" />
                  النموذج:
                </label>
                <select
                  value={aiModel}
                  onChange={(e) => {
                    const next = e.target.value;
                    setAiModel(next);
                    try { window.localStorage.setItem("mimox-agent-model", next); } catch {}
                  }}
                  className="ml-auto bg-[#0B0B0D] border border-[#232328] rounded-lg p-1.5 text-[11px] text-[#E0E0E5] focus:border-[#FF0000] focus:outline-none w-[220px]"
                >
                  <option value="kilo-auto/free">kilo-auto/free (مجاني)</option>
                  <option value="meta/muse-ember-1.1:free">meta/muse-ember-1.1:free</option>
                  <option value="nvidia/nemotron-3.5-lightning:free">nvidia/nemotron-3.5-lightning:free</option>
                  <option value="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free">nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free</option>
                  <option value="z-ai/glm-5.3:free">z-ai/glm-5.3:free</option>
                </select>
              </div>
              <AgentConversation
                messages={aiMessages}
                running={running}
                activity={activity}
                onSuggestion={(t) => setAiInput(t)}
              />
              {running && (
                <div className="shrink-0 border-t border-white/[0.06] bg-[#0D0D10]">
                  <AgentWorkingIndicator label={workingLabel} />
                </div>
              )}
              <AgentComposer
                value={aiInput}
                onChange={setAiInput}
                onSubmit={() => { void sendPrompt(); }}
                onStop={stopRunning}
                running={running}
                activeFile={activeTab}
              />
            </aside>
          </>
        )}
      </div>

      <footer className="mimox-scroll flex h-6 shrink-0 items-center gap-3 overflow-x-auto border-t border-white/[0.06] bg-[#0D0D10] px-3 text-[10.5px] text-[#8A8A94]" aria-label="Status bar">
        <span className="inline-flex shrink-0 items-center gap-1.5" role="status">
          {running ? <MimoxPulseDot tone="red" /> : <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#1FCB7A]" aria-hidden="true" />}
          <span className="max-w-[320px] truncate">{running ? workingLabel || "Agent working…" : "Agent idle"}</span>
        </span>
        <span className="inline-flex min-w-0 shrink items-center gap-1.5">
          <Terminal className="h-3 w-3 shrink-0 text-[#62626B]" aria-hidden="true" />
          <span className="truncate">{terminalStatus}</span>
        </span>
        {activeTab && (
          <span className="ml-auto shrink-0 font-mono text-[10px] text-[#62626B]">
            {dirty[activeTab] ? "Unsaved" : "Saved"} · {activeTab}
          </span>
        )}
      </footer>
    </div>
  );
}
