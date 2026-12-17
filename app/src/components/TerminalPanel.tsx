"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as XtermTerminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import { Plus, X, Trash2, Square, Copy, Check, Terminal as TerminalIcon } from "lucide-react";
import { MimoxSpinner } from "@/components/LoadingIndicator";

interface TerminalSession {
  id: string;
  name: string | null;
  status: "idle" | "running" | "exited" | "killed" | "error" | "disconnected";
  shell: string;
  workingDir: string;
  pid: number | null;
  processId: string | null;
  exitCode: number | null;
  cols: number;
  rows: number;
  createdAt: number;
  updatedAt: number;
  lastActivity: number;
}

interface TerminalPanelProps {
  projectId: string;
  projectName: string;
  onClose: () => void;
}

const SESSION_COLORS = [
  "#E8000D", "#FF6B73", "#FFB3B8", "#1FCB7A", "#4ADE80",
  "#E8A90C", "#FBBF24", "#3B82F6", "#60A5FA", "#A855F7",
];

function generateSessionColor(index: number): string {
  return SESSION_COLORS[index % SESSION_COLORS.length];
}

function getStatusLabel(status: TerminalSession["status"]): string {
  switch (status) {
    case "running": return "Running";
    case "idle": return "Idle";
    case "exited": return "Exited";
    case "killed": return "Killed";
    case "error": return "Error";
    case "disconnected": return "Disconnected";
    default: return "Unknown";
  }
}

function getPromptRelativePath(workingDir: string): string {
  if (!workingDir) return "";
  const segments = workingDir.replace(/\\/g, "/").split("/").filter(Boolean);
  const tail = segments.slice(-3);
  return tail.length > 0 ? "/" + tail.join("/") : "";
}

function buildPrompt(projectName: string, workingDir: string): string {
  const rel = getPromptRelativePath(workingDir);
  return `user@MIMOX:~/projects/${projectName}${rel}$`;
}

export default function TerminalPanel({ projectId, projectName, onClose }: TerminalPanelProps) {
  const [sessions, setSessions] = useState<TerminalSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const [dialogName, setDialogName] = useState("");
  const [dialogDir, setDialogDir] = useState("/");
  const [termError, setTermError] = useState<string | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [copied, setCopied] = useState(false);

  const terminalsRef = useRef<Map<string, XtermTerminal>>(new Map());
  const openedRef = useRef<Set<string>>(new Set());
  const streamsRef = useRef<Map<string, EventSource>>(new Map());
  const fitAddonsRef = useRef<Map<string, FitAddon>>(new Map());
  const lineBuffersRef = useRef<Map<string, string>>(new Map());
  const historyRef = useRef<Map<string, string[]>>(new Map());
  const historyIdxRef = useRef<Map<string, number>>(new Map());
  const runningRef = useRef<Map<string, boolean>>(new Map());
  const awaitingPromptRef = useRef<Map<string, boolean>>(new Map());
  const cwdLabelRef = useRef<Map<string, string>>(new Map());
  const [runningIds, setRunningIds] = useState<Record<string, boolean>>({});
  const sessionsRef = useRef<TerminalSession[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  const writePrompt = useCallback((term: XtermTerminal, sessionId?: string) => {
    const rel = sessionId ? (cwdLabelRef.current.get(sessionId) || "") : "";
    term.write(`\r\n\x1b[32muser@MIMOX\x1b[0m:\x1b[34m~/${projectName}${rel}\x1b[0m$ `);
  }, [projectName]);

  const loadSessions = async () => {
    try {
      const res = await fetch(`/api/projects/${projectId}/terminal/sessions`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.data?.sessions)) {
        if (data.data.sessions.length === 0) {
          // Auto-create a ready-to-use default session so the user can type immediately.
          const createRes = await fetch(`/api/projects/${projectId}/terminal/sessions`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Terminal 1", workingDir: "/" }),
          });
          const createData = await createRes.json().catch(() => null);
          if (createRes.ok && createData?.ok && createData.data?.session) {
            setSessions([createData.data.session]);
            setActiveSessionId(createData.data.session.id);
            return;
          }
          throw new Error(createData?.error || `Failed to start terminal (${createRes.status})`);
        }
        setSessions(data.data.sessions);
        if (data.data.sessions.length > 0) {
          setActiveSessionId((prev) =>
            prev && data.data.sessions.some((s: TerminalSession) => s.id === prev)
              ? prev
              : data.data.sessions[0].id
          );
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load terminal sessions");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => { loadSessions(); }, 0);
    return () => clearTimeout(t);
  }, [projectId]);

  const createQuickSession = async () => {
    setCreating(true);
    setError(null);
    try {
      const nextNum = sessionsRef.current.length + 1;
      const res = await fetch(`/api/projects/${projectId}/terminal/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: `Terminal ${nextNum}`, workingDir: "/" }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || `Failed to create session (${res.status})`);
      const sess = data.data.session;
      setSessions(prev => [...prev, sess]);
      setActiveSessionId(sess.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create session");
    } finally {
      setCreating(false);
    }
  };

  const createSession = async () => {
    if (!dialogName.trim()) return;
    setCreating(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/terminal/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: dialogName.trim(), workingDir: dialogDir.trim() || "/" }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Failed to create session");
      const sess = data.data.session;
      setSessions(prev => [...prev, sess]);
      setActiveSessionId(sess.id);
      setShowDialog(false);
      setDialogName("");
      setDialogDir("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create session");
    } finally {
      setCreating(false);
    }
  };

  const closeSession = async (sessionId: string) => {
    if (!confirm("Close this terminal session? Running processes will be terminated.")) return;
    try {
      const res = await fetch(`/api/projects/${projectId}/terminal/sessions/${sessionId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to close session");

      const term = terminalsRef.current.get(sessionId);
      if (term) { term.dispose(); terminalsRef.current.delete(sessionId); }
      openedRef.current.delete(sessionId);
      const fit = fitAddonsRef.current.get(sessionId);
      if (fit) fitAddonsRef.current.delete(sessionId);
      const stream = streamsRef.current.get(sessionId);
      if (stream) { stream.close(); streamsRef.current.delete(sessionId); }

      setSessions(prev => prev.filter(s => s.id !== sessionId));
      if (activeSessionId === sessionId) {
        const remaining = sessions.filter(s => s.id !== sessionId);
        setActiveSessionId(remaining.length > 0 ? remaining[0].id : null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to close session");
    }
  };

  const connectStreamRef = useRef<((sessionId: string, term: XtermTerminal) => void) | null>(null);

  const connectStream = useCallback((sessionId: string, term: XtermTerminal) => {
    try {
      const existing = streamsRef.current.get(sessionId);
      if (existing) existing.close();

      const es = new EventSource(`/api/projects/${projectId}/terminal/sessions/${sessionId}/stream?tail=0`);
      es.onmessage = (ev: MessageEvent) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === "output") {
            const raw = String(data.text || "");
            const text = raw.replace(/\r?\n/g, "\r\n");
            if (data.stream === "stderr") {
              term.write(`\x1b[31m${text}\x1b[0m`);
            } else {
              term.write(text);
            }
          } else if (data.type === "exit") {
            runningRef.current.set(sessionId, false);
            setRunningIds((prev) => ({ ...prev, [sessionId]: false }));
            if (awaitingPromptRef.current.get(sessionId)) {
              awaitingPromptRef.current.set(sessionId, false);
              if (typeof data.exitCode === "number" && data.exitCode !== 0) {
                term.write(`\r\n\x1b[90m[Exited with code ${data.exitCode}]\x1b[0m`);
              }
              writePrompt(term, sessionId);
            }
          } else if (data.type === "connected") {
            const isRunning = data.status === "running";
            runningRef.current.set(sessionId, isRunning);
            setRunningIds((prev) => ({ ...prev, [sessionId]: isRunning }));
          }
        } catch {}
      };
      es.onerror = () => {
        es.close();
        streamsRef.current.delete(sessionId);
        if (runningRef.current.get(sessionId)) {
          setTimeout(() => {
            const t = terminalsRef.current.get(sessionId);
            if (t && connectStreamRef.current && runningRef.current.get(sessionId)) {
              connectStreamRef.current(sessionId, t);
            }
          }, 2000);
        }
      };
      streamsRef.current.set(sessionId, es);
    } catch (e) {
      setTermError(e instanceof Error ? e.message : "Stream connection failed");
    }
  }, [projectId, writePrompt]);

  useEffect(() => {
    connectStreamRef.current = connectStream;
  }, [connectStream]);

  const sendInput = useCallback(async (sessionId: string, input: string) => {
    try {
      await fetch(`/api/projects/${projectId}/terminal/sessions/${sessionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "input", input }),
      });
    } catch {}
  }, [projectId]);

  const killProcess = useCallback(async (sessionId: string) => {
    try {
      await fetch(`/api/projects/${projectId}/terminal/sessions/${sessionId}/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "kill" }),
      });
      runningRef.current.set(sessionId, false);
    } catch {}
  }, [projectId]);

  const clearTerminal = useCallback(async (sessionId: string) => {
    try {
      await fetch(`/api/projects/${projectId}/terminal/sessions/${sessionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clear" }),
      });
      const term = terminalsRef.current.get(sessionId);
      if (term) {
        term.clear();
        lineBuffersRef.current.set(sessionId, "");
        writePrompt(term);
      }
    } catch {}
  }, [projectId, writePrompt]);

  const execCommand = useCallback(async (sessionId: string, command: string, term: XtermTerminal) => {
    runningRef.current.set(sessionId, true);
    awaitingPromptRef.current.set(sessionId, true);
    setRunningIds((prev) => ({ ...prev, [sessionId]: true }));

    // Ensure SSE stream is open BEFORE executing so output streams live in real time.
    if (!streamsRef.current.has(sessionId)) {
      connectStream(sessionId, term);
    }

    try {
      const res = await fetch(`/api/projects/${projectId}/terminal/sessions/${sessionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "exec", command }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        runningRef.current.set(sessionId, false);
        awaitingPromptRef.current.set(sessionId, false);
        setRunningIds((prev) => ({ ...prev, [sessionId]: false }));
        term.write(`\r\n\x1b[31m${data?.error || `Command failed (${res.status})`}\x1b[0m`);
        writePrompt(term, sessionId);
        return;
      }
      const result = data.data?.result;
      if (result?.cwd) {
        const norm = String(result.cwd).replace(/\\/g, "/");
        const marker = `/projects/${projectId}`;
        const idx = norm.indexOf(marker);
        if (idx >= 0) {
          const tail = norm.slice(idx + marker.length).replace(/^\/+/, "");
          cwdLabelRef.current.set(sessionId, tail ? `/${tail}` : "");
        }
      }
      if (result?.status === "running") {
        // Keep running state true; SSE will stream all output live and print prompt on exit.
        if (!streamsRef.current.has(sessionId)) connectStream(sessionId, term);
      } else {
        runningRef.current.set(sessionId, false);
        setRunningIds((prev) => ({ ...prev, [sessionId]: false }));
        if (result?.output) {
          const out = String(result.output).replace(/\r?\n/g, "\r\n");
          term.write(out.endsWith("\n") ? out : `${out}\r\n`);
        }
        if (result?.stderr) {
          const errOut = String(result.stderr).replace(/\r?\n/g, "\r\n");
          term.write(`\x1b[31m${errOut.endsWith("\n") ? errOut : `${errOut}\r\n`}\x1b[0m`);
        }
        if (awaitingPromptRef.current.get(sessionId)) {
          awaitingPromptRef.current.set(sessionId, false);
          writePrompt(term, sessionId);
        }
      }
    } catch (e) {
      runningRef.current.set(sessionId, false);
      awaitingPromptRef.current.set(sessionId, false);
      setRunningIds((prev) => ({ ...prev, [sessionId]: false }));
      term.write(`\r\n\x1b[31m${e instanceof Error ? e.message : "Failed to run command"}\x1b[0m`);
      writePrompt(term, sessionId);
    }
  }, [projectId, connectStream, writePrompt]);

  const mountTerminal = useCallback((sessionId: string) => {
    if (!containerRef.current) return;
    const session = sessionsRef.current.find(s => s.id === sessionId);
    if (!session) return;

    let term = terminalsRef.current.get(sessionId);
    let isNew = false;
    if (!term) {
      isNew = true;
      try {
        term = new XtermTerminal({
          cols: session.cols || 80,
          rows: session.rows || 24,
          cursorBlink: true,
          cursorStyle: "bar",
          cursorWidth: 2,
          fontFamily: '"Cascadia Code", "JetBrains Mono", "Fira Code", Consolas, monospace',
          fontSize: 13,
          lineHeight: 1.4,
          theme: {
            background: "#0A0A0C", foreground: "#D4D4D8", cursor: "#E8000D",
            cursorAccent: "#0A0A0C",
            selectionBackground: "rgba(59, 130, 246, 0.42)",
            selectionInactiveBackground: "rgba(59, 130, 246, 0.25)",
            selectionForeground: "#FFFFFF",
            black: "#09090B", red: "#E8000D", green: "#1FCB7A", yellow: "#E8A90C",
            blue: "#3B82F6", magenta: "#A855F7", cyan: "#06B6D4", white: "#EDEDF2",
            brightBlack: "#52525B", brightRed: "#FF6B73", brightGreen: "#4ADE80",
            brightYellow: "#FBBF24", brightBlue: "#60A5FA", brightMagenta: "#C084FC",
            brightCyan: "#22D3EE", brightWhite: "#FAFAFA",
          },
          scrollback: 10000,
          disableStdin: false,
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.loadAddon(new WebLinksAddon());
        term.loadAddon(new SearchAddon());
        terminalsRef.current.set(sessionId, term);
        fitAddonsRef.current.set(sessionId, fit);
        lineBuffersRef.current.set(sessionId, "");
        historyRef.current.set(sessionId, []);
        historyIdxRef.current.set(sessionId, -1);

        const createdTerm = term;
        createdTerm.onSelectionChange(() => {
          setHasSelection(createdTerm.hasSelection());
        });
        createdTerm.attachCustomKeyEventHandler((ev) => {
          if (ev.type !== "keydown") return true;
          const mod = ev.ctrlKey || ev.metaKey;
          if (mod && ev.key.toLowerCase() === "c" && createdTerm.hasSelection()) {
            const sel = createdTerm.getSelection();
            if (sel) {
              void navigator.clipboard?.writeText(sel).catch(() => {});
              createdTerm.clearSelection();
            }
            return false;
          }
          return true;
        });

        createdTerm.onData((data) => {
          if (runningRef.current.get(sessionId)) {
            if (data === "\x03") {
              createdTerm.write("^C\r\n");
              void killProcess(sessionId);
              return;
            }
            if (data === "\r") createdTerm.write("\r\n");
            else if (data === "\x7f") createdTerm.write("\b \b");
            else createdTerm.write(data);
            void sendInput(sessionId, data);
            return;
          }

          // Interactive line editor when idle
          let buf = lineBuffersRef.current.get(sessionId) ?? "";
          if (data === "\r" || data === "\n") {
            createdTerm.write("\r\n");
            const cmd = buf.trim();
            lineBuffersRef.current.set(sessionId, "");
            historyIdxRef.current.set(sessionId, -1);
            if (!cmd) {
              writePrompt(createdTerm);
              return;
            }
            if (cmd === "clear" || cmd === "cls") {
              createdTerm.clear();
              writePrompt(createdTerm);
              return;
            }
            const hist = historyRef.current.get(sessionId) ?? [];
            if (hist[hist.length - 1] !== cmd) hist.push(cmd);
            historyRef.current.set(sessionId, hist);
            void execCommand(sessionId, cmd, createdTerm);
          } else if (data === "\x7f" || data === "\b") {
            if (buf.length > 0) {
              buf = buf.slice(0, -1);
              lineBuffersRef.current.set(sessionId, buf);
              createdTerm.write("\b \b");
            }
          } else if (data === "\x03") {
            lineBuffersRef.current.set(sessionId, "");
            createdTerm.write("^C");
            writePrompt(createdTerm);
          } else if (data === "\x0c") {
            createdTerm.clear();
            lineBuffersRef.current.set(sessionId, "");
            writePrompt(createdTerm);
          } else if (data === "\x1b[A") {
            // Arrow Up
            const hist = historyRef.current.get(sessionId) ?? [];
            if (hist.length === 0) return;
            const curIdx = historyIdxRef.current.get(sessionId) ?? -1;
            const nextIdx = curIdx === -1 ? hist.length - 1 : Math.max(0, curIdx - 1);
            historyIdxRef.current.set(sessionId, nextIdx);
            const nextCmd = hist[nextIdx] ?? "";
            createdTerm.write("\b \b".repeat(buf.length));
            createdTerm.write(nextCmd);
            lineBuffersRef.current.set(sessionId, nextCmd);
          } else if (data === "\x1b[B") {
            // Arrow Down
            const hist = historyRef.current.get(sessionId) ?? [];
            const curIdx = historyIdxRef.current.get(sessionId) ?? -1;
            if (curIdx === -1) return;
            createdTerm.write("\b \b".repeat(buf.length));
            if (curIdx >= hist.length - 1) {
              historyIdxRef.current.set(sessionId, -1);
              lineBuffersRef.current.set(sessionId, "");
            } else {
              const nextIdx = curIdx + 1;
              historyIdxRef.current.set(sessionId, nextIdx);
              const nextCmd = hist[nextIdx] ?? "";
              createdTerm.write(nextCmd);
              lineBuffersRef.current.set(sessionId, nextCmd);
            }
          } else if (!data.startsWith("\x1b")) {
            // Printable characters / pasted text
            const clean = data.replace(/\r?\n/g, " ");
            buf += clean;
            lineBuffersRef.current.set(sessionId, buf);
            createdTerm.write(clean);
          }
        });
      } catch (e) {
        setTermError(e instanceof Error ? e.message : "Failed to initialize terminal");
        return;
      }
    }

    containerRef.current.innerHTML = "";
    try {
      if (!openedRef.current.has(sessionId)) {
        term!.open(containerRef.current!);
        openedRef.current.add(sessionId);
      } else if (term!.element) {
        containerRef.current.appendChild(term!.element);
      }
    } catch (e) {
      setTermError(e instanceof Error ? e.message : "Failed to open terminal");
      return;
    }

    const fitAddon = fitAddonsRef.current.get(sessionId);
    if (fitAddon) fitAddon.fit();
    term!.focus();

    if (isNew) {
      term!.write(`\x1b[90mMIMOX Terminal · ${projectName}\x1b[0m`);
      writePrompt(term!, sessionId);
    }

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const obs = new ResizeObserver(() => {
      if (fitAddon) fitAddon.fit();
      const c = term!.cols, r = term!.rows;
      if (c && r) {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          fetch(`/api/projects/${projectId}/terminal/sessions/${sessionId}`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "resize", cols: c, rows: r }),
          }).catch(() => {});
        }, 200);
      }
    });
    obs.observe(containerRef.current);
    resizeObserverRef.current = obs;

    if (session.status === "running") {
      connectStream(sessionId, term!);
    }
  }, [projectId, projectName, connectStream, execCommand, killProcess, sendInput, writePrompt]);

  useEffect(() => {
    if (!activeSessionId || !containerRef.current) return;
    mountTerminal(activeSessionId);
    return () => {
      if (resizeObserverRef.current) { resizeObserverRef.current.disconnect(); resizeObserverRef.current = null; }
    };
  }, [activeSessionId, mountTerminal]);

  useEffect(() => {
    return () => {
      terminalsRef.current.forEach(t => t.dispose());
      terminalsRef.current.clear();
      openedRef.current.clear();
      fitAddonsRef.current.clear();
      streamsRef.current.forEach(s => s.close());
      streamsRef.current.clear();
    };
  }, []);

  const activeSession = sessions.find(s => s.id === activeSessionId);
  const sessionIndex = activeSessionId ? sessions.findIndex(s => s.id === activeSessionId) : 0;
  const color = generateSessionColor(sessionIndex);

  if (loading) {
    return (
      <div className="flex h-full flex-col bg-[#0A0A0C]">
        <div className="flex h-8 items-center justify-between border-b border-white/[0.06] bg-[#0D0D10] px-3">
          <div className="flex items-center gap-2">
            <TerminalIcon className="h-3.5 w-3.5 text-[#E8000D]" />
            <span className="font-mono text-[11px] font-semibold text-[#C9C9D1]">Terminal</span>
          </div>
        </div>
        <div className="flex h-full items-center justify-center">
          <MimoxSpinner size={30} label="Loading terminal" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0A0A0C]">
      {/* Tabs */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0D0D10] px-2 z-10">
        <div className="flex items-center gap-1 overflow-x-auto" role="tablist">
          {sessions.map((s, i) => {
            const isActive = activeSessionId === s.id;
            const c = generateSessionColor(i);
            return (
              <div
                key={s.id}
                role="tab"
                tabIndex={0}
                aria-selected={isActive}
                onClick={() => setActiveSessionId(s.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveSessionId(s.id);
                  }
                }}
                className={`group relative flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 transition-colors ${
                  isActive ? "bg-[#09090B] text-white" : "text-[#8A8A94] hover:bg-white/[0.03] hover:text-[#C9C9D1]"
                }`}
              >
                {isActive && <span className="absolute inset-x-0 top-0 h-[2px]" style={{ backgroundColor: c }} />}
                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: c }} />
                <span className="font-mono text-[11px] truncate max-w-[120px]">{s.name || `Terminal ${i + 1}`}</span>
                <span className="hidden shrink-0 items-center gap-1 text-[10px] px-1.5 py-0.5 rounded" style={{ backgroundColor: `${c}20`, color: c }}>
                  <span className="w-1 h-1 rounded-full" style={{ backgroundColor: c }} />
                  {getStatusLabel(s.status)}
                </span>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); closeSession(s.id); }}
                  aria-label={`Close ${s.name || `Terminal ${i + 1}`}`}
                  className="hidden group-hover:flex h-5 w-5 items-center justify-center rounded text-[#62626B] hover:bg-white/[0.05] hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          <button
            onClick={() => void createQuickSession()}
            disabled={creating}
            className="flex shrink-0 items-center justify-center gap-1.5 h-6 w-6 rounded-md text-[#62626B] hover:bg-white/[0.05] hover:text-white disabled:opacity-40"
            title="New terminal tab"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2">
          {activeSession && (
            <div className="flex items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded" style={{ backgroundColor: `${color}20`, color }}>
                <span className={`w-1.5 h-1.5 rounded-full ${runningIds[activeSession.id] ? "animate-pulse" : ""}`} style={{ backgroundColor: color }} />
                {runningIds[activeSession.id] ? "Running" : getStatusLabel(activeSession.status)}
              </span>
              {(runningIds[activeSession.id] || activeSession.status === "running") && (
                <button
                  onClick={() => killProcess(activeSessionId!)}
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-[#E8000D]/15 px-2 text-[10px] font-medium text-[#FF6B73] hover:bg-[#E8000D]/25"
                  title="Stop running command (Ctrl+C)"
                >
                  <Square className="h-3 w-3" /> Stop
                </button>
              )}
              {hasSelection && (
                <button
                  onClick={() => {
                    const term = terminalsRef.current.get(activeSessionId!);
                    const sel = term?.getSelection();
                    if (sel) {
                      void navigator.clipboard?.writeText(sel).catch(() => {});
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }
                  }}
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-[#3B82F6]/20 px-2 text-[10px] font-medium text-[#60A5FA] hover:bg-[#3B82F6]/30"
                  title="Copy selected text (Ctrl+C)"
                >
                  {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              )}
              <button
                onClick={() => clearTerminal(activeSessionId!)}
                className="grid h-6 w-6 place-items-center rounded-md text-[#62626B] hover:bg-white/[0.05] hover:text-white"
                title="Clear"
              >
                <Trash2 className="h-3 w-3" />
              </button>
              <button
                onClick={() => closeSession(activeSessionId!)}
                className="grid h-6 w-6 place-items-center rounded-md text-[#62626B] hover:bg-[#E8000D]/10 hover:text-[#FF6B73]"
                title="Close session"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <button onClick={onClose} className="grid h-6 w-6 place-items-center rounded-md text-[#62626B] hover:bg-white/[0.05] hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Terminal body */}
      <div
        className="flex-1 min-h-0 bg-[#0A0A0C] relative overflow-hidden p-2.5 cursor-text"
        onClick={() => {
          if (!activeSessionId) return;
          const term = terminalsRef.current.get(activeSessionId);
          if (term && !term.hasSelection()) term.focus();
        }}
        onContextMenu={(e) => {
          if (!activeSessionId) return;
          const term = terminalsRef.current.get(activeSessionId);
          if (term && term.hasSelection()) {
            e.preventDefault();
            const sel = term.getSelection();
            if (sel) void navigator.clipboard?.writeText(sel).catch(() => {});
            term.clearSelection();
          }
        }}
      >
        <div ref={containerRef} className="h-full w-full" style={{ backgroundColor: "#0A0A0C" }} />
        {activeSession ? null : (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
            {creating ? (
              <MimoxSpinner size={24} label="Starting terminal" />
            ) : (
              <>
                <TerminalIcon className="h-10 w-10 text-[#26262D] mx-auto" />
                <p className="text-[12.5px] font-medium text-[#8A8A94] mt-2">
                  {error ? error : "Starting terminal…"}
                </p>
                <button
                  onClick={() => void createQuickSession()}
                  className="mx-auto mt-3 inline-flex h-8 items-center gap-1.5 rounded-md bg-[#E8000D] px-3.5 text-[11.5px] font-semibold text-white hover:bg-[#FF2A33]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Start Terminal
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Status bar with prompt */}
      <div className="shrink-0 border-t border-white/[0.06] bg-[#0D0D10]/95 backdrop-blur-sm px-3 py-1.5 z-20">
        {activeSession ? (
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1 text-[11px] font-mono min-w-0 truncate">
              <span className="text-[#3B82F6]">user</span>
              <span className="text-[#8A8A94]">@</span>
              <span className="text-[#A855F7]">MIMOX</span>
              <span className="text-[#3B82F6]">:</span>
              <span className="text-[#1FCB7A]">~</span>
              <span className="text-[#8A8A94] hidden sm:inline">/projects</span>
              <span className="text-[#C9C9D1] truncate">/{projectName}</span>
              <span className="text-[#C9C9D1] hidden sm:inline">{getPromptRelativePath(activeSession.workingDir)}</span>
              <span className="text-[#3B82F6] font-bold">$</span>
              <span className="text-[#8A8A94] ml-1">{activeSession.status === "running" ? "█" : ""}</span>
            </div>
            <div className="hidden md:flex items-center gap-2 text-[10px] text-[#8A8A94] ml-4 shrink-0">
              <span>Shell: {activeSession.shell}</span>
              <span className="w-px h-3.5 bg-white/[0.08]" />
              <span>CWD: <span className="text-[#C9C9D1] font-bold">{activeSession.workingDir}</span></span>
              <span className="w-px h-3.5 bg-white/[0.08]" />
              <span>Cols: {activeSession.cols} × Rows: {activeSession.rows}</span>
              {activeSession.pid && (
                <>
                  <span className="w-px h-3.5 bg-white/[0.08]" />
                  <span>PID: {activeSession.pid}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-1.5 ml-2 shrink-0">
              {hasSelection && (
                <button
                  onClick={() => {
                    const term = terminalsRef.current.get(activeSessionId!);
                    const sel = term?.getSelection();
                    if (sel) {
                      void navigator.clipboard?.writeText(sel).catch(() => {});
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }
                  }}
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-[#3B82F6]/20 px-2 text-[10px] font-medium text-[#60A5FA] hover:bg-[#3B82F6]/30"
                  title="Copy selected text (Ctrl+C)"
                >
                  {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              )}
              <button
                onClick={() => clearTerminal(activeSessionId!)}
                className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[10px] font-medium text-[#8A8A94] hover:bg-white/[0.05] hover:text-white"
              >
                <Trash2 className="h-3 w-3" /> Clear
              </button>
              {activeSession.status === "running" && (
                <button
                  onClick={() => killProcess(activeSessionId!)}
                  className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-[10px] font-medium text-[#E8000D] hover:bg-[#E8000D]/10"
                >
                  <Square className="h-3 w-3" /> Stop
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>

      {termError && (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-md border border-[#E8000D]/50 bg-[#E8000D]/10 px-3 py-2 text-[11px] text-[#FFB3B8] shadow-lg" role="alert">
          <span>{termError}</span>
          <button onClick={() => setTermError(null)} className="ml-2 grid h-5 w-5 place-items-center rounded text-[#FF8A80] hover:bg-white/[0.06]">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {error && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-md border border-[#E8000D]/50 bg-[#E8000D]/10 px-3 py-2 text-[11px] text-[#FFB3B8] shadow-lg" role="alert">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="ml-2 grid h-5 w-5 place-items-center rounded text-[#FF8A80] hover:bg-white/[0.06]">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Create dialog */}
      {showDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setShowDialog(false)}>
          <div className="w-full max-w-md rounded-lg border border-white/[0.1] bg-[#0D0D10] p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="mb-4 font-semibold text-[#EDEDF2]">New Terminal Session</h3>
            <div className="space-y-4">
              <div>
                <label className="block mb-1.5 text-[11px] font-medium text-[#8A8A94]">Session Name</label>
                <input
                  type="text" value={dialogName}
                  onChange={e => setDialogName(e.target.value)}
                  placeholder="e.g., Dev Server"
                  className="w-full h-9 rounded-md border border-white/[0.1] bg-black/40 px-3 font-mono text-[12px] text-[#EDEDF2] outline-none placeholder:text-[#4B4B55] focus:border-[#E8000D]/50"
                  autoFocus
                />
              </div>
              <div>
                <label className="block mb-1.5 text-[11px] font-medium text-[#8A8A94]">Working Directory</label>
                <input
                  type="text" value={dialogDir}
                  onChange={e => setDialogDir(e.target.value)}
                  placeholder="/ (project root)"
                  className="w-full h-9 rounded-md border border-white/[0.1] bg-black/40 px-3 font-mono text-[12px] text-[#EDEDF2] outline-none placeholder:text-[#4B4B55] focus:border-[#E8000D]/50"
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => { setShowDialog(false); setDialogName(""); setDialogDir("/"); }}
                className="h-9 px-4 rounded-md border border-white/[0.1] text-[12px] font-medium text-[#C9C9D1] hover:bg-white/[0.05]"
              >
                Cancel
              </button>
              <button
                onClick={createSession}
                disabled={creating || !dialogName.trim()}
                className="h-9 px-4 rounded-md bg-[#E8000D] text-[12px] font-semibold text-white hover:bg-[#FF2A33] disabled:opacity-50"
              >
                {creating ? <MimoxSpinner size={14} /> : "Create Session"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
