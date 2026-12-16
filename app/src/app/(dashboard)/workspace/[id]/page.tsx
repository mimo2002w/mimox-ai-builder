"use client";

import { useEffect, useMemo, useRef, useState, useCallback, use, type CSSProperties } from "react";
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
} from "lucide-react";

type FileTreeNode = { path?: string; name?: string; isDirectory?: boolean; children?: FileTreeNode[] };

interface EditorBuffer {
  content: string;
  saved: string;
  conflict: string | null;
  remoteDeleted: boolean;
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
  const [previewReloadKey, setPreviewReloadKey] = useState(0);
  const [aiInput, setAiInput] = useState("");
  const [aiMessages, setAiMessages] = useState<AgentChatMessage[]>([]);
  const [terminalOutput, setTerminalOutput] = useState("");
  const [projectName, setProjectName] = useState("Project");

  const [projectFiles, setProjectFiles] = useState<{ path: string; name: string }[]>([]);
  const [fileQuery, setFileQuery] = useState("");
  const [aiRunning, setAiRunning] = useState(false);
  const [activity, setActivity] = useState<AgentActivityState>(() => createAgentActivityState());
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const [aiWidth, setAiWidth] = useState<number>(348);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [termBusy, setTermBusy] = useState(false);
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [filesLoading, setFilesLoading] = useState(true);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFileName, setNewFileName] = useState("");
  const editorTaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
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

  // Disarm the two-step delete confirmation whenever the active file changes.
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

  // Session history: restore the latest conversation on mount so prior
  // agent sessions are visible when returning to a project.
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

  // Apply one validated remote file change (agent write, watcher sync, file
  // API edit, or rename) to explorer + every open editor buffer. Unsaved
  // user edits are never overwritten: they become an explicit conflict the
  // user can resolve with "Reload file" or by saving over it.
  const applyRemoteFile = useCallback((change: FileChangePayload) => {
    setProjectFiles((prev) => applyFileChangeToList(prev, change));
    // A newly created file makes its parent folders visible: auto-expand
    // them so the user sees where the agent put the file.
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

    // created | updated
    const buf = current[change.path];
    if (!buf) {
      // Not open: explorer already updated; content loads on open. For a
      // brand-new file that is nevertheless the active path, load it now.
      if (activeFileRef.current === change.path && typeof change.content === "string") {
        updateBuffers({ ...current, [change.path]: { content: change.content, saved: change.content, conflict: null, remoteDeleted: false } });
        setOpenTabs((tabs) => (tabs.includes(change.path) ? tabs : [...tabs, change.path]));
      }
      return;
    }
    if (typeof change.content !== "string") {
      // Large file: refetch only when the buffer is clean.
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

  // Live sync channel: agent activity + FILE_CHANGED events over SSE.
  // EventSource auto-reconnects; on reconnect we resync the tree and any
  // clean open buffer so nothing is lost across a drop. Replay duplicates
  // are deduped by event id.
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
            // Evict the oldest entries instead of clearing all — clearing
            // would let the server's replay buffer re-apply stale events.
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

  // Real project files on mount: load the tree, then open index.html (or the first file).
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
    // Auto-stop watchdog: if the agent goes silent for 3 minutes, stop it.
    const watchdog = setInterval(() => {
      if (Date.now() - lastActivityRef.current > 180000) {
        stopReasonRef.current = "timeout";
        controller.abort();
      }
    }, 5000);
    try {
      // Primary: Kilo server engine (live frames). If it is unavailable on
      // this deployment and fails before producing any real work, the
      // helper transparently falls back to the Kilo Gateway engine — the
      // task never runs twice because fallback only happens pre-work.
      await streamAgentRun({
        projectId,
        prompt: userMsg,
        signal: controller.signal,
        onFrame: (ev: any) => {
          lastActivityRef.current = Date.now();
          if (ev.type === "delta" || ev.type === "message") playTypeTick(soundOn);
          if (ev.type === "completed" || ev.type === "done") playCompleteSound(soundOn);
          // Live file frames arrive during execution (watcher-synced),
          // not only at completion — apply them immediately.
          const fc = fileChangeFromEvent(ev);
          if (fc) applyRemoteFile(fc);
          setActivity((prev) => applyActivityEvent(prev, ev));
          if (ev.type === "tool" && ev.name === "bash" && (ev.status === "completed" || ev.status === "error")) {
            // Real stdout/stderr captured by Kilo when it executed the
            // command in the project workspace — never synthesized.
            const out = typeof ev.output === "string" ? ev.output.replace(/\s+$/, "") : "";
            const marker = ev.status === "error" ? "[command failed]" : "[completed]";
            setTerminalOutput((prev) => `${prev}$ ${ev.target ?? ""}\n${out ? `${out}\n` : "(no output)\n"}${marker}\n`);
          }
          // Gateway frames are bus-shaped: terminal {type:"done"} frames
          // carry the summary; Kilo frames use the run-stream reducer.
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

  // Real delete: DELETE /files/[path] removes the DB row, publishes a
  // FILE_CHANGED(deleted) event to all tabs, and removes the workspace
  // mirror file. On success the tab is force-closed (even if dirty —
  // this is an explicit user action) and the next tab becomes active.
  // A 404 means the file is already gone server-side, so local cleanup
  // proceeds the same way. Any other failure keeps the file and tab.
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
      // Explorer list + preview reload via the shared sync path.
      applyRemoteFile({ path, action: "deleted" });
      schedulePreviewReload();
      // Force-close the tab even when the buffer had unsaved edits.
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

  // Real terminal execution via the sandboxed terminal API (Docker
  // container, network off, project mirror bind-mounted). When the
  // sandbox is unavailable the API says so honestly (503) and we show
  // that instead of faking output.
  const handleTerminalExec = async (cmd: string) => {
    const command = cmd.trim();
    if (!command) return;
    setTerminalOutput((prev) => `${prev}\n$ ${command}\n`);
    setTermBusy(true);
    // Bound the request so a wedged server can never leave the terminal
    // spinning forever: the server caps command execution at 30s, so 45s
    // (sync + overhead) is a generous ceiling.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45_000);
    try {
      const res = await fetch(`/api/projects/${projectId}/terminal/exec`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command }),
        signal: controller.signal,
      });
      const d = await res.json().catch(() => null);
      if (res.ok && d?.data) {
        const out = [d.data.stdout, d.data.stderr].filter(Boolean).join("");
        setTerminalOutput((prev) => `${prev}${out}${out && !out.endsWith("\n") ? "\n" : ""}[exit ${d.data.exitCode}]\n`);
      } else {
        setTerminalOutput((prev) => `${prev}> ${d?.error || `Terminal request failed (${res.status})`}\n`);
      }
    } catch (e) {
      setTerminalOutput((prev) =>
        `${prev}> ${(e as Error)?.name === "AbortError"
          ? "Terminal request timed out after 45s — the command may still be running on the server."
          : "Could not reach the terminal service."}\n`,
      );
    } finally {
      clearTimeout(timer);
      setTermBusy(false);
    }
  };

  const toggleDir = useCallback((dir: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });
  }, []);

  // Folder tree derived from flat file paths, so agent-created files in
  // nested folders (src/lib/…) show their folders even though live
  // FILE_CHANGED events only carry file paths.
  const explorerTree = useMemo(() => buildExplorerTree(projectFiles), [projectFiles]);

  const renderExplorerTree = (nodes: ExplorerTreeNode[], depth: number): React.ReactNode =>
    nodes.map((n) => {
      if (n.isDirectory) {
        const collapsed = collapsedDirs.has(n.path);
        return (
          <div key={n.path}>
            <button
              onClick={() => toggleDir(n.path)}
              style={{ paddingLeft: 6 + depth * 13 }}
              className="flex h-[26px] w-full items-center gap-1 rounded-md pr-2 text-left text-[#8A8A94] transition-colors hover:bg-white/[0.04] hover:text-[#C9C9D1]"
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
          style={{ paddingLeft: 6 + depth * 13 }}
          className={`group relative flex h-[26px] w-full items-center gap-1.5 rounded-md pr-2 text-left transition-colors ${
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
          <div className="mx-1.5 h-4 w-px bg-white/[0.08]" />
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

      <div className="relative flex flex-1 overflow-hidden">
        {isSidebarOpen && (
          <aside className="z-30 flex w-[248px] shrink-0 flex-col border-r border-white/[0.06] bg-[#0D0D10] max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:w-[min(272px,88vw)] max-md:shadow-2xl" aria-label="Explorer">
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
                    <div key={i} className="mimox-skeleton h-[22px]" style={{ width: `${w}%` }} />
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
                        style={{ paddingLeft: 6 + depth * 13 }}
                        className={`group relative flex h-[26px] w-full items-center gap-1.5 rounded-md pr-2 text-left transition-colors ${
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

        <div className="relative flex min-w-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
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

            <div className="relative flex-1 bg-[#09090B]">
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
                    <textarea
                      ref={editorTaRef}
                      className="mimox-scroll min-w-0 flex-1 resize-none bg-transparent pb-24 pl-3 pr-4 pt-2 font-mono text-[12.5px] leading-[20px] text-[#C9C9D1] caret-[#E8000D] selection:bg-[#E8000D]/30 focus:outline-none"
                      value={fileContent}
                      onChange={(e) => {
                        const path = activeFileRef.current;
                        if (!path) return;
                        const cur = buffersRef.current[path] ?? { content: "", saved: "", conflict: null, remoteDeleted: false };
                        updateBuffers({ ...buffersRef.current, [path]: { ...cur, content: e.target.value } });
                      }}
                      onScroll={(e) => {
                        if (gutterRef.current) gutterRef.current.style.transform = `translateY(${-e.currentTarget.scrollTop}px)`;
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
                ) : (
                  <div className="space-y-2 p-5" aria-busy="true" aria-label={`Loading ${activeFile}`}>
                    {[92, 78, 85, 60, 88, 70, 95, 66].map((w, i) => (
                      <div key={i} className="mimox-skeleton h-[13px]" style={{ width: `${w}%` }} />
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

          {isPreviewOpen && (
            <>
              <button
                className="absolute inset-0 z-20 bg-black/55 lg:hidden"
                onClick={() => setIsPreviewOpen(false)}
                aria-label="Close preview"
              />
              <div
                className="hidden w-1.5 shrink-0 cursor-col-resize transition-colors hover:bg-[#E8000D]/60 lg:block"
                role="separator"
                aria-label="Resize preview panel"
                aria-orientation="vertical"
                onMouseDown={(e) => {
                  const container = (e.currentTarget.parentElement?.clientWidth ?? window.innerWidth) as number;
                  const startX = e.clientX;
                  const startW = previewWidth ?? Math.round(container * 0.46);
                  const onMove = (mv: MouseEvent) => {
                    const next = startW - (mv.clientX - startX);
                    setPreviewWidth(Math.min(Math.max(next, 320), Math.max(360, container - 420)));
                  };
                  const onUp = () => {
                    window.removeEventListener("mousemove", onMove);
                    window.removeEventListener("mouseup", onUp);
                  };
                  window.addEventListener("mousemove", onMove);
                  window.addEventListener("mouseup", onUp);
                }}
              />
              <div
                className="flex min-h-0 w-[var(--pw)] shrink-0 flex-col border-l border-white/[0.06] max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:w-[min(560px,96vw)]"
                style={{ "--pw": previewWidth !== null ? `${previewWidth}px` : "46%" } as CSSProperties}
              >
                <PreviewPanel
                  projectId={projectId}
                  reloadSignal={previewReloadKey}
                  agentWorking={aiRunning}
                  onClose={() => setIsPreviewOpen(false)}
                />
              </div>
            </>
          )}

          {isAiPanelOpen && (
            <>
              <button
                className="absolute inset-0 z-30 bg-black/55 lg:hidden"
                onClick={() => setIsAiPanelOpen(false)}
                aria-label="Close MIMOX AI Agent panel"
              />
              <aside
                className="relative z-40 flex min-h-0 w-[var(--aiw)] shrink-0 flex-col border-l border-white/[0.06] bg-[#0D0D10] max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:w-[min(350px,94vw)] max-lg:shadow-2xl"
                style={{ "--aiw": `${aiWidth}px` } as CSSProperties}
                aria-label="MIMOX AI Agent panel"
              >
                <div
                  className="absolute -left-1 top-0 z-10 hidden h-full w-2 cursor-col-resize transition-colors hover:bg-[#E8000D]/40 lg:block"
                  role="separator"
                  aria-label="Resize agent panel"
                  aria-orientation="vertical"
                  onMouseDown={(e) => {
                    const startX = e.clientX;
                    const startW = aiWidth;
                    const onMove = (mv: MouseEvent) => {
                      setAiWidth(Math.min(560, Math.max(264, startW + (startX - mv.clientX))));
                    };
                    const onUp = () => {
                      window.removeEventListener("mousemove", onMove);
                      window.removeEventListener("mouseup", onUp);
                    };
                    window.addEventListener("mousemove", onMove);
                    window.addEventListener("mouseup", onUp);
                  }}
                />
                <MimoxAiAgentHeader
                  running={aiRunning}
                  soundOn={soundOn}
                  onToggleSound={toggleSound}
                  onNewChat={() => { stopAi(); setAiMessages([]); }}
                  onClose={() => setIsAiPanelOpen(false)}
                />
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
            </>
          )}

          {isTerminalOpen && (
            <div className="absolute inset-x-0 bottom-0 z-30 flex h-[34%] min-h-[180px] flex-col border-t border-white/[0.08] bg-[#0A0A0C] shadow-[0_-12px_32px_-16px_rgba(0,0,0,0.8)]" aria-label="Terminal">
              <div className="flex h-8 shrink-0 items-center gap-2 border-b border-white/[0.06] bg-[#0D0D10] px-3">
                <Terminal className="h-3.5 w-3.5 text-[#E8000D]" aria-hidden="true" />
                <span className="font-mono text-[11px] font-semibold text-[#C9C9D1]">Terminal</span>
                {termBusy && (
                  <span className="inline-flex items-center gap-1.5 text-[10.5px] text-[#FF8A80]" role="status">
                    <MimoxSpinner size={11} /> Running…
                  </span>
                )}
                <div className="ml-auto flex items-center gap-0.5">
                  <button
                    onClick={() => setTerminalOutput("")}
                    className="grid h-6 w-6 place-items-center rounded-md text-[#62626B] transition-colors hover:bg-white/[0.05] hover:text-white"
                    title="Clear terminal"
                    aria-label="Clear terminal"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                  <button onClick={() => setIsTerminalOpen(false)} className="grid h-6 w-6 place-items-center rounded-md text-[#62626B] transition-colors hover:bg-white/[0.05] hover:text-white" aria-label="Close terminal">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <pre className="mimox-scroll min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap px-3.5 py-2.5 font-mono text-[11.5px] leading-[1.55] text-[#9A9AA3]" aria-live="polite">
                {terminalOutput || "Ready. Type a command below to execute it in the project sandbox.\nAgent bash commands run in the project workspace — their real output appears here as they finish."}
              </pre>
              <div className="flex shrink-0 items-center gap-2 border-t border-white/[0.06] bg-[#0D0D10] px-3 py-2">
                <span className="font-mono text-[12px] font-bold text-[#E8000D]" aria-hidden="true">›</span>
                <input
                  type="text"
                  placeholder="Run command…  (Enter to execute)"
                  disabled={termBusy}
                  className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-[#EDEDF2] outline-none placeholder:text-[#4B4B55] disabled:opacity-50"
                  aria-label="Terminal command"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      handleTerminalExec(e.currentTarget.value);
                      e.currentTarget.value = "";
                    }
                  }}
                />
                {termBusy && <MimoxSpinner size={12} label="Command running" />}
              </div>
            </div>
          )}
        </div>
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
