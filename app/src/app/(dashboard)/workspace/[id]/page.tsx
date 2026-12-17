"use client";

import { useEffect, useMemo, useRef, useState, useCallback, use } from "react";
import { useRouter } from "next/navigation";
import MimoxAiAgentHeader from "@/components/MimoxAiAgentHeader";
import AgentWorkingIndicator from "@/components/AgentWorkingIndicator";
import PreviewPanel from "@/components/PreviewPanel";
import AgentConversation from "@/components/AgentConversation";
import AgentComposer from "@/components/AgentComposer";
import TerminalPanel from "@/components/TerminalPanel";
import { MimoxSpinner, MimoxPulseDot } from "@/components/LoadingIndicator";
import {
  applyActivityEvent,
  createAgentActivityState,
  type AgentActivityState,
} from "@/lib/agent-activity";
import { applyAgentEvent, applyAgentBusFrame, type AgentChatMessage } from "@/lib/agent-stream";
import { streamAgentRun } from "@/lib/agent-run-client";
import { unlockAgentSound, playTypeTick, playCompleteSound } from "@/lib/agent-sound";
import {
  ancestorDirPaths,
  applyFileChangeToList,
  buildExplorerTree,
  fileChangeFromEvent,
  resolveRemoteContent,
  type ExplorerTreeNode,
  type FileChangePayload,
} from "@/lib/file-sync";
import {
  FileCode,
  Folder,
  FolderOpen,
  Terminal,
  MessageCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Play,
  Save,
  RefreshCw,
  Search,
  Plus,
  Trash2,
  X,
  Bot,
  Download,
} from "lucide-react";

type FileTreeNode = { path?: string; name?: string; isDirectory?: boolean; children?: FileTreeNode[] };

interface EditorBuffer {
  content: string;
  saved: string;
  conflict: string | null;
  remoteDeleted: boolean;
}

function highlightCodeText(code: string) {
  const tokenRe = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|<\/?[a-zA-Z0-9-]+(?:\s|>|$)|<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|\/\/[^\n]*|\b(?:import|from|export|default|const|let|var|function|return|async|await|if|else|for|while|switch|case|break|try|catch|throw|new|class|extends|interface|type|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b)/g;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = tokenRe.exec(code)) !== null) {
    if (m.index > last) nodes.push(code.slice(last, m.index));
    const tok = m[0];
    let cls = "text-[#C9C9D1]";
    if (tok.startsWith("//") || tok.startsWith("/*") || tok.startsWith("<!--")) cls = "text-[#5A5A62] italic";
    else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) cls = "text-[#1FCB7A]";
    else if (tok.startsWith("<")) cls = "text-[#FF6B73]";
    else if (/^\d/.test(tok)) cls = "text-[#E8A90C]";
    else cls = "text-[#C084FC]";
    nodes.push(<span key={k++} className={cls}>{tok}</span>);
    last = tokenRe.lastIndex;
  }
  if (last < code.length) nodes.push(code.slice(last));
  return nodes;
}

export default function WorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter();
  const { id: projectId } = use(params);

  const [activeFile, setActiveFile] = useState<string | null>("index.html");
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [buffers, setBuffers] = useState<Record<string, EditorBuffer>>({});
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isAiPanelOpen, setIsAiPanelOpen] = useState(true);
  const [isTerminalOpen, setIsTerminalOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [terminalHeight, setTerminalHeight] = useState(210);
  const [downloadState, setDownloadState] = useState<{
    progress: number;
    phase: "preparing" | "downloading" | "done" | "error";
    label: string;
  } | null>(null);
  const [previewReloadKey, setPreviewReloadKey] = useState(0);
  const [aiInput, setAiInput] = useState("");
  const [aiModel, setAiModel] = useState(() => {
    try { return window.localStorage.getItem("mimox-agent-model") || "kilo-auto/free"; } catch { return "kilo-auto/free"; }
  });
  const [aiMessages, setAiMessages] = useState<AgentChatMessage[]>([]);
  const [projectName, setProjectName] = useState("Project");

  const [projectFiles, setProjectFiles] = useState<{ path: string; name: string }[]>([]);
  const [fileQuery, setFileQuery] = useState("");
  const [aiRunning, setAiRunning] = useState(false);
  const [activity, setActivity] = useState<AgentActivityState>(() => createAgentActivityState());
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [filesLoading, setFilesLoading] = useState(true);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const editorTaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastActivityRef = useRef(0);
  const stopReasonRef = useRef<"user" | "timeout" | null>(null);
  const buffersRef = useRef<Record<string, EditorBuffer>>({});
  const activeFileRef = useRef<string | null>("index.html");
  const previewOpenRef = useRef(false);
  const previewReloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appliedEventIdsRef = useRef<Set<string>>(new Set());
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

  const updateBuffers = useCallback((next: Record<string, EditorBuffer>) => {
    buffersRef.current = next;
    setBuffers(next);
  }, []);

  const setActive = useCallback((path: string | null) => {
    activeFileRef.current = path;
    setActiveFile(path);
  }, []);

  useEffect(() => {
    previewOpenRef.current = isPreviewOpen;
  }, [isPreviewOpen]);

  useEffect(() => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setIsSidebarOpen(false);
      setIsAiPanelOpen(false);
    }
  }, []);

  const handleDownloadZip = useCallback(async () => {
    if (downloadState && (downloadState.phase === "preparing" || downloadState.phase === "downloading")) return;
    setDownloadState({ progress: 12, phase: "preparing", label: `Preparing ${projectName}.zip…` });
    try {
      const res = await fetch(`/api/projects/${projectId}/download`);
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || `Download failed (${res.status})`);
      }
      const total = Number(res.headers.get("Content-Length") || 0);
      const disp = res.headers.get("Content-Disposition") || "";
      const match = disp.match(/filename="([^"]+)"/);
      const filename = match?.[1] || `${projectName || "project"}.zip`;

      const reader = res.body?.getReader();
      if (!reader) {
        const blob = await res.blob();
        setDownloadState({ progress: 100, phase: "done", label: `Downloaded ${filename}` });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        setTimeout(() => setDownloadState(null), 2200);
        return;
      }

      const chunks: Uint8Array[] = [];
      let received = 0;
      setDownloadState({ progress: 25, phase: "downloading", label: `Downloading ${filename}…` });
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.length;
          const pct = total > 0
            ? Math.min(99, Math.max(25, Math.round((received / total) * 100)))
            : Math.min(95, 25 + Math.round(chunks.length * 10));
          const kb = (received / 1024).toFixed(1);
          setDownloadState({ progress: pct, phase: "downloading", label: `Downloading ${filename} (${kb} KB)…` });
        }
      }

      const blob = new Blob(chunks as BlobPart[], { type: "application/zip" });
      setDownloadState({ progress: 100, phase: "done", label: `Ready — ${filename}` });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setTimeout(() => setDownloadState(null), 2500);
    } catch (e) {
      setDownloadState({
        progress: 100,
        phase: "error",
        label: e instanceof Error ? e.message : "Failed to download ZIP",
      });
      setTimeout(() => setDownloadState(null), 4000);
    }
  }, [downloadState, projectId, projectName]);

  const startTerminalResize = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = terminalHeight;
    const onMove = (ev: MouseEvent) => {
      const maxH = Math.max(220, Math.floor(window.innerHeight * 0.45));
      const next = Math.min(maxH, Math.max(130, startH + (startY - ev.clientY)));
      setTerminalHeight(next);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [terminalHeight]);

  useEffect(() => {
    setDeleteArmed(false);
    setDeleteError(null);
  }, [activeFile]);

  const schedulePreviewReload = useCallback(() => {
    if (!previewOpenRef.current) return;
    if (previewReloadTimerRef.current) clearTimeout(previewReloadTimerRef.current);
    previewReloadTimerRef.current = setTimeout(() => setPreviewReloadKey((k) => k + 1), 350);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}`);
        if (res.ok) {
          const data = await res.json();
          setProjectName(data.data.project?.name || "Project");
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/projects/${projectId}/conversations?latest=1`);
        if (!r.ok || cancelled) return;
        const d = await r.json();
        const msgs = (d.data?.messages || []).filter((m: any) => m.role === "user" || m.role === "assistant");
        if (msgs.length && !cancelled) {
          setAiMessages((prev) =>
            prev.length ? prev : msgs.map((m: any) => ({ role: m.role, content: m.content }))
          );
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [projectId]);

  const refreshFiles = useCallback(async (): Promise<{ path: string; name: string }[]> => {
    try {
      const r = await fetch(`/api/projects/${projectId}/files`);
      if (!r.ok) { setFilesLoading(false); return []; }
      const d = await r.json();
      const flat: { path: string; name: string }[] = [];
      const walk = (nodes: FileTreeNode[] | undefined, prefix: string) => {
        for (const n of nodes ?? []) {
          const p = n.path || (n.name ? (prefix ? `${prefix}/${n.name}` : n.name) : "");
          if (n.isDirectory) walk(n.children, p);
          else if (p) flat.push({ path: p, name: n.name || p.split("/").pop() || p });
        }
      };
      walk(d.data?.files as FileTreeNode[] | undefined, "");
      if (flat.length) setProjectFiles(flat);
      setFilesLoading(false);
      return flat;
    } catch { setFilesLoading(false); return []; }
  }, [projectId]);

  const fetchFileContent = useCallback(async (path: string): Promise<string | null> => {
    try {
      const r = await fetch(`/api/projects/${projectId}/files/${path.split("/").map(encodeURIComponent).join("/")}`);
      if (!r.ok) return null;
      const d = await r.json();
      const c = d.data?.file?.content;
      return typeof c === "string" ? c : null;
    } catch { return null; }
  }, [projectId]);

  const applyRemoteFile = useCallback((change: FileChangePayload) => {
    setProjectFiles((prev) => applyFileChangeToList(prev, change));
    if (change.action === "created" || change.action === "renamed") {
      const ancestors = ancestorDirPaths(change.path);
      if (ancestors.length) {
        setCollapsedDirs((prev) => {
          if (!ancestors.some((a) => prev.has(a))) return prev;
          const next = new Set(prev);
          for (const a of ancestors) next.delete(a);
          return next;
        });
      }
    }
    schedulePreviewReload();

    const current = buffersRef.current;

    if (change.action === "renamed" && change.oldPath) {
      const buf = current[change.oldPath];
      if (buf) {
        const next = { ...current };
        delete next[change.oldPath];
        next[change.path] = buf;
        updateBuffers(next);
      }
      setOpenTabs((tabs) => (tabs.includes(change.oldPath!) ? [...new Set(tabs.map((t) => (t === change.oldPath ? change.path : t)))] : tabs));
      if (activeFileRef.current === change.oldPath) setActive(change.path);
      return;
    }

    if (change.action === "deleted") {
      const buf = current[change.path];
      if (buf) {
        if (buf.content === buf.saved) {
          const next = { ...current };
          delete next[change.path];
          updateBuffers(next);
          setOpenTabs((tabs) => tabs.filter((t) => t !== change.path));
          if (activeFileRef.current === change.path) {
            const remaining = Object.keys(buffersRef.current);
            setActive(remaining[0] ?? null);
          }
        } else {
          updateBuffers({ ...current, [change.path]: { ...buf, remoteDeleted: true } });
        }
      }
      return;
    }

    const buf = current[change.path];
    if (!buf) {
      if (activeFileRef.current === change.path && typeof change.content === "string") {
        updateBuffers({ ...current, [change.path]: { content: change.content, saved: change.content, conflict: null, remoteDeleted: false } });
        setOpenTabs((tabs) => (tabs.includes(change.path) ? tabs : [...tabs, change.path]));
      }
      return;
    }
    if (typeof change.content !== "string") {
      if (buf.content === buf.saved) {
        void fetchFileContent(change.path).then((c) => {
          if (c === null) return;
          const latest = buffersRef.current[change.path];
          if (!latest || latest.content !== latest.saved) return;
          updateBuffers({ ...buffersRef.current, [change.path]: { content: c, saved: c, conflict: null, remoteDeleted: false } });
        });
      }
      return;
    }
    const decision = resolveRemoteContent(buf.content, buf.saved, change.content);
    if (decision === "apply") {
      updateBuffers({ ...current, [change.path]: { content: change.content, saved: change.content, conflict: null, remoteDeleted: false } });
    } else if (decision === "conflict") {
      updateBuffers({ ...current, [change.path]: { ...buf, conflict: change.content } });
    }
  }, [fetchFileContent, schedulePreviewReload, setActive, updateBuffers]);

  useEffect(() => {
    const es = new EventSource(`/api/projects/${projectId}/ai/events`);
    let openedOnce = false;
    const resync = async () => {
      await refreshFiles();
      const active = activeFileRef.current;
      if (!active) return;
      const buf = buffersRef.current[active];
      if (buf && buf.content !== buf.saved) return;
      const c = await fetchFileContent(active);
      if (c !== null) applyRemoteFile({ path: active, action: "updated", content: c });
    };
    es.onopen = () => {
      if (openedOnce) void resync();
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
  }, [projectId, applyRemoteFile, fetchFileContent, refreshFiles]);

  const loadFile = useCallback((path: string) => {
    setActive(path);
    setOpenTabs((tabs) => (tabs.includes(path) ? tabs : [...tabs, path]));
    if (buffersRef.current[path]) return;
    void (async () => {
      const real = await fetchFileContent(path);
      if (real === null) return;
      if (!buffersRef.current[path]) {
        updateBuffers({ ...buffersRef.current, [path]: { content: real, saved: real, conflict: null, remoteDeleted: false } });
      }
    })();
  }, [fetchFileContent, setActive, updateBuffers]);

  const closeTab = useCallback((path: string) => {
    const buf = buffersRef.current[path];
    if (buf && buf.content !== buf.saved && !window.confirm(`Discard unsaved changes to ${path}?`)) return;
    const next = { ...buffersRef.current };
    delete next[path];
    updateBuffers(next);
    setOpenTabs((tabs) => {
      const remaining = tabs.filter((t) => t !== path);
      if (activeFileRef.current === path) setActive(remaining[remaining.length - 1] ?? null);
      return remaining;
    });
  }, [setActive, updateBuffers]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const flat = await refreshFiles();
      if (cancelled || !flat.length) return;
      const first = flat.find((f) => f.path === "index.html") || flat[0];
      loadFile(first.path);
    })();
    return () => { cancelled = true; };
  }, [refreshFiles, loadFile]);

  const stopAi = useCallback(() => { stopReasonRef.current = "user"; abortRef.current?.abort(); }, []);

  const handleAiSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!aiInput.trim() || aiRunning) return;
    unlockAgentSound();
    const userMsg = aiInput;
    const controller = new AbortController();
    abortRef.current = controller;
    setAiMessages((prev) => [...prev, { role: "user", content: userMsg }]);
    setActivity(createAgentActivityState());
    setAiInput("");
    setAiRunning(true);
    stopReasonRef.current = null;
    lastActivityRef.current = Date.now();
    const watchdog = setInterval(() => {
      if (Date.now() - lastActivityRef.current > 180000) {
        stopReasonRef.current = "timeout";
        controller.abort();
      }
    }, 5000);
    try {
      await streamAgentRun({
        projectId,
        prompt: userMsg,
        model: aiModel,
        signal: controller.signal,
        onFrame: (ev: any) => {
          lastActivityRef.current = Date.now();
          if (ev.type === "delta" || ev.type === "message") playTypeTick(soundOn);
          if (ev.type === "completed" || ev.type === "done") playCompleteSound(soundOn);
          const fc = fileChangeFromEvent(ev);
          if (fc) applyRemoteFile(fc);
          setActivity((prev) => applyActivityEvent(prev, ev));
          setAiMessages((p) => (ev.type === "done" ? applyAgentBusFrame(p, ev) : applyAgentEvent(p, ev)));
        },
      });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        const reason = stopReasonRef.current === "timeout"
          ? "Stopped — no activity for 3 minutes"
          : "Stopped by you";
        setAiMessages((prev) => [...prev, { role: "assistant", kind: "tool", content: reason }]);
      } else if ((err as Error)?.message?.includes("failed")) {
        setAiMessages((prev) => [
          ...prev,
          { role: "assistant", content: (err as Error).message },
        ]);
      } else {
        setAiMessages((prev) => [
          ...prev,
          { role: "assistant", content: "Connection error. Please try again." },
        ]);
      }
    } finally {
      clearInterval(watchdog);
      setAiRunning(false);
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const activeBuffer = activeFile ? buffers[activeFile] : undefined;
  const fileContent = activeBuffer?.content ?? "";
  const activeDirty = !!activeBuffer && activeBuffer.content !== activeBuffer.saved;
  const activeConflict = activeBuffer?.conflict ?? null;
  const activeRemoteDeleted = activeBuffer?.remoteDeleted ?? false;
  const workingLabel = (() => {
    const runningEntry = [...activity.activities].reverse().find((a) => a.status === "running");
    if (runningEntry) return runningEntry.title;
    const last = activity.activities[activity.activities.length - 1];
    return last?.title;
  })();
  const editorLineCount = fileContent ? fileContent.split("\n").length : 1;
  const lineNumbers = useMemo(() => Array.from({ length: editorLineCount }, (_, i) => i + 1), [editorLineCount]);

  const handleSave = async () => {
    if (!activeFile) return;
    const buf = buffersRef.current[activeFile];
    if (!buf) return;
    setSaveState("saving");
    try {
      const encoded = activeFile.split("/").map(encodeURIComponent).join("/");
      const res = await fetch(`/api/projects/${projectId}/files/${encoded}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: buf.content }),
      });
      if (!res.ok) {
        await fetch(`/api/projects/${projectId}/files`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: activeFile, content: buf.content }),
        });
      }
      const latest = buffersRef.current[activeFile];
      if (latest) {
        updateBuffers({
          ...buffersRef.current,
          [activeFile]: { content: latest.content, saved: latest.content, conflict: null, remoteDeleted: false },
        });
      }
      schedulePreviewReload();
      setSaveState("saved");
    } catch { setSaveState("idle"); }
  };

  const handleDeleteActiveFile = useCallback(async () => {
    const path = activeFileRef.current;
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
      applyRemoteFile({ path, action: "deleted" });
      schedulePreviewReload();
      const nextBuffers = { ...buffersRef.current };
      delete nextBuffers[path];
      updateBuffers(nextBuffers);
      const remaining = Object.keys(nextBuffers);
      setOpenTabs((tabs) => tabs.filter((t) => t !== path));
      if (activeFileRef.current === path) setActive(remaining[remaining.length - 1] ?? null);
      setDeleteArmed(false);
      if (res.status === 404) void refreshFiles();
    } catch {
      setDeleteError("Could not reach the server. The file was not deleted.");
    } finally {
      setDeleting(false);
    }
  }, [deleting, projectId, applyRemoteFile, schedulePreviewReload, updateBuffers, setActive, refreshFiles]);

  const resolveConflictReload = () => {
    if (!activeFile) return;
    const buf = buffersRef.current[activeFile];
    if (!buf) return;
    if (buf.remoteDeleted || buf.conflict === null) {
      closeTab(activeFile);
      return;
    }
    updateBuffers({
      ...buffersRef.current,
      [activeFile]: { content: buf.conflict, saved: buf.conflict, conflict: null, remoteDeleted: false },
    });
  };

  const resolveConflictKeepMine = () => {
    if (!activeFile) return;
    const buf = buffersRef.current[activeFile];
    if (!buf) return;
    updateBuffers({ ...buffersRef.current, [activeFile]: { ...buf, conflict: null, remoteDeleted: false } });
  };

  const toggleDir = useCallback((dir: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });
  }, []);

  const explorerTree = useMemo(() => buildExplorerTree(projectFiles), [projectFiles]);

  const renderExplorerTree = (nodes: ExplorerTreeNode[], depth: number): React.ReactNode =>
    nodes.map((n) => {
      if (n.isDirectory) {
        const collapsed = collapsedDirs.has(n.path);
        return (
          <div key={n.path}>
            <button
              onClick={() => toggleDir(n.path)}
              className={`tree-indent-${Math.min(depth, 9)} flex h-[26px] w-full items-center gap-1 rounded-md pr-2 text-left text-[#8A8A94] transition-colors hover:bg-white/[0.04] hover:text-[#C9C9D1]`}
              title={n.path}
              aria-expanded={!collapsed}
              aria-label={`${collapsed ? "Expand" : "Collapse"} folder ${n.path}`}
            >
              {collapsed ? (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#4B4B55]" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#4B4B55]" aria-hidden="true" />
              )}
              {collapsed ? (
                <Folder className="h-3.5 w-3.5 shrink-0 text-[#E8000D]" aria-hidden="true" />
              ) : (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#E8000D]" aria-hidden="true" />
              )}
              <span className="min-w-0 flex-1 truncate text-[12px]">{n.name}</span>
            </button>
            {!collapsed && renderExplorerTree(n.children, depth + 1)}
          </div>
        );
      }
      const buf = buffers[n.path];
      const dirty = !!buf && buf.content !== buf.saved;
      const conflicted = !!buf && (buf.conflict !== null || buf.remoteDeleted);
      const isActive = activeFile === n.path;
      return (
        <button
          key={n.path}
          onClick={() => loadFile(n.path)}
          className={`tree-indent-${Math.min(depth, 9)} group relative flex h-[26px] w-full items-center gap-1.5 rounded-md pr-2 text-left transition-colors ${
            isActive ? "bg-[#E8000D]/[0.1] text-[#EDEDF2]" : "text-[#8A8A94] hover:bg-white/[0.04] hover:text-[#C9C9D1]"
          }`}
          title={n.path}
          aria-current={isActive ? "true" : undefined}
        >
          {isActive && <span className="absolute left-0 top-1/2 h-3.5 w-[2px] -translate-y-1/2 rounded-full bg-[#E8000D]" aria-hidden="true" />}
          <FileCode className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-[#FF6B73]" : "text-[#4B4B55] group-hover:text-[#8A8A94]"}`} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-[12px]">{n.name}</span>
          {aiRunning && activity.activePath === n.path && <span className="mimox-pulse-dot h-1.5 w-1.5 shrink-0 rounded-full bg-[#E8000D]" title="Agent is working on this file" aria-hidden="true" />}
          {conflicted && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E8A90C]" title="Changed on disk — resolve conflict in the editor" aria-hidden="true" />}
          {dirty && !conflicted && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E8000D]" title="Unsaved changes" aria-hidden="true" />}
        </button>
      );
    });

  return (
    <div className="relative flex h-[calc(100vh-4rem)] flex-col bg-[#09090B]">
      <header className="z-20 flex h-11 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0D0D10] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <button
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-[#8A8A94] transition-colors hover:bg-white/[0.05] hover:text-white"
            aria-label={isSidebarOpen ? "Hide explorer" : "Show explorer"}
            title={isSidebarOpen ? "Hide explorer" : "Show explorer"}
          >
            {isSidebarOpen ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          <div className="flex min-w-0 items-center gap-2">
            {saveState === "saving" ? (
              <MimoxSpinner size={11} label="Saving" />
            ) : activeDirty ? (
              <MimoxPulseDot tone="amber" title="Unsaved changes" />
            ) : aiRunning ? (
              <MimoxPulseDot tone="red" title="Agent is working" />
            ) : (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#1FCB7A]" title="Saved" aria-hidden="true" />
            )}
            <span className="truncate text-[12.5px] font-semibold text-[#EDEDF2]">{projectName}</span>
            {activeFile && <span className="hidden truncate font-mono text-[10.5px] text-[#4B4B55] md:inline">/ {activeFile}</span>}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={handleSave}
            disabled={!activeFile || saveState === "saving"}
            className="grid h-7 w-7 place-items-center rounded-md text-[#8A8A94] transition-colors hover:bg-white/[0.05] hover:text-white disabled:opacity-40"
            title="Save (Ctrl+S in the editor)"
            aria-label="Save file"
          >
            {saveState === "saving" ? <MimoxSpinner size={13} /> : <Save className="h-3.5 w-3.5" />}
          </button>
          <button
            onClick={() => setIsTerminalOpen(!isTerminalOpen)}
            className={`grid h-7 w-7 place-items-center rounded-md transition-colors ${isTerminalOpen ? "bg-[#E8000D]/12 text-[#FF6B73]" : "text-[#8A8A94] hover:bg-white/[0.05] hover:text-white"}`}
            title="Terminal"
            aria-label="Toggle terminal"
            aria-pressed={isTerminalOpen}
          >
            <Terminal className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setIsAiPanelOpen(!isAiPanelOpen)}
            className={`relative grid h-7 w-7 place-items-center rounded-md transition-colors ${isAiPanelOpen ? "bg-[#E8000D]/12 text-[#FF6B73]" : "text-[#8A8A94] hover:bg-white/[0.05] hover:text-white"}`}
            title="MIMOX AI Agent"
            aria-label="Toggle MIMOX AI Agent panel"
            aria-pressed={isAiPanelOpen}
          >
            <MessageCircle className="h-3.5 w-3.5" />
            {aiRunning && <span className="absolute right-1 top-1 h-1 w-1 rounded-full bg-[#E8000D]" aria-hidden="true" />}
          </button>
          <button
            onClick={() => void handleDownloadZip()}
            disabled={downloadState?.phase === "preparing" || downloadState?.phase === "downloading"}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] px-2.5 text-[11.5px] font-semibold text-[#EDEDF2] transition-colors hover:border-[#E8000D]/55 hover:bg-[#E8000D]/15 hover:text-white disabled:opacity-50"
            title="Download full project as ZIP"
            aria-label="Download project ZIP"
          >
            {downloadState?.phase === "preparing" || downloadState?.phase === "downloading" ? (
              <MimoxSpinner size={12} />
            ) : (
              <Download className="h-3.5 w-3.5 text-[#FF6B73]" aria-hidden="true" />
            )}
            <span>Download ZIP</span>
          </button>
          <div className="mx-1 h-4 w-px bg-white/[0.08]" />
          <button
            onClick={() => setIsPreviewOpen(!isPreviewOpen)}
            className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11.5px] font-semibold transition-colors ${
              isPreviewOpen
                ? "bg-[#E8000D] text-white shadow-[0_4px_14px_-4px_rgba(232,0,13,0.65)] hover:bg-[#FF2A33]"
                : "border border-white/[0.1] text-[#C9C9D1] hover:border-[#E8000D]/45 hover:text-white"
            }`}
            aria-pressed={isPreviewOpen}
          >
            <Play className="h-3 w-3" aria-hidden="true" /> Preview
          </button>
        </div>
      </header>

      {downloadState && (
        <div className="z-20 shrink-0 border-b border-white/[0.06] bg-[#0D0D10] px-3 py-1.5" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-3 text-[11px]">
            <span className={`truncate font-medium ${
              downloadState.phase === "error"
                ? "text-[#FF6B73]"
                : downloadState.phase === "done"
                  ? "text-[#1FCB7A]"
                  : "text-[#EDEDF2]"
            }`}>
              {downloadState.label}
            </span>
            <span className="shrink-0 font-mono text-[10.5px] text-[#8A8A94]">
              {downloadState.progress}%
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                downloadState.phase === "error"
                  ? "bg-[#E8000D]"
                  : downloadState.phase === "done"
                    ? "bg-[#1FCB7A]"
                    : "bg-gradient-to-r from-[#E8000D] to-[#FF6B73]"
              }`}
              style={{ width: `${downloadState.progress}%` }}
            />
          </div>
        </div>
      )}

      <div className="relative flex flex-1 min-h-0 flex-col overflow-hidden">
        <div className="relative flex flex-1 min-h-0 min-w-0 overflow-hidden">
          {/* Mobile backdrop for Explorer */}
          {isSidebarOpen && (
            <div
              className="fixed inset-0 z-30 bg-black/50 lg:hidden"
              onClick={() => setIsSidebarOpen(false)}
              aria-hidden="true"
            />
          )}

          {/* Sidebar (Explorer) */}
          {isSidebarOpen && (
            <aside className="z-40 flex w-[224px] xl:w-[244px] shrink-0 flex-col border-r border-white/[0.06] bg-[#0D0D10] max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:w-[min(264px,85vw)] max-lg:shadow-2xl" aria-label="Explorer">
              <div className="border-b border-white/[0.06] px-3 pb-2.5 pt-3">
                <div className="mb-2 flex items-center gap-1.5">
                  <Folder className="h-3.5 w-3.5 text-[#E8000D]" aria-hidden="true" />
                  <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8A8A94]">Explorer</span>
                  <span className="ml-auto font-mono text-[10px] text-[#4B4B55]">{projectFiles.length}</span>
                </div>
                <div className="flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-black/30 px-2 transition-colors focus-within:border-[#E8000D]/50">
                  <Search className="h-3 w-3 shrink-0 text-[#4B4B55]" aria-hidden="true" />
                  <input
                    type="text"
                    placeholder="Search files…"
                    value={fileQuery}
                    onChange={(e) => setFileQuery(e.target.value)}
                    className="h-7 w-full bg-transparent text-[11.5px] text-[#C9C9D1] outline-none placeholder:text-[#4B4B55]"
                    aria-label="Search files"
                  />
                </div>
              </div>
              <div className="mimox-scroll flex-1 overflow-y-auto px-1.5 py-1.5">
                {filesLoading && projectFiles.length === 0 ? (
                  <div className="space-y-1.5 px-1.5 pt-1" aria-busy="true" aria-label="Loading files">
                    {[82, 64, 74, 52, 88, 60].map((w, i) => (
                      <div key={i} className={`mimox-skeleton h-[22px] skeleton-w-${w}`} />
                    ))}
                  </div>
                ) : fileQuery.trim() ? (
                  projectFiles
                    .filter((f) => f.path.toLowerCase().includes(fileQuery.trim().toLowerCase()))
                    .map((f) => {
                      const depth = f.path.split("/").length - 1;
                      const buf = buffers[f.path];
                      const dirty = !!buf && buf.content !== buf.saved;
                      const conflicted = !!buf && (buf.conflict !== null || buf.remoteDeleted);
                      const isActive = activeFile === f.path;
                      return (
                        <button
                          key={f.path}
                          onClick={() => loadFile(f.path)}
                          className={`tree-indent-${Math.min(depth, 9)} group relative flex h-[26px] w-full items-center gap-1.5 rounded-md pr-2 text-left transition-colors ${
                            isActive ? "bg-[#E8000D]/[0.1] text-[#EDEDF2]" : "text-[#8A8A94] hover:bg-white/[0.04] hover:text-[#C9C9D1]"
                          }`}
                          title={f.path}
                          aria-current={isActive ? "true" : undefined}
                        >
                          {isActive && <span className="absolute left-0 top-1/2 h-3.5 w-[2px] -translate-y-1/2 rounded-full bg-[#E8000D]" aria-hidden="true" />}
                          <FileCode className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-[#FF6B73]" : "text-[#4B4B55] group-hover:text-[#8A8A94]"}`} aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate text-[12px]">{f.name}</span>
                          {aiRunning && activity.activePath === f.path && <span className="mimox-pulse-dot h-1.5 w-1.5 shrink-0 rounded-full bg-[#E8000D]" title="Agent is working on this file" aria-hidden="true" />}
                          {conflicted && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E8A90C]" title="Changed on disk — resolve conflict in the editor" aria-hidden="true" />}
                          {dirty && !conflicted && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#E8000D]" title="Unsaved changes" aria-hidden="true" />}
                        </button>
                      );
                    })
                ) : (
                  renderExplorerTree(explorerTree, 0)
                )}
                {!filesLoading && projectFiles.length === 0 && (
                  <p className="px-2 py-3 text-[11.5px] leading-relaxed text-[#62626B]">No files yet — ask MIMOX AI Agent to create one.</p>
                )}
                {!filesLoading && projectFiles.length > 0 && projectFiles.filter((f) => f.path.toLowerCase().includes(fileQuery.trim().toLowerCase())).length === 0 && (
                  <p className="px-2 py-3 text-[11.5px] text-[#62626B]">No files match “{fileQuery.trim()}”.</p>
                )}
              </div>
              <div className="border-t border-white/[0.06] p-2">
                {newFileOpen ? (
                  <form
                    className="flex items-center gap-1.5"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const name = newFileName.trim();
                      if (!name) return;
                      try {
                        await fetch(`/api/projects/${projectId}/files`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ path: name, content: "" }),
                        });
                        await refreshFiles();
                        loadFile(name);
                        setNewFileName("");
                        setNewFileOpen(false);
                      } catch {}
                    }}
                  >
                    <input
                      autoFocus
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Escape") { setNewFileOpen(false); setNewFileName(""); } }}
                      placeholder="src/new-file.ts"
                      className="h-7 min-w-0 flex-1 rounded-md border border-[#E8000D]/45 bg-black/40 px-2 font-mono text-[11.5px] text-[#EDEDF2] outline-none placeholder:text-[#4B4B55]"
                      aria-label="New file path"
                    />
                    <button type="submit" className="h-7 shrink-0 rounded-md bg-[#E8000D] px-2 text-[11px] font-semibold text-white transition-colors hover:bg-[#FF2A33]">Create</button>
                    <button type="button" onClick={() => { setNewFileOpen(false); setNewFileName(""); }} className="h-7 shrink-0 rounded-md px-1.5 text-[11px] text-[#8A8A94] transition-colors hover:bg-white/[0.05] hover:text-white" aria-label="Cancel new file">Cancel</button>
                  </form>
                ) : (
                  <button
                    onClick={() => setNewFileOpen(true)}
                    className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium text-[#8A8A94] transition-colors hover:bg-[#E8000D]/[0.08] hover:text-[#FF6B73]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> New file
                  </button>
                )}
              </div>
            </aside>
          )}

          {/* Main content: Editor (center) + Right rail (Preview + Agent stacked) */}
          <div className="flex flex-1 min-w-0 min-h-0 overflow-hidden">
            {/* Editor (Center) */}
            <div className="relative flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
              <div className="flex h-9 shrink-0 items-stretch justify-between gap-2 border-b border-white/[0.06] bg-[#0D0D10]">
                <div className="mimox-scroll flex min-w-0 items-stretch overflow-x-auto" role="tablist" aria-label="Open files">
                    {openTabs.map((t) => {
                      const buf = buffers[t];
                      const dirty = !!buf && buf.content !== buf.saved;
                      const conflicted = !!buf && (buf.conflict !== null || buf.remoteDeleted);
                      const isActive = activeFile === t;
                      return (
                        <div
                          key={t}
                          role="tab"
                          aria-selected={isActive}
                          onClick={() => setActive(t)}
                          className={`group/tab relative flex shrink-0 cursor-pointer items-center gap-1.5 px-3 transition-colors ${
                            isActive ? "bg-[#09090B] text-white" : "text-[#8A8A94] hover:bg-white/[0.03] hover:text-[#C9C9D1]"
                          }`}
                          title={t}
                        >
                          {isActive && <span className="absolute inset-x-0 top-0 h-[2px] bg-[#E8000D]" aria-hidden="true" />}
                          <FileCode className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-[#FF6B73]" : "text-[#4B4B55]"}`} aria-hidden="true" />
                          <span className="font-mono text-[11.5px]">{t.split("/").pop()}</span>
                          <span className="grid h-4 w-4 place-items-center">
                            {conflicted ? (
                              <span className="h-1.5 w-1.5 rounded-full bg-[#E8A90C]" title="Changed on disk while you had unsaved edits" aria-hidden="true" />
                            ) : dirty ? (
                              <>
                                <span className="h-1.5 w-1.5 rounded-full bg-[#E8000D] group-hover/tab:hidden" title="Unsaved changes" aria-hidden="true" />
                                <button
                                  className="hidden text-[#8A8A94] transition-colors hover:text-white group-hover/tab:block"
                                  onClick={(e) => { e.stopPropagation(); closeTab(t); }}
                                  aria-label={`Close ${t}`}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </>
                            ) : (
                              <button
                                className="hidden text-[#8A8A94] transition-colors hover:text-white group-hover/tab:block"
                                onClick={(e) => { e.stopPropagation(); closeTab(t); }}
                                aria-label={`Close ${t}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex shrink-0 items-center gap-1 pr-2">
                    {aiRunning && activity.activePath && (
                      <span className="mr-1 hidden max-w-[220px] items-center gap-1.5 truncate rounded-full border border-[#E8000D]/30 bg-[#E8000D]/10 px-2 py-0.5 text-[10px] font-medium text-[#FF8A80] xl:inline-flex" title={activity.activePath}>
                        <MimoxPulseDot tone="red" />
                        <span className="truncate">Agent: {activity.activePath}</span>
                      </span>
                    )}
                    <button className="grid h-6 w-6 place-items-center rounded-md text-[#62626B] transition-colors hover:bg-white/[0.05] hover:text-white" onClick={() => activeFile && loadFile(activeFile)} title="Reload file from disk" aria-label="Reload file from disk">
                      <RefreshCw className="h-3 w-3" />
                    </button>
                    {deleteArmed && activeFile ? (
                      <span className="inline-flex items-center gap-1.5" role="alertdialog" aria-label={`Confirm deleting ${activeFile}`}>
                        <span className="hidden max-w-[180px] truncate text-[11px] text-[#FF8A80] sm:inline">
                          Delete <span className="font-mono font-semibold">{activeFile.split("/").pop()}</span>?
                        </span>
                        <button
                          onClick={() => { void handleDeleteActiveFile(); }}
                          disabled={deleting}
                          className="inline-flex h-6 items-center gap-1 rounded-md bg-[#E8000D] px-2 text-[11px] font-semibold text-white transition-colors hover:bg-[#FF2A33] disabled:opacity-50"
                          title={`Permanently delete ${activeFile}`}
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
                        onClick={() => activeFile && setDeleteArmed(true)}
                        disabled={!activeFile}
                        className="grid h-6 w-6 place-items-center rounded-md text-[#62626B] transition-colors hover:bg-[#E8000D]/10 hover:text-[#FF6B73] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[#62626B]"
                        title={activeFile ? `Delete ${activeFile}` : "Delete file"}
                        aria-label={activeFile ? `Delete ${activeFile}` : "Delete file"}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                </div>
              </div>

              {activeFile && (
                <nav className="flex h-6 shrink-0 items-center gap-1 overflow-x-auto border-b border-white/[0.04] bg-[#09090B] px-3" aria-label="Breadcrumb">
                  {activeFile.split("/").map((seg, i, arr) => (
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

              {(activeConflict !== null || (activeRemoteDeleted && activeDirty)) && (
                <div className="flex shrink-0 items-center gap-3 border-b border-[#E8A90C]/35 bg-[#E8A90C]/[0.08] px-3 py-2 text-[11.5px] leading-snug text-[#F2C94C]">
                  <span className="min-w-0 flex-1">
                    {activeRemoteDeleted
                      ? "This file was deleted on disk while you had unsaved edits. Your edits are kept in this tab — save to recreate the file, or discard them."
                      : "This file changed on disk (agent or another tab) while you had unsaved edits. Your edits are kept — reload to accept the disk version, or save to overwrite it."}
                  </span>
                  <button onClick={resolveConflictReload} className="shrink-0 rounded-md border border-[#E8A90C]/45 px-2 py-1 text-[11px] font-medium transition-colors hover:bg-[#E8A90C]/15">
                    {activeRemoteDeleted ? "Discard & close" : "Reload file"}
                  </button>
                  <button onClick={resolveConflictKeepMine} className="shrink-0 rounded-md border border-white/15 px-2 py-1 text-[11px] font-medium transition-colors hover:bg-white/[0.06]">
                    Keep mine
                  </button>
                </div>
              )}

              <div className="relative flex-1 min-h-0 bg-[#09090B]">
                {activeFile ? (
                  activeBuffer ? (
                    <div className="absolute inset-0 flex">
                      <div className="w-[52px] shrink-0 select-none overflow-hidden border-r border-white/[0.04] bg-[#09090B]" aria-hidden="true">
                        <div ref={gutterRef} className="pb-24 pt-2 will-change-transform">
                          {lineNumbers.map((n) => (
                            <div
                              key={n}
                              className={`h-[20px] pr-3 text-right font-mono text-[11px] leading-[20px] ${n === cursorPos.line ? "text-[#8A8A94]" : "text-[#34343C]"}`}
                            >
                              {n}
                            </div>
                          ))}
                        </div>
                      </div>
                      <div className="relative min-w-0 flex-1 overflow-hidden">
                        <pre
                          ref={highlightRef}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre-wrap break-words pb-24 pl-3 pr-4 pt-2 font-mono text-[12.5px] leading-[20px] text-[#C9C9D1]"
                        >
                          {highlightCodeText(fileContent)}
                          {fileContent.endsWith("\n") ? " " : ""}
                        </pre>
                        <textarea
                          ref={editorTaRef}
                          className="mimox-scroll relative z-10 h-full w-full resize-none bg-transparent pb-24 pl-3 pr-4 pt-2 font-mono text-[12.5px] leading-[20px] text-transparent caret-[#E8000D] selection:bg-[#E8000D]/30 focus:outline-none"
                          value={fileContent}
                          onChange={(e) => {
                            const path = activeFileRef.current;
                            if (!path) return;
                            const cur = buffersRef.current[path] ?? { content: "", saved: "", conflict: null, remoteDeleted: false };
                            updateBuffers({ ...buffersRef.current, [path]: { ...cur, content: e.target.value } });
                          }}
                          onScroll={(e) => {
                            const top = e.currentTarget.scrollTop;
                            const left = e.currentTarget.scrollLeft;
                            if (gutterRef.current) gutterRef.current.style.transform = `translateY(${-top}px)`;
                            if (highlightRef.current) {
                              highlightRef.current.scrollTop = top;
                              highlightRef.current.scrollLeft = left;
                            }
                          }}
                          onSelect={(e) => {
                            const ta = e.currentTarget;
                            const upto = ta.value.slice(0, ta.selectionStart);
                            const lines = upto.split("\n");
                            setCursorPos({ line: lines.length, col: lines[lines.length - 1].length + 1 });
                          }}
                          onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
                              e.preventDefault();
                              void handleSave();
                            }
                          }}
                          spellCheck={false}
                          placeholder="Start typing…"
                          aria-label={`Editing ${activeFile}`}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2 p-5" aria-busy="true" aria-label={`Loading ${activeFile}`}>
                      {[92, 78, 85, 60, 88, 70, 95, 66].map((w, i) => (
                        <div key={i} className={`mimox-skeleton h-[13px] skeleton-w-${w}`} />
                      ))}
                    </div>
                  )
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center">
                    <FileCode className="h-10 w-10 text-[#26262D]" aria-hidden="true" />
                    <p className="text-[12.5px] font-medium text-[#8A8A94]">Select a file to start editing</p>
                    <p className="max-w-[320px] text-[11px] leading-relaxed text-[#4B4B55]">Open a file from the explorer, or ask MIMOX AI Agent to create one in this project.</p>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile backdrop for Right Rail */}
            {(isPreviewOpen || isAiPanelOpen) && (
              <div
                className="fixed inset-0 z-30 bg-black/50 lg:hidden"
                onClick={() => { setIsPreviewOpen(false); setIsAiPanelOpen(false); }}
                aria-hidden="true"
              />
            )}

            {/* Right Rail: Compact Preview + Agent stacked vertically */}
            {(isPreviewOpen || isAiPanelOpen) && (
              <div className="flex flex-col min-h-0 overflow-hidden w-[296px] xl:w-[320px] shrink-0 border-l border-white/[0.06] bg-[#0D0D10] max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:w-[min(320px,92vw)] max-lg:shadow-2xl max-lg:z-40">
                {isPreviewOpen && (
                  <div className={`${isAiPanelOpen ? "h-[42%] min-h-[160px] shrink-0" : "flex-1 min-h-0"} flex flex-col overflow-hidden relative`}>
                    <PreviewPanel
                      projectId={projectId}
                      reloadSignal={previewReloadKey}
                      agentWorking={aiRunning}
                      onClose={() => setIsPreviewOpen(false)}
                    />
                  </div>
                )}
                {isAiPanelOpen && (
                  <div className={`flex-1 min-h-0 flex flex-col overflow-hidden relative ${isPreviewOpen ? "border-t border-white/[0.06]" : ""}`}>
                    <aside
                      className="flex h-full min-h-0 flex-1 flex-col bg-[#0D0D10]"
                      aria-label="MIMOX AI Agent panel"
                    >
                      <MimoxAiAgentHeader
                        running={aiRunning}
                        soundOn={soundOn}
                        onToggleSound={toggleSound}
                        onNewChat={() => { stopAi(); setAiMessages([]); }}
                        onClose={() => setIsAiPanelOpen(false)}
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
                        running={aiRunning}
                        activity={activity}
                        onSuggestion={(t) => setAiInput(t)}
                      />
                      {aiRunning && (
                        <div className="shrink-0 border-t border-white/[0.06] bg-[#0D0D10]">
                          <AgentWorkingIndicator label={workingLabel} />
                        </div>
                      )}
                      <AgentComposer
                        value={aiInput}
                        onChange={setAiInput}
                        onSubmit={() => { void handleAiSubmit(); }}
                        onStop={stopAi}
                        running={aiRunning}
                        activeFile={activeFile}
                      />
                    </aside>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Terminal panel - bottom full width, stable & resizable */}
        {isTerminalOpen && (
          <div
            className="shrink-0 border-t border-white/[0.06] bg-[#0A0A0C] flex flex-col max-h-[45vh]"
            style={{ height: terminalHeight }}
          >
            <div
              onMouseDown={startTerminalResize}
              className="h-1.5 shrink-0 cursor-row-resize bg-[#0D0D10] hover:bg-[#E8000D]/40 transition-colors select-none"
              role="separator"
              aria-orientation="horizontal"
              aria-label="Resize terminal panel"
            />
            <div className="flex-1 min-h-0 overflow-hidden">
              <TerminalPanel
                projectId={projectId}
                projectName={projectName}
                onClose={() => setIsTerminalOpen(false)}
              />
            </div>
          </div>
        )}
      </div>

      <footer className="mimox-scroll flex h-6 shrink-0 items-center gap-4 overflow-x-auto border-t border-white/[0.06] bg-[#0D0D10] px-3 text-[10.5px] text-[#8A8A94]" aria-label="Status bar">
        <span className="inline-flex shrink-0 items-center gap-1.5" role="status">
          {aiRunning ? <MimoxPulseDot tone="red" /> : <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#1FCB7A]" aria-hidden="true" />}
          <span className="max-w-[300px] truncate">{aiRunning ? workingLabel || "Agent working…" : "Agent idle"}</span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5">
          {saveState === "saving" ? (
            <><MimoxSpinner size={10} /> Saving…</>
          ) : activeDirty ? (
            <><span className="h-1.5 w-1.5 rounded-full bg-[#E8A90C]" aria-hidden="true" /> Unsaved changes</>
          ) : (
            <><span className="h-1.5 w-1.5 rounded-full bg-[#1FCB7A]" aria-hidden="true" /> Saved</>
          )}
        </span>
        {activeFile && <span className="max-w-[340px] shrink-0 truncate font-mono text-[10px] text-[#62626B]" title={activeFile}>{activeFile}</span>}
        <span className="ml-auto inline-flex shrink-0 items-center gap-3">
          {activeFile && (
            <span className="font-mono text-[10px]" aria-label={`Cursor line ${cursorPos.line}, column ${cursorPos.col}`}>
              Ln {cursorPos.line}, Col {cursorPos.col}
            </span>
          )}
          <button
            onClick={() => setIsTerminalOpen(!isTerminalOpen)}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors hover:bg-white/[0.05] ${isTerminalOpen ? "text-[#FF6B73]" : "text-[#8A8A94] hover:text-white"}`}
            aria-pressed={isTerminalOpen}
          >
            <Terminal className="h-3 w-3" aria-hidden="true" /> Terminal
          </button>
          <button
            onClick={() => setIsPreviewOpen(!isPreviewOpen)}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors hover:bg-white/[0.05] ${isPreviewOpen ? "text-[#FF6B73]" : "text-[#8A8A94] hover:text-white"}`}
            aria-pressed={isPreviewOpen}
          >
            <Play className="h-3 w-3" aria-hidden="true" /> Preview
          </button>
        </span>
      </footer>
    </div>
  );
}
