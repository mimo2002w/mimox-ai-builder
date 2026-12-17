"use client";

import Logo from "@/components/Logo";
import { MimoxSpinner, MimoxWorkingBars } from "@/components/LoadingIndicator";

interface AgentWorkingIndicatorProps {
  /** Current real operation label (latest running activity), when known. */
  label?: string;
}

/**
 * MIMOX Agent working indicator: the logo mark held inside a calm
 * ROG-red spinner arc, a live activity label, and quiet equalizer bars.
 * Shown only while a run is actually in progress.
 */
export default function AgentWorkingIndicator({ label }: AgentWorkingIndicatorProps) {
  return (
    <div className="flex items-center gap-2.5 px-3.5 py-2.5" role="status" aria-live="polite" aria-label="MIMOX AI Agent is working">
      <div className="relative grid h-8 w-8 shrink-0 place-items-center" aria-hidden="true">
        <MimoxSpinner size={30} className="absolute inset-0 m-auto" />
        <Logo size={17} variant="mark" />
      </div>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="flex items-center gap-2 text-[11.5px] font-semibold text-[#EDEDF2]">
          MIMOX is working
          <MimoxWorkingBars />
        </p>
        <p className="mt-0.5 truncate text-[10.5px] text-[#62626B]" title={label}>
          {label || "Running with Mimo Code Engine"}
        </p>
      </div>
    </div>
  );
}
