"use client";

import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  FileCode,
  FlaskConical,
  ListTodo,
  Minus,
  Search,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import type { FileDiff } from "@/lib/diff";
import { planProgress, type ActivityEntry, type AgentActivityState } from "@/lib/agent-activity";
import { MimoxSpinner } from "@/components/LoadingIndicator";

export function DiffViewer({ diff }: { diff: FileDiff }) {
  if (!diff.hunks.length) {
    return (
      <p className="px-2.5 py-1.5 font-mono text-[10px] text-[#62626B]">
        +{diff.added} −{diff.removed} lines{diff.truncated ? " (diff truncated — file too large)" : ""}
      </p>
    );
  }
  return (
    <div className="mimox-scroll max-h-72 overflow-auto font-mono text-[10.5px] leading-[1.55]">
      {diff.hunks.map((hunk, hi) => (
        <div key={hi} className="mb-1 last:mb-0">
          <div className="sticky top-0 bg-[#17171C] px-2.5 py-1 text-[10px] text-[#8A8A94]">
            @@ −{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
          </div>
          {hunk.lines.map((line, li) => (
            <div
              key={li}
              className={`flex px-2.5 ${
                line.type === "add"
                  ? "bg-[#1FCB7A]/[0.09] text-[#8CE8BC]"
                  : line.type === "del"
                    ? "bg-[#E8000D]/[0.13] text-[#FF9D97]"
                    : "text-[#8A8A94]"
              }`}
            >
              <span className="w-9 shrink-0 select-none text-right text-[#4B4B55]">
                {line.type === "del" ? line.oldLine ?? "" : line.newLine ?? ""}
              </span>
              <span className="w-4 shrink-0 select-none text-center">{line.type === "add" ? "+" : line.type === "del" ? "−" : " "}</span>
              <span className="whitespace-pre-wrap break-all">{line.text || " "}</span>
            </div>
          ))}
        </div>
      ))}
      {diff.truncated && <p className="px-2.5 py-1 text-[10px] text-[#62626B]">Diff truncated.</p>}
    </div>
  );
}

function PlanIcon({ status }: { status: string }) {
  switch (status) {
    case "completed":
      return <Check className="h-3 w-3 shrink-0 text-[#1FCB7A]" aria-hidden="true" />;
    case "in_progress":
      return <MimoxSpinner size={11} aria-hidden="true" />;
    case "failed":
      return <X className="h-3 w-3 shrink-0 text-[#FF3B30]" aria-hidden="true" />;
    case "skipped":
      return <Minus className="h-3 w-3 shrink-0 text-[#62626B]" aria-hidden="true" />;
    default:
      return <Circle className="h-2.5 w-2.5 shrink-0 text-[#4B4B55]" aria-hidden="true" />;
  }
}

const ACTION_BADGE: Record<string, { label: string; className: string }> = {
  created: { label: "created", className: "border-[#1FCB7A]/25 bg-[#1FCB7A]/10 text-[#1FCB7A]" },
  updated: { label: "edited", className: "border-[#E8A90C]/25 bg-[#E8A90C]/10 text-[#E8A90C]" },
  deleted: { label: "deleted", className: "border-[#E8000D]/25 bg-[#E8000D]/10 text-[#FF8A80]" },
  renamed: { label: "renamed", className: "border-white/15 bg-white/5 text-[#9A9AA3]" },
};

function formatDuration(ms?: number): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatClock(at?: number): string | null {
  if (typeof at !== "number" || !Number.isFinite(at)) return null;
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Icon for a real activity event, derived from its type/title. */
function activityIcon(entry: ActivityEntry) {
  const t = `${entry.type} ${entry.title}`.toLowerCase();
  const cls = "h-3 w-3 shrink-0";
  if (/test|check|verify|build/.test(t)) return <FlaskConical className={`${cls} text-[#E8A90C]`} aria-hidden="true" />;
  if (/bash|terminal|command|ran|executed|npm|node/.test(t)) return <Terminal className={`${cls} text-[#9A9AA3]`} aria-hidden="true" />;
  if (/search|grep|glob|found|index/.test(t)) return <Search className={`${cls} text-[#9A9AA3]`} aria-hidden="true" />;
  if (/read|inspect|analy|open|load/.test(t)) return <BookOpen className={`${cls} text-[#9A9AA3]`} aria-hidden="true" />;
  if (/wrote|write|created|edited|edit|updated/.test(t)) return <FileCode className={`${cls} text-[#FF6B73]`} aria-hidden="true" />;
  if (/plan|todo/.test(t)) return <ListTodo className={`${cls} text-[#9A9AA3]`} aria-hidden="true" />;
  if (/task|agent|kilo/.test(t)) return <Bot className={`${cls} text-[#9A9AA3]`} aria-hidden="true" />;
  if (/think|generat|complet|done|finish/.test(t)) return <Sparkles className={`${cls} text-[#9A9AA3]`} aria-hidden="true" />;
  return <Activity className={`${cls} text-[#62626B]`} aria-hidden="true" />;
}

function ActivityTimeline({ activities }: { activities: ActivityEntry[] }) {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? activities : activities.slice(-8);
  const hidden = activities.length - visible.length;

  return (
    <section className="rounded-lg border border-white/[0.06] bg-[#101014]/90 p-3" aria-label="Agent activity">
      <div className="mb-2.5 flex items-center gap-2">
        <Activity className="h-3.5 w-3.5 text-[#E8000D]" aria-hidden="true" />
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9A9AA3]">Activity</h3>
        <span className="ml-auto font-mono text-[10px] text-[#62626B]">{activities.length}</span>
      </div>
      <ol className="relative space-y-2">
        <span className="pointer-events-none absolute bottom-1 left-[8px] top-1 w-px bg-white/[0.07]" aria-hidden="true" />
        {visible.map((a) => {
          const duration = formatDuration(a.durationMs);
          const clock = formatClock(a.at);
          return (
            <li key={a.id} className="mimox-enter relative flex items-start gap-2.5">
              <span
                className={`relative z-10 grid h-[17px] w-[17px] shrink-0 place-items-center rounded-full border bg-[#101014] ${
                  a.status === "failed" ? "border-[#FF3B30]/40" : a.status === "running" ? "border-[#E8000D]/50" : "border-white/[0.09]"
                }`}
              >
                {a.status === "running" ? (
                  <MimoxSpinner size={10} />
                ) : a.status === "failed" ? (
                  <X className="h-2.5 w-2.5 text-[#FF3B30]" aria-hidden="true" />
                ) : a.status === "completed" ? (
                  <Check className="h-2.5 w-2.5 text-[#1FCB7A]" aria-hidden="true" />
                ) : (
                  <Circle className="h-2 w-2 text-[#62626B]" aria-hidden="true" />
                )}
              </span>
              <span className="mt-px shrink-0">{activityIcon(a)}</span>
              <span className="min-w-0 flex-1">
                <span
                  className={`block truncate text-[11.5px] leading-snug ${a.status === "running" ? "text-[#EDEDF2]" : a.status === "failed" ? "text-[#FF8A80]" : "text-[#B9B9C1]"}`}
                  title={a.title}
                >
                  {a.title}
                </span>
                {(duration || clock) && (
                  <span className="mt-px block font-mono text-[9.5px] leading-none text-[#4B4B55]">
                    {[clock, duration].filter(Boolean).join(" · ")}
                  </span>
                )}
                {a.output && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[10px] font-medium text-[#62626B] transition-colors hover:text-[#9A9AA3]">Output</summary>
                    <pre className="mimox-scroll mt-1 max-h-44 overflow-auto whitespace-pre-wrap rounded-md border border-white/[0.06] bg-black/40 p-2 font-mono text-[10px] leading-relaxed text-[#8A8A94]">{a.output}</pre>
                  </details>
                )}
              </span>
            </li>
          );
        })}
      </ol>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="mt-2 text-[10.5px] font-medium text-[#9A9AA3] transition-colors hover:text-white"
        >
          Show {hidden} earlier event{hidden === 1 ? "" : "s"}
        </button>
      )}
      {expanded && activities.length > 8 && (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="mt-2 text-[10.5px] font-medium text-[#9A9AA3] transition-colors hover:text-white"
        >
          Show fewer events
        </button>
      )}
    </section>
  );
}

export default function AgentActivityCards({ state }: { state: AgentActivityState }) {
  const [openFile, setOpenFile] = useState<string | null>(null);
  const { plan, activities, changedFiles, tests } = state;
  if (!plan.length && !activities.length && !changedFiles.length && !tests.length) return null;
  const progress = planProgress(plan);
  const progressPct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="space-y-2">
      {activities.length > 0 && <ActivityTimeline activities={activities} />}

      {plan.length > 0 && (
        <section className="rounded-lg border border-white/[0.06] bg-[#101014]/90 p-3" aria-label="Execution plan">
          <div className="mb-2 flex items-center gap-2">
            <ListTodo className="h-3.5 w-3.5 text-[#E8000D]" aria-hidden="true" />
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9A9AA3]">Execution plan</h3>
            <span className="ml-auto font-mono text-[10px] text-[#62626B]">
              {progress.done}/{progress.total}
            </span>
          </div>
          <div className="mb-2.5 h-1 overflow-hidden rounded-full bg-white/[0.06]" role="progressbar" aria-valuenow={progress.done} aria-valuemin={0} aria-valuemax={progress.total} aria-label="Plan progress">
            <div className="h-full rounded-full bg-[#E8000D] transition-[width] duration-300 ease-out" style={{ width: `${progressPct}%` }} />
          </div>
          <ul className="space-y-1.5">
            {plan.map((step, i) => (
              <li key={i} className="flex items-start gap-2 text-[12px] leading-snug">
                <span className="mt-[3px]"><PlanIcon status={step.status} /></span>
                <span className={step.status === "completed" || step.status === "skipped" ? "text-[#62626B] line-through decoration-[#62626B]/50" : step.status === "failed" ? "text-[#FF8A80]" : "text-[#C9C9D1]"}>{step.content}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {changedFiles.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-white/[0.06] bg-[#101014]/90" aria-label="Changed files">
          <div className="flex items-center gap-2 px-3 py-2">
            <FileCode className="h-3.5 w-3.5 text-[#E8000D]" aria-hidden="true" />
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9A9AA3]">Changed files</h3>
            <span className="ml-auto font-mono text-[10px] text-[#62626B]">{changedFiles.length}</span>
          </div>
          <ul className="divide-y divide-white/[0.04]">
            {changedFiles.map((f) => {
              const badge = ACTION_BADGE[f.action] || ACTION_BADGE.updated;
              const expanded = openFile === f.path;
              return (
                <li key={f.path}>
                  <button
                    onClick={() => setOpenFile(expanded ? null : f.path)}
                    className="flex w-full items-center gap-2 px-3 py-[7px] text-left transition-colors hover:bg-white/[0.03]"
                    aria-expanded={expanded}
                  >
                    {expanded ? <ChevronDown className="h-3 w-3 shrink-0 text-[#62626B]" /> : <ChevronRight className="h-3 w-3 shrink-0 text-[#62626B]" />}
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#C9C9D1]" title={f.path}>{f.path}</span>
                    <span className={`shrink-0 rounded border px-1 py-px font-mono text-[9px] font-bold uppercase ${badge.className}`}>{badge.label}</span>
                    {(f.added !== undefined || f.removed !== undefined) && (
                      <span className="shrink-0 font-mono text-[10px]">
                        {f.added ? <span className="text-[#1FCB7A]">+{f.added}</span> : null}
                        {f.added && f.removed ? " " : null}
                        {f.removed ? <span className="text-[#FF6B73]">−{f.removed}</span> : null}
                      </span>
                    )}
                  </button>
                  {expanded && (
                    <div className="border-t border-white/[0.04] bg-black/30">
                      {f.diff ? <DiffViewer diff={f.diff} /> : <p className="px-3 py-2 text-[10px] text-[#62626B]">No diff available for this change.</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {tests.length > 0 && (
        <section className="rounded-lg border border-white/[0.06] bg-[#101014]/90 p-3" aria-label="Verification results">
          <div className="mb-2 flex items-center gap-2">
            <FlaskConical className="h-3.5 w-3.5 text-[#E8000D]" aria-hidden="true" />
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9A9AA3]">Verification</h3>
          </div>
          <ul className="space-y-1.5">
            {tests.map((t) => (
              <li key={t.id} className="text-[12px]">
                <div className="flex items-center gap-2">
                  {t.skipped ? <Minus className="h-3 w-3 shrink-0 text-[#62626B]" /> : t.ok ? <Check className="h-3 w-3 shrink-0 text-[#1FCB7A]" /> : <AlertTriangle className="h-3 w-3 shrink-0 text-[#E8A90C]" />}
                  <span className="text-[#C9C9D1]">{t.script ? `${t.script} — ` : ""}{t.skipped ? "skipped (no check script)" : t.ok ? "passed" : `failed (exit ${t.exitCode ?? "?"})`}</span>
                </div>
                {t.tail && (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-[10px] text-[#62626B] hover:text-[#9A9AA3]">Output</summary>
                    <pre className="mimox-scroll mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg border border-white/[0.06] bg-black/40 p-2 font-mono text-[10px] leading-relaxed text-[#8A8A94]">{t.tail}</pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
