"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Play,
  RefreshCw,
  RotateCw,
  Square,
  X,
} from "lucide-react";
import { MimoxSpinner } from "@/components/LoadingIndicator";

export interface PreviewView {
  status: "stopped" | "starting" | "running" | "error";
  mode: "static" | "dev-server" | null;
  url: string | null;
  port: number | null;
  error: string | null;
  logs: string[];
  script: string | null;
  framework: string | null;
  startedAt: string | null;
}

interface PreviewPanelProps {
  projectId: string;
  /** Increment to reload the preview iframe (fired after file changes). */
  reloadSignal: number;
  /** When the agent is running, show a subtle live-development badge. */
  agentWorking?: boolean;
  onClose?: () => void;
}

export default function PreviewPanel({ projectId, reloadSignal, agentWorking = false, onClose }: PreviewPanelProps) {
  const [view, setView] = useState<PreviewView | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const startedRef = useRef(false);

  const call = useCallback(
    async (action: "start" | "stop" | "status" | "restart") => {
      setBusy(true);
      setActionError(null);
      try {
        const res = await fetch(`/api/projects/${projectId}/preview`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(data?.error || `Preview request failed (${res.status})`);
        }
        const next: PreviewView = data.data;
        setView(next);
        if (next.status === "running") setFrameKey((k) => k + 1);
        return next;
      } catch (e) {
        setActionError(e instanceof Error ? e.message : "Preview request failed. Please try again.");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [projectId]
  );

  // Auto-start when the panel is opened (backend dedupes concurrent starts).
  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void call("start");
  }, [call]);

  // File-change reloads: reloadSignal is part of the iframe key below, so
  // every increment remounts the iframe without an effect.

  const statusLabel =
    view?.status === "running"
      ? view.mode === "static"
        ? "Static preview"
        : `Dev server${view.framework ? ` Â· ${view.framework}` : ""}${view.port ? ` Â· :${view.port}` : ""}`
      : view?.status === "starting" || busy
        ? "Startingâ€¦"
        : view?.status === "error"
          ? "Preview failed"
          : "Preview stopped";

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col bg-[#0B0B0D]" aria-label="Project preview">
      <div className="flex h-9 items-center gap-2 border-b border-white/[0.06] bg-[#0D0D10] px-3">
        <span
          className={`h-[7px] w-[7px] shrink-0 rounded-full ${
            view?.status === "running" ? "bg-[#1FCB7A]" : view?.status === "error" ? "bg-[#FF3B30]" : view?.status === "starting" || busy ? "mimox-pulse-dot bg-[#E8000D]" : "bg-[#4B4B55]"
          }`}
        />
        <span className="truncate text-[11.5px] font-medium text-[#C9C9D1]">{statusLabel}</span>
        {agentWorking && (
          <span className="hidden shrink-0 items-center gap-1.5 rounded-full border border-[#E8A90C]/25 bg-[#E8A90C]/[0.08] px-2 py-px text-[10px] font-medium text-[#E8A90C] min-[1400px]:inline-flex" role="status">
            <span className="h-1 w-1 animate-pulse rounded-full bg-[#E8A90C]" />
            Agent working â€” preview auto-refreshes
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {view?.status === "running" && (
            <>
              <button
                onClick={() => setFrameKey((k) => k + 1)}
                className="rounded-md p-1.5 text-[#8A8A94] transition-colors hover:bg-[#1A1A1F] hover:text-white"
                title="Refresh preview"
                aria-label="Refresh preview"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => void call("restart")}
                disabled={busy}
                className="rounded-md p-1.5 text-[#8A8A94] transition-colors hover:bg-[#1A1A1F] hover:text-white disabled:opacity-50"
                title="Restart preview"
                aria-label="Restart preview"
              >
                <RotateCw className="h-3.5 w-3.5" />
              </button>
              {view.url && (
                <a
                  href={view.url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-md p-1.5 text-[#8A8A94] transition-colors hover:bg-[#1A1A1F] hover:text-white"
                  title="Open preview in new tab"
                  aria-label="Open preview in new tab"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                onClick={() => void call("stop")}
                disabled={busy}
                className="rounded-md p-1.5 text-[#8A8A94] transition-colors hover:bg-[#E8000D]/15 hover:text-[#FF6B73] disabled:opacity-50"
                title="Stop preview"
                aria-label="Stop preview"
              >
                <Square className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {onClose && (
            <button
              onClick={onClose}
              className="rounded-md p-1.5 text-[#8A8A94] transition-colors hover:bg-[#1A1A1F] hover:text-white"
              title="Close preview"
              aria-label="Close preview"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {actionError && (
        <div className="border-b border-[#E8000D]/30 bg-[#E8000D]/10 px-3 py-2 text-xs text-[#FF8888]">{actionError}</div>
      )}

      <div className="relative min-h-0 flex-1 bg-white">
        {view?.status === "running" && view.url ? (
          <iframe
            key={`${frameKey}:${reloadSignal}`}
            src={view.url}
            title="Project preview"
            className="absolute inset-0 h-full w-full border-0 bg-white"
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
          />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0B0B0D] p-6 text-center">
            {view?.status === "starting" || busy ? (
              <>
                <MimoxSpinner size={26} label="Starting preview" />
                <p className="text-[12.5px] font-medium text-[#C9C9D1]">Starting previewâ€¦</p>
                <p className="max-w-md text-[11px] leading-relaxed text-[#62626B]">
                  {view?.mode === "dev-server"
                    ? "Installing dependencies if needed, then launching the project dev server on a free port."
                    : "Preparing your project files."}
                </p>
                <div className="mt-1 flex w-full max-w-[300px] flex-col gap-1.5" aria-hidden="true">
                  <div className="mimox-skeleton h-2.5 w-full" />
                  <div className="mimox-skeleton h-2.5 w-4/5" />
                  <div className="mimox-skeleton h-2.5 w-3/5" />
                </div>
              </>
            ) : view?.status === "error" ? (
              <>
                <AlertTriangle className="h-6 w-6 text-[#E8A90C]" />
                <p className="max-w-md text-sm font-medium text-[#FF8888]">{view.error || "The project could not be previewed."}</p>
                <button
                  onClick={() => void call("restart")}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r bg-[#E8000D] px-3 py-1.5 text-xs font-medium text-white transition hover:brightness-110 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" /> Retry preview
                </button>
              </>
            ) : (
              <>
                <p className="text-sm text-[#A1A1AA]">Preview is not running.</p>
                <button
                  onClick={() => void call("start")}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r bg-[#E8000D] px-3 py-1.5 text-xs font-medium text-white transition hover:brightness-110 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" /> Start preview
                </button>
              </>
            )}
            {view && view.logs.length > 0 && (
              <details className="w-full max-w-lg text-left">
                <summary className="cursor-pointer text-[11px] text-[#62626B] hover:text-[#A1A1AA]">Server logs</summary>
                <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-[#1E1E23] bg-black/40 p-2 font-mono text-[10px] leading-relaxed text-[#8A8A94]">
                  {view.logs.join("\n")}
                </pre>
              </details>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
