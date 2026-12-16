"use client";

import { useState } from "react";
import { initials, type SessionUser } from "@/lib/auth-client";

export default function UserAvatar({
  user,
  size = "md",
  className = "",
}: {
  user: SessionUser | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const [imgError, setImgError] = useState(false);
  const dims = size === "sm" ? "w-8 h-8 text-xs" : size === "lg" ? "w-12 h-12 text-base" : "w-10 h-10 text-sm";

  if (user?.image && !imgError) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={user.image}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${dims} rounded-full object-cover ring-1 ring-white/10 shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      className={`${dims} rounded-full bg-gradient-to-br from-[#FF0000] to-[#8B0000] flex items-center justify-center font-bold text-white ring-1 ring-white/10 shrink-0 ${className}`}
      aria-hidden="true"
    >
      {initials(user)}
    </div>
  );
}
