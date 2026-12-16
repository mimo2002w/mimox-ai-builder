"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import Logo from "@/components/Logo";
import UserAvatar from "@/components/UserAvatar";
import { displayName, type SessionUser } from "@/lib/auth-client";
import {
  LayoutDashboard,
  FolderGit2,
  TerminalSquare,
  Settings,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Plus,
  LogOut,
  ExternalLink,
  X,
} from "lucide-react";

export const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/projects", label: "Projects", icon: FolderGit2 },
  { href: "/workspace", label: "Workspaces", icon: TerminalSquare },
  { href: "/settings", label: "Settings", icon: Settings },
];

interface SidebarProps {
  user: SessionUser | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onLogout: () => void;
}

function isActive(pathname: string, href: string) {
  if (href === "/dashboard") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function SidebarContent({
  user,
  collapsed,
  onToggleCollapse,
  onNavigate,
  onLogout,
  mobile = false,
}: {
  user: SessionUser | null;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onNavigate?: () => void;
  onLogout: () => void;
  mobile?: boolean;
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpen]);

  const showLabels = !collapsed || mobile;

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Brand */}
      <div
        className={`h-16 flex items-center gap-2.5 border-b border-[#232328]/70 shrink-0 ${
          collapsed && !mobile ? "justify-center px-2" : "px-4"
        }`}
      >
        <Link
          href="/dashboard"
          onClick={onNavigate}
          className="flex items-center gap-2.5 min-w-0 group"
          aria-label="MIMOX BUILDER AI — Dashboard"
        >
          <span className="transition-transform duration-300 group-hover:scale-105">
            <Logo size={30} variant="mark" />
          </span>
          {showLabels && (
            <span className="text-[15px] font-bold tracking-tight whitespace-nowrap">
              MIMOX <span className="text-gradient-accent">BUILDER AI</span>
            </span>
          )}
        </Link>
        {!collapsed && !mobile && (
          <button
            onClick={onToggleCollapse}
            className="ml-auto p-1.5 rounded-lg text-[#8A8A94] hover:text-white hover:bg-[#141417] transition-colors shrink-0"
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}
        {mobile && (
          <button
            onClick={onNavigate}
            className="ml-auto p-2 rounded-lg text-[#8A8A94] hover:text-white hover:bg-[#141417] transition-colors shrink-0"
            aria-label="Close menu"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Primary action */}
      <div className={`px-3 pt-4 shrink-0 ${collapsed && !mobile ? "px-2" : ""}`}>
        {showLabels ? (
          <Link
            href="/projects/create"
            onClick={onNavigate}
            className="btn btn-primary w-full py-2.5 text-sm flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" /> New Project
          </Link>
        ) : (
          <div className="relative group/tooltip">
            <Link
              href="/projects/create"
              className="btn btn-primary w-full aspect-square flex items-center justify-center"
              aria-label="New Project"
            >
              <Plus className="w-5 h-5" />
            </Link>
            <span className="sidebar-tooltip">New Project</span>
          </div>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto scrollbar-thin min-h-0" aria-label="Primary">
        {(!collapsed || mobile) && (
          <p className="px-3 pb-2 text-[11px] font-semibold text-[#5A5A62] uppercase tracking-[0.12em]">
            Workspace
          </p>
        )}
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(pathname, item.href);
          return (
            <div key={item.href} className="relative group/tooltip">
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={`relative flex items-center rounded-lg text-sm font-medium transition-all duration-200 ${
                  collapsed && !mobile ? "justify-center px-2 py-2.5" : "gap-3 px-3 py-2.5"
                } ${
                  active
                    ? "bg-[#FF0000]/10 text-white"
                    : "text-[#A1A1AA] hover:text-white hover:bg-[#141417]"
                }`}
              >
                <span
                  className={`absolute left-0 top-1/2 -translate-y-1/2 w-[3px] rounded-full bg-[#FF0000] transition-all duration-300 ${
                    active ? "h-5 opacity-100" : "h-0 opacity-0"
                  } ${collapsed && !mobile ? "-ml-2" : ""}`}
                />
                <Icon
                  className={`w-5 h-5 shrink-0 transition-colors ${
                    active ? "text-[#FF0000]" : "text-[#8A8A94] group-hover/tooltip:text-white"
                  }`}
                />
                {showLabels && <span className="truncate">{item.label}</span>}
                {active && showLabels && (
                  <span className="ml-auto w-1.5 h-1.5 rounded-full bg-[#FF0000] shrink-0" />
                )}
              </Link>
              {collapsed && !mobile && <span className="sidebar-tooltip">{item.label}</span>}
            </div>
          );
        })}
      </nav>

      {/* Account */}
      <div className="p-3 border-t border-[#232328]/70 shrink-0 relative" ref={menuRef}>
        <AnimatePresence>
          {menuOpen && (
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.16 }}
              className="absolute bottom-full left-3 right-3 mb-2 rounded-xl border border-[#232328] bg-[#141417] shadow-[0_16px_40px_-12px_rgba(0,0,0,0.7)] p-2 z-50 origin-bottom"
              role="menu"
            >
              <div className="px-3 py-2 border-b border-[#232328]/70 mb-1.5">
                <p className="text-sm font-semibold text-white truncate">{displayName(user)}</p>
                <p className="text-xs text-[#8A8A94] truncate">{user?.email}</p>
              </div>
              <Link
                href="/settings"
                onClick={() => { setMenuOpen(false); onNavigate?.(); }}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-[#E0E0E5] hover:bg-[#1A1A1F] hover:text-white transition-colors"
                role="menuitem"
              >
                <Settings className="w-4 h-4 text-[#8A8A94]" /> Account settings
              </Link>
              <Link
                href="/"
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-[#E0E0E5] hover:bg-[#1A1A1F] hover:text-white transition-colors"
                role="menuitem"
              >
                <ExternalLink className="w-4 h-4 text-[#8A8A94]" /> View public site
              </Link>
              <button
                onClick={() => { setMenuOpen(false); onLogout(); }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-[#FF0000] hover:bg-[#FF0000]/10 transition-colors"
                role="menuitem"
              >
                <LogOut className="w-4 h-4" /> Sign out
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {showLabels ? (
          <button
            onClick={() => setMenuOpen((v) => !v)}
            className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-[#141417] transition-colors text-left"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <UserAvatar user={user} size="sm" />
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-medium text-white truncate">{displayName(user)}</span>
              <span className="block text-xs text-[#8A8A94] truncate">{user?.email ?? "Signed in"}</span>
            </span>
            <ChevronUp className={`w-4 h-4 text-[#5A5A62] transition-transform duration-200 ${menuOpen ? "rotate-180" : ""}`} />
          </button>
        ) : (
          <div className="relative group/tooltip flex justify-center">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="rounded-full transition-transform hover:scale-105"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Account menu"
              title={displayName(user)}
            >
              <UserAvatar user={user} />
            </button>
            <span className="sidebar-tooltip">{displayName(user)}</span>
          </div>
        )}

        {/* Expand affordance when collapsed (desktop) */}
        {collapsed && !mobile && (
          <button
            onClick={onToggleCollapse}
            className="mt-3 w-full flex items-center justify-center p-2 rounded-lg text-[#8A8A94] hover:text-white hover:bg-[#141417] transition-colors"
            aria-label="Expand sidebar"
            title="Expand sidebar"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}

export default function Sidebar({
  user,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  onLogout,
}: SidebarProps) {
  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 hidden md:block border-r border-[#232328]/70 bg-[#0B0B0D]/95 backdrop-blur-md transition-[width] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] ${
          collapsed ? "w-[72px]" : "w-64"
        }`}
        aria-label="Sidebar"
      >
        <SidebarContent
          user={user}
          collapsed={collapsed}
          onToggleCollapse={onToggleCollapse}
          onLogout={onLogout}
        />
      </aside>

      {/* Mobile drawer + overlay */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={onCloseMobile}
              className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm md:hidden"
              aria-hidden="true"
            />
            <motion.aside
              initial={{ x: -300 }}
              animate={{ x: 0 }}
              exit={{ x: -300 }}
              transition={{ type: "spring", stiffness: 380, damping: 36 }}
              className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] md:hidden border-r border-[#232328] bg-[#0B0B0D] shadow-[24px_0_60px_-20px_rgba(0,0,0,0.8)]"
              aria-label="Mobile navigation"
            >
              <SidebarContent
                user={user}
                collapsed={false}
                mobile
                onToggleCollapse={onToggleCollapse}
                onNavigate={onCloseMobile}
                onLogout={() => { onCloseMobile(); onLogout(); }}
              />
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
