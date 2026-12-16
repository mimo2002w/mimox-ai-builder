"use client";

import { PanelRightClose, Plus, Volume2, VolumeX, Zap } from "lucide-react";
import Logo from "@/components/Logo";
import { MimoxPulseDot } from "@/components/LoadingIndicator";

interface MimoxAiAgentHeaderProps {
  running?: boolean;
  soundOn?: boolean;
  onToggleSound?: () => void;
  onNewChat?: () => void;
  onClose?: () => void;
  className?: string;
}

/**
 * MIMOX AI Agent identity header — compact bar: logo mark with live
 * engine dot, 14px title, Kilo Code Engine lockup, a real run-state
 * pill, and small actions (sound, new chat, close).
 */
export default function MimoxAiAgentHeader({
  running = false,
  soundOn,
  onToggleSound,
  onNewChat,
  onClose,
  className = "",
}: MimoxAiAgentHeaderProps) {
  return (
    <header
      className={`relative shrink-0 border-b border-white/[0.06] bg-[#0D0D10] ${className}`}
      aria-label="MIMOX AI Agent"
    >
      <span className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#E8000D]/60 to-transparent" aria-hidden="true" />

      <div className="flex items-center gap-2 px-3 pb-2 pt-2.5">
        <div className="relative shrink-0">
          <Logo size={26} variant="mark" />
          <span
            className={`absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full border-2 border-[#0D0D10] ${
              running ? "mimox-pulse-dot bg-[#E8000D]" : "bg-[#1FCB7A]"
            }`}
            aria-hidden="true"
          />
        </div>

        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-[14px] font-bold tracking-tight text-white">
            MIMOX <span className="text-gradient-accent">AI Agent</span>
          </p>
          <p className="flex items-center gap-1 truncate text-[10px] text-[#8A8A94]">
            <Zap className="h-2.5 w-2.5 shrink-0 text-[#E8000D]" aria-hidden="true" />
            <span className="truncate">
              Powered by <span className="font-semibold text-[#C9C9D1]">Kilo Code Engine</span>
            </span>
          </p>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-[3px] font-mono text-[9px] font-bold uppercase tracking-[0.08em] ${
            running
              ? "border-[#E8000D]/35 bg-[#E8000D]/10 text-[#FF6B73]"
              : "border-[#1FCB7A]/25 bg-[#1FCB7A]/[0.08] text-[#1FCB7A]"
          }`}
          role="status"
          aria-live="polite"
        >
          {running ? <MimoxPulseDot tone="red" /> : <MimoxPulseDot tone="green" />}
          {running ? "Working" : "Online"}
        </span>

        <div className="flex shrink-0 items-center gap-0.5">
          {onToggleSound && (
            <button
              type="button"
              onClick={onToggleSound}
              className="grid h-6 w-6 place-items-center rounded-md text-[#8A8A94] transition-colors hover:bg-white/5 hover:text-white"
              title={soundOn ? "Typing sound on" : "Typing sound off"}
              aria-label={soundOn ? "Mute typing sound" : "Unmute typing sound"}
              aria-pressed={soundOn}
            >
              {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            </button>
          )}
          {onNewChat && (
            <button
              type="button"
              onClick={onNewChat}
              className="grid h-6 w-6 place-items-center rounded-md text-[#8A8A94] transition-colors hover:bg-white/5 hover:text-white"
              title="New chat"
              aria-label="New chat"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="grid h-6 w-6 place-items-center rounded-md text-[#8A8A94] transition-colors hover:bg-white/5 hover:text-white"
              title="Close MIMOX AI Agent"
              aria-label="Close MIMOX AI Agent panel"
            >
              <PanelRightClose className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
