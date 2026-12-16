import React from "react";

type LogoProps = {
  size?: number;
  variant?: "mark" | "horizontal" | "icon";
  className?: string;
};

export default function Logo({ size = 32, variant = "horizontal", className = "" }: LogoProps) {
  const mark = (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
      <defs>
        <linearGradient id="mimox-grad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FF0000" />
          <stop offset="1" stopColor="#8B0000" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="12" fill="#0B0B0D" stroke="#FF0000" strokeWidth="2" />
      <path d="M14 46 V18 L24 34 L32 22 L40 34 L50 18 V46" stroke="url(#mimox-grad)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <circle cx="32" cy="14" r="3" fill="#FF0000" />
      <circle cx="14" cy="46" r="2" fill="#FF0000" />
      <circle cx="50" cy="46" r="2" fill="#FF0000" />
      <path d="M20 52 H44" stroke="#232328" strokeWidth="1.5" />
    </svg>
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
