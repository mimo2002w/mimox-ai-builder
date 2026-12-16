"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Play } from "lucide-react";

export default function WorkspacePage() {
  const router = useRouter();

  return (
    <div className="flex flex-col">
      <main className="flex-1 p-6">
        <div className="max-w-7xl mx-auto">
          <h2 className="text-3xl font-bold mb-8 animate-fade-in-up">Workspaces</h2>
          <div className="card-modern p-12 text-center animate-fade-in-up delay-200 max-w-md mx-auto">
            <div className="w-16 h-16 rounded-full bg-[#141417] flex items-center justify-center text-[#5A5A62] text-3xl mb-6 mx-auto">
              <Play className="w-8 h-8" />
            </div>
            <h3 className="font-semibold text-[#E0E0E5] mb-2">Select a project</h3>
            <p className="text-sm text-[#8A8A94] mb-6">Open a project from the Dashboard to access its workspace.</p>
            <Link href="/projects" className="btn btn-primary px-8 py-3 flex items-center gap-2 inline-flex justify-center">
              Go to Projects <Plus className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
