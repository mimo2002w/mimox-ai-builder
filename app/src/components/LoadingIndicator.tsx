import type { CSSProperties } from "react";

type SpinnerProps = {
  size?: number;
  className?: string;
  style?: CSSProperties;
  label?: string;
};

/** MIMOX loading spinner — one calm ROG-red arc. Replaces every generic spinner. */
export function MimoxSpinner({ size = 14, className = "", style, label }: SpinnerProps) {
  return (
    <span
      className={`mimox-spinner ${className}`}
      style={{ width: size, height: size, ...style }}
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}

type PulseDotProps = {
  tone?: "red" | "green" | "amber" | "muted";
  className?: string;
  title?: string;
};

/** Small status dot. `pulse` ring only while a state is genuinely live. */
export function MimoxPulseDot({ tone = "red", className = "", title }: PulseDotProps) {
  const color =
    tone === "green" ? "bg-[#1FCB7A]" : tone === "amber" ? "bg-[#E8A90C]" : tone === "muted" ? "bg-[#62626B]" : "bg-[#E8000D]";
  return <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${color} mimox-pulse-dot ${className}`} title={title} aria-hidden="true" />;
}

/** Quiet equalizer bars for "agent is working" — respects reduced-motion via CSS. */
export function MimoxWorkingBars({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-[3px] ${className}`} aria-hidden="true">
      <span className="mimox-eq-bar" />
      <span className="mimox-eq-bar" style={{ animationDelay: "0.18s" }} />
      <span className="mimox-eq-bar" style={{ animationDelay: "0.36s" }} />
    </span>
  );
}

export default MimoxSpinner;
