"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import Logo from "@/components/Logo";
import GoogleIcon from "@/components/GoogleIcon";
import UserAvatar from "@/components/UserAvatar";
import { fetchSessionUser, type SessionUser } from "@/lib/auth-client";
import { ArrowRight, Menu, X } from "lucide-react";

const NAV_ITEMS = [
  { href: "/#features", label: "Features" },
  { href: "/#showcase", label: "Platform" },
  { href: "/#how-it-works", label: "How It Works" },
  { href: "/#pricing", label: "Pricing" },
];

export default function PublicNavbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [user, setUser] = useState<SessionUser | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchSessionUser().then((me) => { if (!cancelled) setUser(me); });
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { cancelled = true; window.removeEventListener("scroll", onScroll); };
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileOpen]);

  return (
    <nav
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
        scrolled
          ? "bg-[#0B0B0D]/85 backdrop-blur-2xl border-b border-white/[0.08] shadow-[0_16px_48px_-16px_rgba(0,0,0,0.9)]"
          : "bg-[#0B0B0D]/55 backdrop-blur-xl border-b border-white/[0.05]"
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2.5 shrink-0 group" aria-label="MIMOX BUILDER AI home">
          <span className="transition-transform duration-300 group-hover:scale-105 group-hover:rotate-1">
            <Logo size={32} variant="mark" />
          </span>
          <span className="text-[17px] font-extrabold tracking-tight hidden sm:inline">
            MIMOX <span className="text-gradient-accent">BUILDER AI</span>
          </span>
        </Link>

        <div className="hidden lg:flex items-center gap-1 rounded-full border border-white/[0.07] bg-[#141417]/70 px-1.5 py-1 backdrop-blur-md">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="relative px-4 py-1.5 rounded-full text-[13.5px] font-medium text-[#A1A1AA] transition-all duration-200 hover:text-white hover:bg-white/[0.07]"
            >
              {item.label}
            </Link>
          ))}
        </div>

        <div className="hidden md:flex items-center gap-2.5 shrink-0">
          {user ? (
            <>
              <span className="hidden xl:block text-sm text-[#8A8A94] max-w-[160px] truncate">{user.email}</span>
              <Link href="/dashboard" aria-label="Open dashboard">
                <UserAvatar user={user} size="sm" className="ring-2 ring-[#FF0000]/40 transition-transform hover:scale-105" />
              </Link>
              <Link href="/dashboard" className="btn btn-primary btn-sm px-4 py-2.5 flex items-center gap-2 rounded-full shadow-[0_6px_20px_-6px_rgba(255,0,0,0.6)] hover:scale-[1.02] transition-transform">
                Open Dashboard <ArrowRight className="w-4 h-4" />
              </Link>
            </>
          ) : (
            <>
              <Link href="/login" className="px-3.5 py-2 rounded-full text-sm font-medium text-[#A1A1AA] hover:text-white hover:bg-white/[0.06] transition-all">
                Sign In
              </Link>
              <a
                href="/api/auth/google"
                className="px-4 py-2 rounded-full border border-white/[0.1] bg-[#141417]/70 text-sm font-medium text-[#E0E0E5] hover:border-[#FF0000]/50 hover:bg-[#141417] hover:text-white transition-all flex items-center gap-2"
              >
                <GoogleIcon className="w-4 h-4" /> Sign in with Google
              </a>
              <Link href="/register" className="px-5 py-2 rounded-full bg-gradient-to-r from-[#FF0000] to-[#FF2A33] text-sm font-semibold text-white shadow-[0_8px_24px_-6px_rgba(255,0,0,0.65)] hover:brightness-110 hover:scale-[1.02] transition-all flex items-center gap-1.5">
                Get Started <ArrowRight className="w-4 h-4" />
              </Link>
            </>
          )}
        </div>

        <button
          className="lg:hidden p-2 -mr-1 text-[#A1A1AA] hover:text-white rounded-lg hover:bg-[#141417] transition-colors"
          aria-label={mobileOpen ? "Close menu" : "Open menu"}
          aria-expanded={mobileOpen}
          onClick={() => setMobileOpen((v) => !v)}
        >
          {mobileOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
        </button>
      </div>

      {/* Mobile menu */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25, ease: "easeInOut" }}
            className="lg:hidden overflow-hidden border-t border-[#232328]/70 bg-[#0B0B0D]/98 backdrop-blur-xl"
          >
            <div className="px-4 py-4 space-y-1">
              {NAV_ITEMS.map((item, i) => (
                <motion.div
                  key={item.href}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.05 * i }}
                >
                  <Link
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className="block px-3 py-3 rounded-xl text-[15px] font-medium text-[#E0E0E5] hover:bg-[#141417] hover:text-white transition-colors"
                  >
                    {item.label}
                  </Link>
                </motion.div>
              ))}
              <div className="pt-3 mt-2 border-t border-[#232328]/70 space-y-2.5">
                {user ? (
                  <Link
                    href="/dashboard"
                    onClick={() => setMobileOpen(false)}
                    className="btn btn-primary w-full py-3.5 flex items-center justify-center gap-2"
                  >
                    Open Dashboard <ArrowRight className="w-4 h-4" />
                  </Link>
                ) : (
                  <>
                    <a
                      href="/api/auth/google"
                      onClick={() => setMobileOpen(false)}
                      className="btn btn-outline w-full py-3.5 flex items-center justify-center gap-2.5"
                    >
                      <GoogleIcon className="w-5 h-5" /> Sign in with Google
                    </a>
                    <div className="grid grid-cols-2 gap-2.5">
                      <Link
                        href="/login"
                        onClick={() => setMobileOpen(false)}
                        className="btn btn-ghost py-3.5 flex items-center justify-center"
                      >
                        Sign In
                      </Link>
                      <Link
                        href="/register"
                        onClick={() => setMobileOpen(false)}
                        className="btn btn-primary py-3.5 flex items-center justify-center gap-2"
                      >
                        Get Started <ArrowRight className="w-4 h-4" />
                      </Link>
                    </div>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </nav>
  );
}
