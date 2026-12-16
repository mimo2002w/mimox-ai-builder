"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, FileCode, Terminal, Globe, Cpu } from "lucide-react";

const TEMPLATES = [
  {
    id: "blank",
    name: "Blank Project",
    description: "Start from scratch with an empty workspace.",
    icon: <FileCode className="w-5 h-5" />,
    color: "#FF0000",
  },
  {
    id: "web-app",
    name: "Web Application",
    description: "HTML, CSS, JavaScript starter template.",
    icon: <Globe className="w-5 h-5" />,
    color: "#FF0000",
  },
  {
    id: "node-api",
    name: "Node.js API",
    description: "Express.js backend with terminal access.",
    icon: <Terminal className="w-5 h-5" />,
    color: "#FF0000",
  },
  {
    id: "ai-app",
    name: "AI-Powered App",
    description: "Pre-configured for Kilo Code integration.",
    icon: <Cpu className="w-5 h-5" />,
    color: "#FF0000",
  },
];

export default function CreateProjectPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({
    name: "",
    description: "",
    template: "blank",
  });
  const [selectedTemplate, setSelectedTemplate] = useState("blank");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;

    setLoading(true);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name.trim(),
          description: form.description.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "Failed to create project");
        return;
      }
      router.push(`/workspace/${data.data.project.id}`);
    } catch (e: any) {
      alert(e.message || "Failed to create project");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col">
      <main className="flex-1 p-6">
        <div className="max-w-3xl mx-auto">
          <Link href="/projects" className="inline-flex items-center gap-2 text-sm font-medium text-[#A1A1AA] hover:text-white transition-colors mb-6 animate-fade-in-up">
            <ArrowLeft className="w-4 h-4 text-[#5A5A62]" /> Back to Projects
          </Link>
          <div className="mb-8 animate-fade-in-up">
            <h1 className="text-3xl font-bold tracking-tight mb-2">Create New Project</h1>
            <p className="text-[#8A8A94] text-sm">Give your project a name and pick a template to get started.</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6 animate-fade-in-up delay-100">
            <div>
              <label className="block text-xs font-medium text-[#5A5A62] mb-2 uppercase tracking-wider">Project Name</label>
              <input
                type="text"
                placeholder="e.g. My Awesome App"
                className="input w-full p-3.5"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5A5A62] mb-2 uppercase tracking-wider">Description (optional)</label>
              <textarea
                placeholder="What are you building?"
                rows={3}
                className="input w-full p-3.5"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#5A5A62] mb-3 uppercase tracking-wider">Template</label>
              <div className="grid md:grid-cols-2 gap-3">
                {TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedTemplate(t.id);
                      setForm({ ...form, template: t.id });
                    }}
                    className={`card-modern p-4 border cursor-pointer transition-all ${
                      selectedTemplate === t.id
                        ? "border-[#FF0000] bg-[#FF0000]/10"
                        : "border-[#232328] hover:border-[#FF0000]/50"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${selectedTemplate === t.id ? `bg-[#FF0000]` : "bg-[#141417]"}`}>
                        {t.icon}
                      </div>
                      <div>
                        <h4 className="font-semibold text-[#E0E0E5]">{t.name}</h4>
                        <p className="text-xs text-[#8A8A94]">{t.description}</p>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-6 flex justify-end">
              <Link href="/projects" className="btn btn-outline btn-md mr-3 px-5 py-2.5 text-sm">Cancel</Link>
              <button
                type="submit"
                disabled={loading || !form.name.trim()}
                className="btn btn-primary btn-md px-6 py-2.5 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? "Creating…" : "Create Project"}
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}
