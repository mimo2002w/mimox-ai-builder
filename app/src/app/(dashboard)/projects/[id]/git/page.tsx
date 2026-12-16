"use client";

import { useEffect, useState, use } from "react";
import { RefreshCw, Copy } from "lucide-react";

interface GitEntry {
  hash: string;
  shortHash: string;
  message: string;
  authorName: string;
  committedAt: string;
}

interface ProjectGitPageProps {
  params: Promise<{ id: string }>;
}

export default function ProjectGitPage({ params }: ProjectGitPageProps) {
  const { id } = use(params);
  const [log, setLog] = useState<GitEntry[]>([]);
  const [head, setHead] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/projects/${id}/git/log`);
        if (res.ok) {
          const data = await res.json();
          setLog(data.data.log || []);
          setHead(data.data.head || null);
        } else {
          setError(`تعذر تحميل سجل الإصدارات (${res.status}).`);
        }
      } catch {
        setError("خطأ في الشبكة أثناء تحميل السجل.");
      }
      finally { if (!cancelled) setLoading(false); }
      return () => { cancelled = true; };
    })();
  }, [id]);

  const handleRestore = async (version: string) => {
    try {
      const res = await fetch(`/api/projects/${id}/git/restore`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version }),
      });
      if (res.ok) {
        setError(null);
        const res2 = await fetch(`/api/projects/${id}/git/log`);
        if (res2.ok) {
          const data = await res2.json();
          setLog(data.data.log || []);
          setHead(data.data.head || null);
        }
      } else {
        setError("فشل استعادة الإصدار.");
      }
    } catch {
      setError("خطأ في الشبكة أثناء استعادة الإصدار.");
    }
  };

  const copyHash = (hash: string) => {
    navigator.clipboard.writeText(hash);
  };

  if (loading) return (
    <div className="p-6 flex items-center justify-center"><div className="flex flex-col items-center gap-2"><RefreshCw className="w-8 h-8 text-[#5A5A62] animate-spin" /><p className="text-sm text-[#8A8A94]">تحميل سجل الإصدارات</p></div></div>
  );

  return (
    <div className="flex flex-col">
      <main className="flex-1 p-6">
        <div className="max-w-4xl mx-auto">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">سجل الإصدارات (Git)</h1>
              <p className="text-[#8A8A94] text-sm">استعراض إصدارات المشروع واستعادة إصدار سابق.</p>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => window.location.reload()} className="btn btn-outline btn-sm flex items-center gap-2 shrink-0"><RefreshCw className="w-4 h-4" /> تحديث</button>
              {head && <button onClick={() => copyHash(head)} className="btn btn-outline btn-sm shrink-0" title="نسخ نسخة HEAD الحالية"><Copy className="w-3 h-3" /></button>}
            </div>
          </div>

          {error && <div className="mb-4 p-3 rounded border border-[#FF0000]/50 bg-[#FF0000]/10 text-[#FF0000] text-sm">{error}</div>}

          <div className="rounded-lg border border-[#232328] bg-[#141417]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#232328]/50">
                  <th className="p-4 text-xs font-semibold text-[#8A8A94] uppercase tracking-wider">الإصدار</th>
                  <th className="p-4 text-xs font-semibold text-[#8A8A94] uppercase tracking-wider">الرسالة</th>
                  <th className="p-4 text-xs font-semibold text-[#8A8A94] uppercase tracking-wider">المؤلف</th>
                  <th className="p-4 text-xs font-semibold text-[#8A8A94] uppercase tracking-wider">التاريخ</th>
                  <th className="p-4 text-xs font-semibold text-[#8A8A94] uppercase tracking-wider">الإجراء</th>
                </tr>
              </thead>
              <tbody>
                {log.length === 0 ? (
                  <tr><td colSpan={5} className="p-8 text-center text-[#8A8A94]">لا توجد إصدارات بعد. يتم إنشاءcommit تلقائياً عند حفظ الملفات أو تشغيل الوكيل.</td></tr>
                ) : (
                  log.map((entry) => (
                    <tr key={entry.hash} className="border-b border-[#232328]/40 hover:bg-[#232328]/30 transition-colors">
                      <td className="p-3 font-mono text-xs text-[#E0E0E5]">{entry.shortHash}</td>
                      <td className="p-3 text-sm text-[#E0E0E5]">{entry.message}</td>
                      <td className="p-3 text-sm text-[#8A8A94]">{entry.authorName}</td>
                      <td className="p-3 text-sm text-[#8A8A94]">{entry.committedAt}</td>
                      <td className="p-3 flex items-center gap-2">
                        <button onClick={() => handleRestore(entry.hash)} className="btn btn-outline btn-sm text-[#FF0000] hover:bg-[#FF0000]/10 flex items-center gap-2 shrink-0"><RefreshCw className="w-3 h-3" /> استعادة</button>
                        <button onClick={() => copyHash(entry.hash)} className="btn btn-ghost btn-sm shrink-0" title="نسخ النسخة"><Copy className="w-3 h-3" /></button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {head && <p className="mt-4 text-xs text-[#8A8A94]">HEAD الحالية: <span className="font-mono">{head}</span></p>}
        </div>
      </main>
    </div>
  );
}
