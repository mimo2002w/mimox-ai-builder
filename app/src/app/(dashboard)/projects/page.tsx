"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Search, FileCode, Clock, Play, RefreshCw } from "lucide-react";
import { MimoxSpinner } from "@/components/LoadingIndicator";

export default function ProjectsPage() {
  const router = useRouter();
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/projects");
        if (res.ok) {
          const data = await res.json();
          setProjects(data.data.projects || []);
        }
      } catch {}
      finally { if (!cancelled) setLoading(false); }
      return () => { cancelled = true; };
    })();
  }, []);

  const filtered = projects.filter((p) =>
    p.name.toLowerCase().includes(search.toLowerCase())
  );

  const handleCreate = () => router.push("/projects/create");

  return (
    <div className="flex flex-col">
      <main className="flex-1 p-6">
        <div className="max-w-7xl mx-auto">
          <div className="mb-8 animate-fade-in-up flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="text-3xl font-bold tracking-tight">Projects</h1>
              <p className="text-[#8A8A94] text-sm mt-1">Manage and access your development environments.</p>
            </div>
            <div className="flex items-center gap-3">
              <div className="relative flex-1 sm:flex-none sm:w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#5A5A62]" />
                <input
                  type="text"
                  placeholder="Search projects…"
                  className="input w-full pl-9 pr-4 py-2.5"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <button onClick={handleCreate} className="btn btn-primary btn-md px-5 py-2.5 flex items-center gap-2 shrink-0">
                <Plus className="w-4 h-4" /> New Project
              </button>
            </div>
          </div>

          {loading ? (
            <div className="h-[60vh] flex items-center justify-center animate-fade-in-up">
              <MimoxSpinner size={30} label="Loading projects" />
            </div>
          ) : filtered.length === 0 ? (
            <div className="h-[60vh] flex flex-col items-center justify-center text-center animate-fade-in-up">
              <div className="w-16 h-16 rounded-full bg-[#141417] flex items-center justify-center text-[#5A5A62] text-2xl mb-4">
                <FileCode />
              </div>
              <h3 className="font-semibold text-[#E0E0E5] mb-2">No projects found</h3>
              <p className="text-sm text-[#8A8A94] mb-6">{search ? "Try adjusting your search" : "Create your first project to get started."}</p>
              <button onClick={handleCreate} className="btn btn-primary btn-md px-6 py-2.5">Create Project</button>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4 animate-fade-in-up delay-100">
              {filtered.map((p) => (
                <div key={p.id} className="card-modern p-5 hover:border-[#FF0000] transition-all cursor-pointer group" onClick={() => router.push(`/workspace/${p.id}`)}>
                  <div className="flex items-center justify-between mb-4">
                    <div className="w-11 h-11 rounded-lg bg-[#141417] flex items-center justify-center text-[#FF0000] font-bold text-xl">
                      {p.name.charAt(0).toUpperCase()}
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-1 rounded border uppercase tracking-tighter ${
                      p.status === "RUNNING" ? "border-[#FF0000]/30 text-[#FF0000] bg-[#FF0000]/10" : "border-[#232328] text-[#5A5A62]"
                    }`}>
                      {p.status}
                    </span>
                  </div>
                  <h4 className="font-semibold text-[#E0E0E5] mb-1">{p.name}</h4>
                  <p className="text-xs text-[#8A8A94] mb-3 line-clamp-2">{p.description || "No description available"}</p>
                  <div className="flex items-center justify-between pt-3 border-t border-[#232328]/50">
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-[#5A5A62]">{p._count?.files || 0} files</span>
                      <span className="text-xs text-[#5A5A62]">·</span>
                      <span className="text-xs font-mono text-[#8A8A94]">{new Date(p.updatedAt).toLocaleDateString()}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[#FF0000]">
                      <Play className="w-3 h-3" />
                      <span className="text-xs font-medium">Open</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
