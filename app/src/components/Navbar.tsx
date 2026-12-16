"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import Logo from "@/components/Logo";
import {
  Layout,
  Globe,
  Terminal,
  Settings,
  Menu,
  X,
  User,
  Bell,
  Home,
  Play,
} from "lucide-react";

const navItems = [
  { href: "/dashboard", label: "Dashboard", icon: Layout },
  { href: "/projects", label: "Projects", icon: Globe },
  { href: "/workspace", label: "Workspaces", icon: Terminal },
  { href: "/settings", label: "Settings", icon: Settings },
];

export default function Navbar() {
  const pathname = usePathname();
  const isAuth = pathname === "/login" || pathname === "/register";

  return (
    <nav className="glass-nav fixed top-0 left-0 right-0 z-50 border-b border-[#232328]/50">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
        {/* Logo */}
        <Link
          href="/"
          className="flex items-center gap-2"
        >
          <Logo size={30} variant="mark" />
          {!isAuth && (
            <span className="text-xl font-bold tracking-tight text-gradient hidden sm:inline">
              MIMOX <span className="text-gradient-accent">BUILDER AI</span>
            </span>
          )}
        </Link>

        {/* Desktop Nav */}
        <div className="hidden md:flex items-center gap-8">
          {!isAuth ? (
            <>
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-all ${
                      active
                        ? "bg-[#FF0000]/10 text-[#FF0000] border border-[#FF0000]/20"
                        : "text-[#8A8A94] hover:text-white hover:bg-[#141417]/50"
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${active ? "text-[#FF0000]" : "text-[#5A5A62]"}`} />
                    {item.label}
                  </Link>
                );
              })}
              <div className="h-5 w-px bg-[#232328] mx-2" />
              <Link
                href="/login"
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-[#8A8A94] hover:text-white transition-colors"
              >
                <User className="w-4 h-4" /> Sign in
              </Link>
            </>
          ) : (
            <Link
              href="/"
              className="btn btn-ghost btn-sm px-4 py-2 text-sm flex items-center gap-2"
            >
              <Home className="w-4 h-4" /> Home
            </Link>
          )}
        </div>

        {/* Right actions */}
        <div className="hidden md:flex items-center gap-3">
          {!isAuth ? (
            <>
              <button className="btn btn-ghost btn-sm px-3 py-2 text-sm flex items-center gap-2">
                <Bell className="w-4 h-4" /> <span className="hidden sm:inline">Notifications</span>
              </button>
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#FF0000] to-[#8B0000] flex items-center justify-center text-xs font-bold text-white">
                U
              </div>
            </>
          ) : (
            <Link href="/" className="btn btn-primary btn-sm px-5 py-2.5 text-sm flex items-center gap-2">
              <Play className="w-4 h-4" /> Get Started
            </Link>
          )}
        </div>

        {/* Mobile menu toggle */}
        <button
          className="md:hidden p-2 text-[#8A8A94] hover:text-white rounded-lg hover:bg-[#141417]/50 transition-colors"
          aria-label="Toggle menu"
        >
          <Menu className="w-5 h-5" />
        </button>
      </div>
    </nav>
  );
}
