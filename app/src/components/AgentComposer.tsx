"use client";

import { useEffect, useRef } from "react";
import { ArrowUp, FileCode2, Square } from "lucide-react";

interface AgentComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  running: boolean;
  /** Active editor file, shown as a real context chip when present. */
  activeFile?: string | null;
  placeholder?: string;
}

/**
 * Compact agent message composer: auto-growing textarea (Enter sends,
 * Shift+Enter inserts a line), active-file context chip, an icon send
 * button when idle and a Stop button while the agent runs.
 */
export default function AgentComposer({
  value,
  onChange,
  onSubmit,
  onStop,
  running,
  activeFile,
  placeholder = "Message MIMOX AI Agent…",
}: AgentComposerProps) {
  const taRef = useRef<HTMLTextAreaElement>(null);

  // Auto-grow up to a comfortable cap, then scroll internally.
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 132)}px`;
  }, [value]);

  const canSend = value.trim().length > 0 && !running;

  return (
    <form
      className="shrink-0 border-t border-white/[0.06] bg-[#0D0D10] px-3 pb-2.5 pt-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSubmit();
      }}
    >
      <div className="rounded-[10px] border border-white/[0.09] bg-[#101014] transition-colors focus-within:border-[#E8000D]/55 focus-within:shadow-[0_0_0_3px_rgba(232,0,13,0.12)]">
        {activeFile && (
          <div className="flex items-center gap-1.5 px-2.5 pt-2">
            <span
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-[3px] font-mono text-[10px] text-[#9A9AA3]"
              title={`Context: ${activeFile}`}
            >
              <FileCode2 className="h-3 w-3 shrink-0 text-[#FF6B73]" aria-hidden="true" />
              <span className="truncate">{activeFile.split("/").pop()}</span>
            </span>
          </div>
        )}
        <textarea
          ref={taRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (canSend) onSubmit();
            }
          }}
          placeholder={placeholder}
          rows={1}
          aria-label="Message MIMOX AI Agent"
          className="mimox-scroll max-h-[132px] w-full resize-none bg-transparent px-3 pb-1 pt-2 text-[12.5px] leading-relaxed text-[#EDEDF2] outline-none selection:bg-[#E8000D]/40 placeholder:text-[#4B4B55]"
        />
        <div className="flex items-center gap-2 px-2.5 pb-2">
          <span className="hidden items-center gap-1 text-[10px] text-[#4B4B55] sm:inline-flex">
            <span className="mimox-kbd">Enter</span> send
            <span className="mimox-kbd">Shift+Enter</span> new line
          </span>
          <span className="ml-auto inline-flex items-center gap-2">
            {running ? (
              <button
                type="button"
                onClick={onStop}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-[#E8000D]/45 bg-[#E8000D]/10 px-2.5 text-[11.5px] font-semibold text-[#FF6B73] transition-colors hover:bg-[#E8000D]/20"
                aria-label="Stop MIMOX AI Agent"
              >
                <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" /> Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSend}
                className="grid h-7 w-7 place-items-center rounded-lg bg-[#E8000D] text-white shadow-[0_4px_14px_-4px_rgba(232,0,13,0.7)] transition-all hover:bg-[#FF2A33] disabled:cursor-not-allowed disabled:bg-white/[0.07] disabled:text-[#4B4B55] disabled:shadow-none"
                aria-label="Send message"
                title="Send (Enter)"
              >
                <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </span>
        </div>
      </div>
    </form>
  );
}
