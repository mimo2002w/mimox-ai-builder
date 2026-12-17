import React from "react";

type LogoProps = {
  size?: number;
  variant?: "mark" | "horizontal" | "icon";
  className?: string;
};

export default function Logo({ size = 32, variant = "horizontal", className = "" }: LogoProps) {
  const mark = (
    <img
      src="/mimox-logo.jpg"
      alt="MIMOX BUILDER AI"
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`shrink-0 rounded-lg border border-[#FF0000]/35 bg-[#0B0B0D] object-cover shadow-[0_0_16px_-4px_rgba(255,0,0,0.45)] ${className}`}
    />
  );

  if (variant === "mark" || variant === "icon") return mark;

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {mark}
      <span className="font-bold tracking-tight text-gradient">
        MIMOX <span className="text-gradient-accent">BUILDER AI</span>
      </span>
    </div>
  );
}
