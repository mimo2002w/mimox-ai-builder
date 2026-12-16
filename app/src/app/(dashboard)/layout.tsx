"use client";

import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import Sidebar, { NAV_ITEMS } from "@/components/Sidebar";
import UserAvatar from "@/components/UserAvatar";
import Logo from "@/components/Logo";
import { displayName, fetchSessionUser, logout as logoutRequest, type SessionUser } from "@/lib/auth-client";
import { Bell, ChevronDown, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Plus, Settings } from "lucide-react";

const COLLAPSE_KEY = "mimox-sidebar-collapsed";

function pageTitle(pathname: string) {
  if (pathname.startsWith("/projects/create")) return "Create Project";
  if (pathname.startsWith("/workspace/")) return "Workspace";
  const match = NAV_ITEMS.find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
  return match?.label ?? "Dashboard";
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLDivElement>(null);

  // Restore persisted sidebar preference (external storage sync), then load the session user.
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing from localStorage after mount
      setCollapsed(window.localStorage.getItem(COLLAPSE_KEY) === "1");
    } catch {}
    let cancelled = false;
    (async () => {
      const me = await fetchSessionUser();
      if (cancelled) return;
      if (!me) {
        router.replace("/login");
        return;
      }
      setUser(me);
      setLoadingUser(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Close mobile drawer on navigation (React "adjust state during render" pattern).
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    setMobileOpen(false);
  }
  useEffect(() => {
    document.body.style.overflow = mobileOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [mobileOpen]);

  // Close dropdowns on outside click / Escape.
  useEffect(() => {
    const onPointer = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) setUserMenuOpen(false);
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setBellOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setUserMenuOpen(false); setBellOpen(false); setMobileOpen(false); }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const toggleCollapse = useCallback(() => {
    setCollapsed((v) => {
      const next = !v;
      try { window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0"); } catch {}
      return next;
    });
  }, []);

  const handleLogout = useCallback(async () => {
    await logoutRequest();
    setUser(null);
    router.push("/");
    router.refresh();
  }, [router]);

  if (loadingUser) {
    return (
      <div className="flex min-h-screen bg-[#0B0B0D]" aria-busy="true" aria-label="Loading dashboard">
        <div className="hidden md:flex flex-col w-64 border-r border-[#232328]/70 p-4 gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <Logo size={30} variant="mark" />
            <div className="skeleton h-4 w-32" />
          </div>
          <div className="skeleton h-10 w-full" />
          <div className="space-y-2 mt-2">
            {[...Array(4)].map((_, i) => <div key={i} className="skeleton h-10 w-full" />)}
          </div>
          <div className="mt-auto flex items-center gap-3">
            <div className="skeleton w-10 h-10 rounded-full" />
            <div className="space-y-2 flex-1"><div className="skeleton h-3 w-24" /><div className="skeleton h-3 w-32" /></div>
          </div>
        </div>
        <div className="flex-1 p-8 space-y-6">
          <div className="skeleton h-8 w-56" />
          <div className="grid md:grid-cols-3 gap-6">
            {[...Array(3)].map((_, i) => <div key={i} className="skeleton h-32 w-full" />)}
          </div>
          <div className="skeleton h-64 w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0B0D]">
      <Sidebar
        user={user}
        collapsed={collapsed}
        onToggleCollapse={toggleCollapse}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        onLogout={handleLogout}
      />

      <div className={`flex flex-col min-h-screen transition-[padding] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${collapsed ? "md:pl-[72px]" : "md:pl-64"}`}>
        {/* Topbar */}
        <header className="sticky top-0 z-30 h-16 border-b border-[#232328]/70 bg-[#0B0B0D]/85 backdrop-blur-md flex items-center gap-2 px-4 sm:px-6">
          <button
            onClick={() => setMobileOpen(true)}
            className="md:hidden p-2 -ml-1 rounded-lg text-[#A1A1AA] hover:text-white hover:bg-[#141417] transition-colors"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            onClick={toggleCollapse}
            className="hidden md:flex p-2 rounded-lg text-[#8A8A94] hover:text-white hover:bg-[#141417] transition-colors"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen className="w-5 h-5" /> : <PanelLeftClose className="w-5 h-5" />}
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <span className="md:hidden"><Logo size={24} variant="mark" /></span>
            <h1 className="text-sm font-semibold text-[#E0E0E5] truncate">{pageTitle(pathname)}</h1>
            <span className="hidden lg:inline text-xs text-[#5A5A62] font-mono truncate">{pathname}</span>
          </div>

          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <Link
              href="/projects/create"
              className="hidden sm:inline-flex btn btn-primary btn-sm px-4 py-2 items-center gap-2"
            >
              <Plus className="w-4 h-4" /> New Project
            </Link>

            {/* Notifications */}
            <div className="relative" ref={bellRef}>
              <button
                onClick={() => { setBellOpen((v) => !v); setUserMenuOpen(false); }}
                className="relative p-2.5 rounded-lg border border-transparent text-[#8A8A94] hover:text-white hover:bg-[#141417] hover:border-[#232328] transition-colors"
                aria-label="Notifications"
                aria-expanded={bellOpen}
              >
                <Bell className="w-5 h-5" />
                <span className="absolute top-2 right-2.5 w-1.5 h-1.5 rounded-full bg-[#FF0000]" />
              </button>
              <AnimatePresence>
                {bellOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16 }}
                    className="dropdown-panel right-0 w-72"
                    role="menu"
                  >
                    <p className="px-4 py-3 text-sm font-semibold text-white border-b border-[#232328]/70">Notifications</p>
                    <p className="px-4 py-4 text-sm text-[#8A8A94]">You&apos;re all caught up. No new notifications.</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* User menu */}
            <div className="relative" ref={userMenuRef}>
              <button
                onClick={() => { setUserMenuOpen((v) => !v); setBellOpen(false); }}
                className="flex items-center gap-2.5 pl-1 pr-2 py-1 rounded-full hover:bg-[#141417] border border-transparent hover:border-[#232328] transition-colors"
                aria-haspopup="menu"
                aria-expanded={userMenuOpen}
                aria-label="Account menu"
              >
                <UserAvatar user={user} size="sm" />
                <span className="hidden xl:block text-left leading-tight max-w-[140px]">
                  <span className="block text-sm font-medium text-white truncate">{displayName(user)}</span>
                  <span className="block text-[11px] text-[#8A8A94] truncate">{user?.email}</span>
                </span>
                <ChevronDown className={`w-4 h-4 text-[#8A8A94] transition-transform duration-200 ${userMenuOpen ? "rotate-180" : ""}`} />
              </button>
              <AnimatePresence>
                {userMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16 }}
                    className="dropdown-panel right-0 w-64"
                    role="menu"
                  >
                    <div className="px-4 py-3 border-b border-[#232328]/70">
                      <p className="text-sm font-semibold text-white truncate">{displayName(user)}</p>
                      <p className="text-xs text-[#8A8A94] truncate">{user?.email}</p>
                      <span className="inline-flex mt-2 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#FF0000]/10 border border-[#FF0000]/25 text-[#FF0000]">
                        {user?.role === "ADMIN" ? "Administrator" : "Developer"}
                      </span>
                    </div>
                    <div className="p-1.5">
                      <Link
                        href="/settings"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-[#E0E0E5] hover:bg-[#1A1A1F] hover:text-white transition-colors"
                        role="menuitem"
                      >
                        <Settings className="w-4 h-4 text-[#8A8A94]" /> Account settings
                      </Link>
                      <button
                        onClick={() => { setUserMenuOpen(false); handleLogout(); }}
                        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-[#FF0000] hover:bg-[#FF0000]/10 transition-colors"
                        role="menuitem"
                      >
                        <LogOut className="w-4 h-4" /> Sign out
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        {/* Page content with transition */}
        <AnimatePresence mode="wait" initial={false}>
          <motion.main
            key={pathname}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: "easeOut" }}
            className="flex-1 min-w-0"
          >
            {children}
          </motion.main>
        </AnimatePresence>
      </div>
    </div>
  );
}
