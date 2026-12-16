"use client";

import { useEffect, useRef } from "react";
import { Check, X } from "lucide-react";
import AgentActivityCards from "@/components/AgentActivityCards";
import AgentMarkdown from "@/components/AgentMarkdown";
import Logo from "@/components/Logo";
import { MimoxSpinner } from "@/components/LoadingIndicator";
import type { AgentActivityState } from "@/lib/agent-activity";
import type { AgentChatMessage } from "@/lib/agent-stream";

interface AgentConversationProps {
  messages: AgentChatMessage[];
  running: boolean;
  activity: AgentActivityState;
  /** Fills the composer with a suggestion (real input, user sends). */
  onSuggestion?: (text: string) => void;
  className?: string;
}

const SUGGESTIONS = [
  "Inspect this project and summarize its structure",
  "Run the project's checks and fix any failures",
  "Explain the active file",
];

/**
 * Shared agent conversation surface (Workspace + Studio):
 * compact user bubbles, full-width assistant Markdown, one-line tool
 * steps, done/error rows, then the live activity timeline + cards.
 * Auto-scrolls to the newest content while it changes.
 */
export default function AgentConversation({ messages, running, activity, onSuggestion, className = "" }: AgentConversationProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, running, activity]);

  const lastAssistantIdx = running
    ? messages.reduce((acc, m, i) => (m.role === "assistant" && m.kind === undefined ? i : acc), -1)
    : -1;

  return (
    <div ref={scrollRef} className={`mimox-scroll min-h-0 flex-1 overflow-y-auto px-3.5 py-3 ${className}`}>
      {messages.length === 0 ? (
        <div className="flex flex-col items-center px-2 pt-10 text-center">
          <span className="opacity-45">
            <Logo size={34} variant="mark" />
          </span>
          <p className="mt-3 max-w-[260px] text-[11.5px] leading-relaxed text-[#62626B]">
            Ask MIMOX to build, fix or explain code in this project. It works in the workspace files directly — every step streams below.
          </p>
          {onSuggestion && (
            <div className="mt-4 flex w-full max-w-[280px] flex-col gap-1.5">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSuggestion(s)}
                  className="rounded-lg border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5 text-left text-[11px] leading-snug text-[#9A9AA3] transition-colors hover:border-[#E8000D]/35 hover:bg-[#E8000D]/[0.06] hover:text-[#EDEDF2]"
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {messages.map((msg, i) => {
            if (msg.kind === "done") {
              return (
                <div key={i} className="mimox-enter flex items-center gap-1.5 pl-0.5 text-[11px] font-semibold text-[#1FCB7A]" role="status">
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{msg.content}</span>
                </div>
              );
            }
            if (msg.kind === "tool") {
              const isStopped = msg.toolStatus === undefined && /stop/i.test(msg.content);
              return (
                <div
                  key={i}
                  className={`flex items-center gap-2 pl-0.5 font-mono text-[11px] leading-snug ${msg.toolStatus === "running" ? "text-[#C9C9D1]" : msg.toolStatus === "error" || isStopped ? "text-[#FF8A80]" : "text-[#62626B]"}`}
                >
                  {msg.toolStatus === "running" ? (
                    <MimoxSpinner size={12} />
                  ) : msg.toolStatus === "error" ? (
                    <X className="h-3 w-3 shrink-0 text-[#FF3B30]" aria-hidden="true" />
                  ) : isStopped ? (
                    <X className="h-3 w-3 shrink-0 text-[#E8A90C]" aria-hidden="true" />
                  ) : (
                    <Check className="h-3 w-3 shrink-0 text-[#1FCB7A]" aria-hidden="true" />
                  )}
                  <span className="min-w-0 truncate" title={msg.content}>{msg.content}</span>
                </div>
              );
            }
            if (msg.role === "user") {
              return (
                <div key={i} className="mimox-enter flex justify-end">
                  <div className="max-w-[88%] whitespace-pre-wrap rounded-lg rounded-br-sm border border-white/[0.08] bg-[#1B1B21] px-2.5 py-[7px] text-[12.5px] leading-[1.5] text-[#EDEDF2]">
                    {msg.content}
                  </div>
                </div>
              );
            }
            const isError = msg.content.startsWith("Error:");
            return (
              <div key={i} className="mimox-enter flex gap-2">
                <span className="mt-0.5 shrink-0 opacity-80" aria-hidden="true">
                  <Logo size={18} variant="mark" />
                </span>
                <div className={`min-w-0 flex-1 rounded-lg px-2.5 py-[7px] ${isError ? "border border-[#E8000D]/25 bg-[#E8000D]/[0.07]" : "bg-white/[0.02]"}`}>
                  <div className={isError ? "[&_.mimox-md]:!text-[#FFB3B8]" : undefined}>
                    <AgentMarkdown content={msg.content} />
                  </div>
                  {i === lastAssistantIdx && <span className="mimox-caret" aria-hidden="true" />}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-3.5">
        <AgentActivityCards state={activity} />
      </div>
      <div className="h-1" />
    </div>
  );
}
