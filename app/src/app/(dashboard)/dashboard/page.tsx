"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Cpu,
  Terminal,
  Activity,
  ShieldCheck,
  Plus,
  Play,
  FileCode,
  Clock,
  ArrowRight,
  Layout,
  Globe,
  Trash2,
} from "lucide-react";

import { MimoxSpinner } from "@/components/LoadingIndicator";

export default function DashboardPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [userName, setUserName] = useState("Developer");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [stats, setStats] = useState([
    { label: "Active Projects", value: "0", icon: <Cpu className="w-5 h-5" />, color: "#FF0000" },
    { label: "Environments", value: "2", icon: <Terminal className="w-5 h-5" />, color: "#FF0000" },
    { label: "AI Tasks", value: "12", icon: <Activity className="w-5 h-5" />, color: "#FF0000" },
  ]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const meRes = await fetch("/api/auth/me");
        if (meRes.ok) {
          const me = await meRes.json();
          const u = me.data?.user;
          if (u && !cancelled) setUserName(u.name?.trim() || u.email?.split("@")[0] || "Developer");
        }
      } catch {}
      try {
        const res = await fetch("/api/projects");
        if (res.ok) {
          const data = await res.json();
          const ps = data.data.projects || [];
          setProjects(ps);
          setStats([
            { label: "Active Projects", value: String(ps.filter((p: any) => p.status === "RUNNING").length), icon: <Cpu className="w-5 h-5" />, color: "#FF0000" },
            { label: "Environments", value: String(ps.length), icon: <Terminal className="w-5 h-5" />, color: "#FF0000" },
            { label: "AI Tasks", value: String(ps.reduce((acc: number, p: any) => acc + (p._count?.aiActivities || 0), 0)), icon: <Activity className="w-5 h-5" />, color: "#FF0000" },
          ]);
        }
      } catch {}
      finally { if (!cancelled) setLoading(false); }
      return () => { cancelled = true; };
    })();
  }, []);

  const handleCreate = () => router.push("/projects/create");

  return (
    <div className="flex flex-col">
      <main className="flex-1 p-6">
        <div className="max-w-7xl mx-auto">
          <div className="mb-8 animate-fade-in-up">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="text-3xl font-bold tracking-tight">Welcome back, <span className="text-gradient-accent">{userName}</span></h2>
                <p className="text-[#8A8A94] text-sm mt-1">Here's what's happening in MIMOX BUILDER AI today.</p>
              </div>
              <button onClick={handleCreate} className="btn btn-primary btn-md px-6 py-3 text-sm flex items-center gap-2">
                <Plus className="w-4 h-4" /> New Project
              </button>
            </div>
          </div>

          {/* Stats */}
          <div className="grid md:grid-cols-3 gap-6 mb-8 animate-fade-in-up delay-100">
            {stats.map((s, i) => (
              <div key={i} className="card-modern p-6 relative overflow-hidden">
                <div className="absolute top-0 right-0 w-24 h-24 bg-gradient-to-bl from-[#FF0000]/10 to-transparent rounded-bl-full" />
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xs font-medium text-[#5A5A62] uppercase tracking-wider">{s.label}</span>
                  <div className="w-10 h-10 rounded-lg bg-[#FF0000]/10 flex items-center justify-center text-[#FF0000]">
                    {s.icon}
                  </div>
                </div>
                <div className="text-3xl font-bold text-gradient">{s.value}</div>
              </div>
            ))}
          </div>

          {/* Quick Actions */}
          <div className="mb-8 animate-fade-in-up delay-200">
            <h3 className="text-lg font-bold mb-6">Quick Actions</h3>
            <div className="grid md:grid-cols-3 gap-4">
              <Link href="/projects/create" className="card-modern p-6 hover:border-[#FF0000] transition-all cursor-pointer group">
                <div className="w-12 h-12 rounded-lg bg-[#FF0000]/10 flex items-center justify-center text-[#FF0000] mb-4 group-hover:scale-110 transition-transform">
                  <Plus className="w-6 h-6" />
                </div>
                <h4 className="font-semibold mb-2">Create Project</h4>
                <p className="text-sm text-[#8A8A94]">Start building with AI</p>
              </Link>
              <Link href="/projects" className="card-modern p-6 hover:border-[#FF0000] transition-all cursor-pointer group">
                <div className="w-12 h-12 rounded-lg bg-[#FF0000]/10 flex items-center justify-center text-[#FF0000] mb-4 group-hover:scale-110 transition-transform">
                  <Layout className="w-6 h-6" />
                </div>
                <h4 className="font-semibold mb-2">All Projects</h4>
                <p className="text-sm text-[#8A8A94]">Browse your workspaces</p>
              </Link>
              <button onClick={handleCreate} className="card-modern p-6 hover:border-[#FF0000] transition-all cursor-pointer group">
                <div className="w-12 h-12 rounded-lg bg-[#FF0000]/10 flex items-center justify-center text-[#FF0000] mb-4 group-hover:scale-110 transition-transform">
                  <Play className="w-6 h-6" />
                </div>
                <h4 className="font-semibold mb-2">AI Builder</h4>
                <p className="text-sm text-[#8A8A94]">Generate with Kilo Code</p>
              </button>
            </div>
          </div>

          {/* Recent Projects */}
          <div className="animate-fade-in-up delay-300">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-bold">Recent Projects</h3>
              <Link href="/projects" className="text-sm text-[#FF0000] hover:text-[#FF3333] underline-offset-4 hover:underline font-medium">
                View all <ArrowRight className="w-4 h-4 ml-1" />
              </Link>
            </div>

            {loading ? (
              <div className="h-64 flex items-center justify-center">
                <MimoxSpinner size={30} label="Loading dashboard" />
              </div>
            ) : projects.length === 0 ? (
              <div className="card-modern p-12 text-center">
                <div className="w-12 h-12 rounded-full bg-[#141417] flex items-center justify-center text-[#5A5A62] text-2xl mb-4">
                  <FileCode />
                </div>
                <h3 className="font-semibold text-[#E0E0E5] mb-2">No projects yet</h3>
                <p className="text-sm text-[#8A8A94] mb-6">Create your first project to start building.</p>
                <button onClick={handleCreate} className="btn btn-primary btn-md px-6 py-2.5">Create First Project</button>
              </div>
            ) : (
              <div className="grid md:grid-cols-3 gap-4">
                {projects.map((p) => (
                  <div key={p.id} className="card-modern p-5 hover:border-[#FF0000] transition-all cursor-pointer group" onClick={() => router.push(`/workspace/${p.id}`)}>
                    <div className="flex items-center justify-between mb-4">
                      <div className="w-10 h-10 rounded-lg bg-[#141417] flex items-center justify-center text-[#FF0000] font-bold text-lg">
                        {p.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-[10px] font-bold px-2 py-1 rounded border uppercase tracking-tighter ${
                          p.status === "RUNNING" ? "border-[#FF0000]/30 text-[#FF0000] bg-[#FF0000]/10" : "border-[#232328] text-[#5A5A62]"
                        }`}>
                          {p.status}
                        </span>
                        {confirmDeleteId === p.id ? (
                          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              disabled={deletingId === p.id}
                              onClick={async () => {
                                setDeletingId(p.id);
                                try {
                                  const res = await fetch(`/api/projects/${p.id}`, { method: "DELETE" });
                                  if (res.ok) setProjects((prev) => prev.filter((item) => item.id !== p.id));
                                } catch {}
                                finally {
                                  setDeletingId(null);
                                  setConfirmDeleteId(null);
                                }
                              }}
                              className="px-2 py-1 rounded text-[10px] font-semibold bg-[#E8000D] text-white hover:bg-[#FF2A33] disabled:opacity-50"
                            >
                              {deletingId === p.id ? "Deleting…" : "Confirm"}
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === p.id}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded text-[10px] font-medium border border-white/10 text-[#8A8A94] hover:text-white"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(p.id); }}
                            className="p-1.5 rounded-md text-[#5A5A62] hover:bg-[#E8000D]/15 hover:text-[#FF6B73] transition-colors"
                            title="Delete project"
                            aria-label={`Delete ${p.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <h4 className="font-semibold text-[#E0E0E5] mb-1">{p.name}</h4>
                    <p className="text-xs text-[#8A8A94] mb-4 line-clamp-2">{p.description || "No description"}</p>
                    <div className="flex items-center justify-between text-xs text-[#5A5A62]">
                      <span>{p._count?.files || 0} files</span>
                      <span className="font-mono">{new Date(p.updatedAt).toLocaleDateString()}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
