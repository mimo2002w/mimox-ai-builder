"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import PublicNavbar from "@/components/PublicNavbar";
import Logo from "@/components/Logo";
import GoogleIcon from "@/components/GoogleIcon";
import {
  ArrowRight,
  Monitor,
  Layers,
  Code2,
  Zap,
  ShieldCheck,
  Database,
  Terminal,
  Rocket,
  Check,
  Activity,
  Cpu,
  ClipboardList,
  Globe,
  Lock,
  Gauge,
  GitBranch,
  FileCode2,
  Sparkles,
  Play,
  ChevronRight,
} from "lucide-react";

const fadeUp = {
  hidden: { opacity: 0, y: 28 },
  show: (i: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.55, delay: i * 0.09, ease: [0.22, 1, 0.36, 1] as const },
  }),
};

function Reveal({ children, index = 0, className = "" }: { children: React.ReactNode; index?: number; className?: string }) {
  return (
    <motion.div
      className={className}
      variants={fadeUp}
      custom={index}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, margin: "-80px" }}
    >
      {children}
    </motion.div>
  );
}

const features = [
  {
    icon: Code2,
    title: "AI-Powered Code Generation",
    desc: "Describe your project in natural language and let the Mimo Code engine generate production-ready code instantly.",
  },
  {
    icon: Terminal,
    title: "Integrated Terminal",
    desc: "Full terminal access inside your workspace. Install packages, run commands, and manage your environment.",
  },
  {
    icon: Monitor,
    title: "Live Preview",
    desc: "See your changes in real-time with built-in live preview. No deployment needed to test your app.",
  },
  {
    icon: Layers,
    title: "File Explorer",
    desc: "Complete file system navigation — create, edit, delete, and organize your project files effortlessly.",
  },
  {
    icon: Zap,
    title: "Instant Deployment",
    desc: "Deploy your projects with one click. Fast, reliable, production-ready hosting included.",
  },
  {
    icon: ShieldCheck,
    title: "Secure & Isolated",
    desc: "Every workspace is isolated and authenticated. Your data stays private and protected at all times.",
  },
];

const capabilities = [
  { icon: FileCode2, title: "Code Editor", desc: "Browse and edit every file in your project tree." },
  { icon: Terminal, title: "Terminal", desc: "Run builds, install packages, and inspect output live." },
  { icon: Sparkles, title: "MIMOX AI Agent", desc: "Prompt-driven scaffolding, edits, and fixes." },
  { icon: Gauge, title: "Live Activity", desc: "Watch AI tasks stream in with status timelines." },
  { icon: GitBranch, title: "Projects", desc: "Organize work into named, isolated projects." },
  { icon: Rocket, title: "Deploy", desc: "Ship from the workspace in a single action." },
];

const steps = [
  { step: "01", title: "Create Project", desc: "Start from scratch or pick a template in seconds.", icon: Rocket },
  { step: "02", title: "Describe with AI", desc: "Tell the Mimo Code engine what to build in natural language.", icon: Code2 },
  { step: "03", title: "Build & Run", desc: "Edit code, run terminal commands, and preview live.", icon: Terminal },
  { step: "04", title: "Deploy", desc: "One-click deployment to production when you're ready.", icon: Monitor },
];

const pricing = [
  {
    name: "Starter",
    price: "$0",
    desc: "For hobbyists and students",
    features: ["3 projects", "Community support", "Public deployments"],
    popular: false,
  },
  {
    name: "Pro",
    price: "$19",
    desc: "For professional developers",
    features: ["Unlimited projects", "Priority support", "Custom domains", "Private deployments"],
    popular: true,
  },
  {
    name: "Team",
    price: "$49",
    desc: "For growing teams",
    features: ["Unlimited projects", "Team collaboration", "Admin dashboard", "SSO & audit logs"],
    popular: false,
  },
];

const techStack = [
  { name: "Next.js 16", icon: Activity },
  { name: "React 19", icon: Cpu },
  { name: "TypeScript", icon: ClipboardList },
  { name: "Tailwind CSS v4", icon: Globe },
  { name: "Mimo Code", icon: Code2 },
  { name: "PostgreSQL", icon: Database },
];

function ShowcasePreview() {
  return (
    <div className="relative">
      <div className="absolute -inset-8 bg-[radial-gradient(ellipse_at_center,rgba(255,0,0,0.14),transparent_65%)] pointer-events-none" />
      <motion.div
        initial={{ opacity: 0, y: 40, rotateX: 6 }}
        animate={{ opacity: 1, y: 0, rotateX: 0 }}
        transition={{ duration: 0.9, delay: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="relative rounded-2xl border border-[#232328] bg-[#0B0B0D] shadow-[0_40px_120px_-30px_rgba(255,0,0,0.25),0_30px_80px_-20px_rgba(0,0,0,0.9)] overflow-hidden"
      >
        {/* Browser chrome */}
        <div className="h-11 border-b border-[#232328] bg-[#141417]/80 flex items-center gap-3 px-4">
          <div className="flex gap-1.5">
            <span className="w-3 h-3 rounded-full bg-[#FF0000]/90" />
            <span className="w-3 h-3 rounded-full bg-[#3A3A40]" />
            <span className="w-3 h-3 rounded-full bg-[#3A3A40]" />
          </div>
          <div className="mx-auto flex items-center gap-2 px-3 py-1 rounded-md bg-[#0B0B0D] border border-[#232328] text-[11px] font-mono text-[#8A8A94]">
            <Lock className="w-3 h-3 text-[#FF0000]" /> app.mimox.ai/dashboard
          </div>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#00FF88]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#00FF88] animate-pulse" /> Live
          </span>
        </div>

        <div className="flex min-h-[320px] sm:min-h-[360px]">
          {/* Mini sidebar */}
          <div className="hidden sm:flex flex-col w-44 shrink-0 border-r border-[#232328] bg-[#0B0B0D] p-3 gap-1">
            <div className="flex items-center gap-2 px-2 py-2">
              <Logo size={20} variant="mark" />
              <span className="text-xs font-bold">MIMOX</span>
            </div>
            {["Dashboard", "Projects", "Workspaces", "Settings"].map((label, i) => (
              <div
                key={label}
                className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium ${
                  i === 0 ? "bg-[#FF0000]/10 text-[#FF5555] border border-[#FF0000]/20" : "text-[#8A8A94]"
                }`}
              >
                <span className={`w-4 h-4 rounded ${i === 0 ? "bg-[#FF0000]" : "bg-[#232328]"}`} />
                {label}
              </div>
            ))}
            <div className="mt-auto flex items-center gap-2 px-2 py-2 border-t border-[#232328]">
              <span className="w-6 h-6 rounded-full bg-gradient-to-br from-[#FF0000] to-[#8B0000]" />
              <span className="text-[11px] text-[#8A8A94]">Developer</span>
            </div>
          </div>

          {/* Main pane */}
          <div className="flex-1 p-4 sm:p-5 bg-[#0B0B0D] min-w-0">
            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="h-3.5 w-32 rounded bg-[#232328]" />
                <div className="h-2.5 w-44 rounded bg-[#1A1A1F] mt-2" />
              </div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#FF0000] text-white text-[11px] font-semibold">
                <Play className="w-3 h-3" /> New Project
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3 mb-4">
              {["Active Projects", "Environments", "AI Tasks"].map((label) => (
                <div key={label} className="rounded-xl border border-[#232328] bg-[#141417] p-3">
                  <p className="text-[10px] uppercase tracking-wider text-[#5A5A62] truncate">{label}</p>
                  <p className="text-lg font-bold text-gradient mt-1">—</p>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-[#232328] bg-[#141417] p-4 font-mono text-[11px] leading-relaxed">
              <p className="text-[#5A5A62]">$ mimox build --project demo</p>
              <p className="text-[#8A8A94]">✓ Analyzing workspace…</p>
              <p className="text-[#8A8A94]">✓ Generating components…</p>
              <p><span className="text-[#FF0000]">▲</span> <span className="text-white">Deployed</span> <span className="text-[#5A5A62]">demo.mimox.app</span></p>
            </div>
          </div>
        </div>
      </motion.div>

      {/* Floating accents */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.1, duration: 0.6 }}
        className="absolute -bottom-6 -left-4 sm:-left-10 glass rounded-xl px-4 py-3 flex items-center gap-3 shadow-2xl"
      >
        <span className="w-8 h-8 rounded-lg bg-[#FF0000]/15 border border-[#FF0000]/30 flex items-center justify-center">
          <ShieldCheck className="w-4 h-4 text-[#FF0000]" />
        </span>
        <span>
          <span className="block text-xs font-semibold text-white">Google SSO</span>
          <span className="block text-[11px] text-[#8A8A94]">Secure sign-in</span>
        </span>
      </motion.div>
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.25, duration: 0.6 }}
        className="absolute -top-5 -right-3 sm:-right-8 glass rounded-xl px-4 py-3 flex items-center gap-3 shadow-2xl"
      >
        <span className="w-8 h-8 rounded-lg bg-[#FF0000]/15 border border-[#FF0000]/30 flex items-center justify-center">
          <Rocket className="w-4 h-4 text-[#FF0000]" />
        </span>
        <span>
          <span className="block text-xs font-semibold text-white">One-click deploy</span>
          <span className="block text-[11px] text-[#8A8A94]">Production ready</span>
        </span>
      </motion.div>
    </div>
  );
}

const HERO_SCENES = [
  {
    file: "server.js",
    lang: "Node.js · Express",
    prompt: "Build a dark-mode Node.js API & live web app",
    status: "Mimo Code writing server.js…",
    terminal: "$ npm start  →  ✓ Listening on :3000  ·  200 OK",
    lines: [
      `import express from "express";`,
      `const app = express();`,
      `app.use(express.static("public"));`,
      `app.get("/api/health", (_, res) => {`,
      `  res.json({ ok: true, engine: "Mimo Code" });`,
      `});`,
      `app.listen(3000, () => console.log("Live 🚀"));`,
    ],
  },
  {
    file: "public/index.html",
    lang: "HTML5 · Tailwind",
    prompt: "Add responsive glass UI & live preview",
    status: "Mimo Code updating index.html…",
    terminal: "✓ Live Preview synced  ·  0 errors  ·  Ready",
    lines: [
      `<main class="min-h-screen bg-[#0B0B0D]">`,
      `  <header class="border-b border-[#232328]">`,
      `    <h1>MIMOX BUILDER AI</h1>`,
      `    <span class="badge">Live</span>`,
      `  </header>`,
      `  <section id="app-root"></section>`,
      `</main>`,
    ],
  },
];

function highlightLine(line: string): React.ReactNode {
  const tokenRe = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|<\/?[a-zA-Z0-9-]+>?|\b(?:import|from|const|let|var|function|return|export|default|async|await|if|else|new|true|false|null)\b|\b\d+\b|\/\/.*$)/g;
  const parts: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > last) {
      parts.push(line.slice(last, match.index));
    }
    const tok = match[0];
    let cls = "text-[#EDEDF2]";
    if (tok.startsWith("//")) cls = "text-[#5A5A62] italic";
    else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) cls = "text-[#1FCB7A]";
    else if (tok.startsWith("<")) cls = "text-[#FF6B73]";
    else if (/^\d+$/.test(tok)) cls = "text-[#E8A90C]";
    else cls = "text-[#C084FC]";
    parts.push(<span key={key++} className={cls}>{tok}</span>);
    last = tokenRe.lastIndex;
  }
  if (last < line.length) parts.push(line.slice(last));
  return parts.length > 0 ? parts : line;
}

function HeroLiveCoding() {
  const [sceneIdx, setSceneIdx] = useState(0);
  const [visibleChars, setVisibleChars] = useState(0);

  const scene = HERO_SCENES[sceneIdx];
  const fullCode = scene.lines.join("\n");

  useEffect(() => {
    setVisibleChars(0);
    const interval = setInterval(() => {
      setVisibleChars((prev) => {
        if (prev >= fullCode.length) {
          clearInterval(interval);
          return prev;
        }
        return prev + 2;
      });
    }, 22);

    const nextTimer = setTimeout(() => {
      setSceneIdx((i) => (i + 1) % HERO_SCENES.length);
    }, 5200);

    return () => {
      clearInterval(interval);
      clearTimeout(nextTimer);
    };
  }, [sceneIdx, fullCode.length]);

  const typedLines = fullCode.slice(0, visibleChars).split("\n");
  const isDone = visibleChars >= fullCode.length;

  return (
    <div className="relative rounded-[24px] border border-[#232328] bg-[#0B0B0D]/95 shadow-[0_32px_90px_-25px_rgba(0,0,0,0.95),0_0_60px_-22px_rgba(255,0,0,0.28)] overflow-hidden flex flex-col h-full">
      {/* Top window bar */}
      <div className="h-11 shrink-0 border-b border-[#232328] bg-[#141417]/90 px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex gap-1.5 shrink-0">
            <span className="w-2.5 h-2.5 rounded-full bg-[#FF0000]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#3A3A40]" />
            <span className="w-2.5 h-2.5 rounded-full bg-[#3A3A40]" />
          </div>
          <div className="ml-2 flex items-center gap-1.5 rounded-md border border-[#232328] bg-[#0B0B0D] px-2.5 py-1 text-[11px] font-mono text-[#EDEDF2] truncate">
            <Code2 className="w-3.5 h-3.5 text-[#FF0000] shrink-0" />
            <span className="truncate">{scene.file}</span>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#FF0000]/30 bg-[#FF0000]/10 px-2.5 py-1 text-[10px] font-semibold text-[#FF5555]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#FF0000] animate-pulse" />
          {isDone ? "Synced" : "Coding…"}
        </span>
      </div>

      {/* Agent prompt bar with MIMOX Agent Logo */}
      <div className="border-b border-[#232328]/70 bg-[#141417]/50 px-4 py-2.5 flex items-center gap-2.5">
        <Logo size={24} variant="mark" />
        <p className="text-xs text-[#C9C9D1] truncate flex-1">
          <span className="text-[#FF5555] font-semibold">Mimo Code Agent:</span> {scene.prompt}
        </p>
        <span className="hidden sm:inline text-[10px] font-mono text-[#5A5A62] shrink-0">{scene.lang}</span>
      </div>

      {/* Live typing code area + Mini Live Preview when synced */}
      <div className="flex-1 grid sm:grid-cols-12 bg-[#0B0B0D] min-h-[220px] overflow-hidden">
        <div className={`${isDone ? "sm:col-span-7 border-b sm:border-b-0 sm:border-r border-[#232328]" : "sm:col-span-12"} p-4 sm:p-5 font-mono text-[12px] sm:text-[12.5px] leading-[1.7] overflow-hidden transition-all`}>
          {typedLines.map((line, i) => (
            <div key={i} className="flex items-start gap-3">
              <span className="w-5 shrink-0 select-none text-right text-[#3F3F47] text-[11px] pt-px">
                {i + 1}
              </span>
              <span className="text-[#EDEDF2] whitespace-pre-wrap break-all">
                {highlightLine(line)}
                {i === typedLines.length - 1 && (
                  <span className="inline-block w-[2px] h-[14px] bg-[#FF0000] align-middle ml-0.5 animate-pulse" />
                )}
              </span>
            </div>
          ))}
        </div>

        {isDone && (
          <motion.div
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="sm:col-span-5 bg-[#101014] p-3.5 flex flex-col justify-between"
          >
            <div className="flex items-center justify-between border-b border-[#232328] pb-2">
              <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8A8A94]">
                <Monitor className="w-3 h-3 text-[#FF0000]" /> Live Preview
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] text-[#00FF88] font-mono">
                <span className="w-1.5 h-1.5 rounded-full bg-[#00FF88] animate-pulse" /> 200 OK
              </span>
            </div>
            <div className="my-auto py-3 text-center">
              <div className="inline-flex items-center justify-center mb-2">
                <Logo size={28} variant="mark" />
              </div>
              <p className="text-xs font-bold text-white">MIMOX BUILDER AI</p>
              <p className="text-[10.5px] text-[#8A8A94] mt-1">
                {sceneIdx === 0 ? "Express API Running :3000" : "Responsive UI Rendered"}
              </p>
              <span className="mt-2.5 inline-flex items-center gap-1 rounded-md bg-[#FF0000] px-2.5 py-1 text-[10px] font-semibold text-white">
                <Play className="w-2.5 h-2.5" /> Open App
              </span>
            </div>
            <div className="text-[10px] font-mono text-[#5A5A62] text-center truncate">
              mimox-preview.app
            </div>
          </motion.div>
        )}
      </div>

      {/* Live terminal / status footer */}
      <div className="border-t border-[#232328] bg-[#141417]/80 px-4 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0 font-mono text-[11px]">
          <Terminal className="w-3.5 h-3.5 text-[#00FF88] shrink-0" />
          <span className="truncate text-[#8A8A94]">
            {isDone ? scene.terminal : scene.status}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {HERO_SCENES.map((s, idx) => (
            <button
              key={s.file}
              type="button"
              onClick={() => setSceneIdx(idx)}
              aria-label={`Show ${s.file}`}
              className={`h-1.5 rounded-full transition-all ${
                idx === sceneIdx ? "w-5 bg-[#FF0000]" : "w-1.5 bg-[#232328] hover:bg-[#5A5A62]"
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <div className="min-h-screen relative overflow-x-clip bg-[#0B0B0D] text-white">
      <div className="blob w-[640px] h-[640px] bg-[#FF0000]/10 top-[-250px] left-[-250px]" aria-hidden="true" />
      <div className="blob w-[700px] h-[700px] bg-[#FF0000]/[0.07] bottom-[-300px] right-[-300px]" aria-hidden="true" />
      <div className="absolute inset-x-0 top-0 h-[560px] bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,rgba(255,0,0,0.10),transparent)] pointer-events-none" aria-hidden="true" />

      <PublicNavbar />

      <main className="relative">
        {/* ---------- Hero ---------- */}
        <section id="hero" className="relative pt-28 sm:pt-36 pb-20 px-4 sm:px-8">
          <div className="max-w-6xl mx-auto">
            {/* Top Visual Stage: Live Animated Mimo Code Screen (Left) + Founder Portrait (Right) */}
            <div className="grid lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
              {/* Left: Animated Live Coding Screen */}
              <motion.div
                initial={{ opacity: 0, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.75, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
                className="lg:col-span-8 relative"
              >
                <div className="absolute -inset-6 bg-[radial-gradient(ellipse_at_center,rgba(255,0,0,0.14),transparent_68%)] pointer-events-none" aria-hidden="true" />
                <HeroLiveCoding />
              </motion.div>

              {/* Right: Framed Hero Portrait */}
              <motion.div
                initial={{ opacity: 0, scale: 0.96, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.25, ease: [0.22, 1, 0.36, 1] }}
                className="lg:col-span-4 relative max-w-sm mx-auto lg:max-w-none w-full"
              >
                <div className="absolute -inset-4 rounded-[28px] bg-[radial-gradient(ellipse_at_center,rgba(255,0,0,0.22),transparent_70%)] blur-2xl pointer-events-none" aria-hidden="true" />
                <div className="relative h-full rounded-[24px] border border-[#232328] bg-[#141417]/80 p-2.5 shadow-[0_32px_90px_-25px_rgba(0,0,0,0.9),0_0_50px_-20px_rgba(255,0,0,0.25)]">
                  <div className="relative h-full min-h-[300px] overflow-hidden rounded-[18px] bg-[#0B0B0D]">
                    <img
                      src="/founder-hero.jpg"
                      alt="MIMOX BUILDER AI — Mimo Code Engine"
                      className="h-full w-full object-cover object-top"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B0D] via-[#0B0B0D]/20 to-transparent" />
                    <div className="absolute bottom-3 inset-x-3 glass rounded-xl p-3 flex items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-7 h-7 shrink-0 rounded-lg bg-[#FF0000]/15 border border-[#FF0000]/30 flex items-center justify-center">
                          <Sparkles className="w-3.5 h-3.5 text-[#FF0000]" />
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">Mimo Code Engine</p>
                          <p className="text-[10.5px] text-[#8A8A94] truncate">AI Architect</p>
                        </div>
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#00FF88]/25 bg-[#00FF88]/10 px-2 py-0.5 text-[10px] font-semibold text-[#00FF88]">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#00FF88] animate-pulse" /> Online
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>
            </div>

            {/* Bottom: Hero Copy + CTAs + Metrics */}
            <div className="max-w-4xl mx-auto text-center mt-14 sm:mt-16">
              <motion.div variants={fadeUp} custom={0} initial="hidden" animate="show">
                <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#FF0000]/10 border border-[#FF0000]/25 text-[#FF5555] text-xs font-semibold tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-[#FF0000] animate-pulse" />
                  MIMO CODE ENGINE POWERED
                </span>
              </motion.div>
              <motion.h1
                variants={fadeUp} custom={1} initial="hidden" animate="show"
                className="text-4xl sm:text-6xl xl:text-[64px] font-extrabold tracking-tight leading-[1.05] mt-6"
              >
                Build real software<br />
                <span className="text-gradient-accent">with AI in the browser</span>
              </motion.h1>
              <motion.p
                variants={fadeUp} custom={2} initial="hidden" animate="show"
                className="text-base sm:text-lg text-[#8A8A94] max-w-2xl mx-auto mt-6 leading-relaxed"
              >
                MIMOX BUILDER AI is a next-generation development platform powered by the Mimo Code
                engine. Create, edit, run in a real terminal, preview live, and export — all in one workspace.
              </motion.p>
              <motion.div
                variants={fadeUp} custom={3} initial="hidden" animate="show"
                className="flex flex-col sm:flex-row gap-3.5 justify-center mt-8"
              >
                <Link href="/register" className="btn btn-primary btn-lg px-8 py-4 inline-flex items-center justify-center gap-2 shadow-[0_12px_36px_-10px_rgba(255,0,0,0.6)]">
                  Get Started Free <ArrowRight className="w-5 h-5" />
                </Link>
                <a
                  href="/api/auth/google"
                  className="btn btn-outline btn-lg px-8 py-4 inline-flex items-center justify-center gap-2.5 bg-[#141417]/70 hover:bg-[#141417]"
                >
                  <GoogleIcon className="w-5 h-5" /> Sign in with Google
                </a>
              </motion.div>
              <motion.p variants={fadeUp} custom={4} initial="hidden" animate="show" className="text-xs text-[#5A5A62] mt-4">
                Free to start · No credit card required · Instant cloud workspace
              </motion.p>

              <motion.div
                variants={fadeUp} custom={5} initial="hidden" animate="show"
                className="mt-12 grid grid-cols-3 gap-6 max-w-xl mx-auto border-t border-[#232328]/70 pt-8"
              >
                {[
                  { value: "10k+", label: "Projects built" },
                  { value: "99.9%", label: "Uptime guarantee" },
                  { value: "<60s", label: "Idea to deploy" },
                ].map((s) => (
                  <div key={s.label}>
                    <div className="text-2xl sm:text-3xl font-bold text-gradient">{s.value}</div>
                    <div className="text-xs sm:text-sm text-[#8A8A94] mt-1">{s.label}</div>
                  </div>
                ))}
              </motion.div>
            </div>

            <div className="max-w-5xl mx-auto mt-16 sm:mt-20 px-1 sm:px-4">
              <ShowcasePreview />
            </div>
          </div>
        </section>

        {/* ---------- Tech strip ---------- */}
        <section className="relative px-4 sm:px-8 py-10 border-y border-[#232328]/50 bg-[#141417]/40">
          <div className="max-w-6xl mx-auto">
            <Reveal>
              <p className="text-center text-xs font-semibold uppercase tracking-[0.18em] text-[#5A5A62] mb-7">
                Built on a modern stack
              </p>
            </Reveal>
            <div className="flex flex-wrap justify-center gap-x-10 gap-y-5">
              {techStack.map((tech, i) => (
                <Reveal key={tech.name} index={i}>
                  <span className="inline-flex items-center gap-2.5 text-sm font-medium text-[#8A8A94] hover:text-white transition-colors">
                    <tech.icon className={`w-4.5 h-4.5 w-5 h-5 ${tech.name === "Mimo Code" ? "text-[#FF0000]" : "text-[#5A5A62]"}`} />
                    {tech.name}
                  </span>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- Features ---------- */}
        <section id="features" className="relative px-4 sm:px-8 py-24 sm:py-32">
          <div className="max-w-6xl mx-auto">
            <Reveal>
              <div className="section-header">
                <h2>Everything you need to build</h2>
                <p>Professional tools for modern development, all in your browser.</p>
              </div>
            </Reveal>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {features.map((f, i) => (
                <Reveal key={f.title} index={i % 3}>
                  <div className="card-modern p-7 h-full group">
                    <div className="w-12 h-12 rounded-xl flex items-center justify-center mb-6 bg-[#FF0000]/10 border border-[#FF0000]/20 text-[#FF0000] transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                      <f.icon className="w-6 h-6" />
                    </div>
                    <h3 className="text-lg font-semibold mb-2.5">{f.title}</h3>
                    <p className="text-[#8A8A94] text-sm leading-relaxed">{f.desc}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- Platform showcase ---------- */}
        <section id="showcase" className="relative px-4 sm:px-8 py-24 sm:py-32 bg-[#141417]/50 border-y border-[#232328]/50 overflow-hidden">
          <div className="blob w-[560px] h-[560px] bg-[#FF0000]/[0.07] top-[-120px] right-[-160px]" aria-hidden="true" />
          <div className="max-w-6xl mx-auto relative">
            <div className="grid lg:grid-cols-2 gap-14 items-center">
              <div>
                <Reveal>
                  <span className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-[#FF5555] uppercase">
                    <span className="w-6 h-px bg-[#FF0000]" /> The Platform
                  </span>
                  <h2 className="text-4xl sm:text-5xl font-extrabold tracking-tight mt-5 leading-tight">
                    Your entire workflow,<br />one workspace
                  </h2>
                  <p className="text-[#8A8A94] text-lg leading-relaxed mt-5 max-w-lg">
                    From the first prompt to a running deployment, MIMOX keeps your editor,
                    terminal, AI activity, and projects together — authenticated, organized,
                    and ready anywhere.
                  </p>
                </Reveal>
                <div className="grid sm:grid-cols-2 gap-4 mt-10">
                  {capabilities.map((c, i) => (
                    <Reveal key={c.title} index={i % 2}>
                      <div className="flex gap-3.5 p-4 rounded-xl border border-[#232328] bg-[#0B0B0D]/80 hover:border-[#FF0000]/40 transition-colors group">
                        <span className="w-10 h-10 rounded-lg bg-[#FF0000]/10 border border-[#FF0000]/20 flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform">
                          <c.icon className="w-5 h-5 text-[#FF0000]" />
                        </span>
                        <span>
                          <span className="block text-sm font-semibold text-white">{c.title}</span>
                          <span className="block text-[13px] text-[#8A8A94] mt-0.5 leading-relaxed">{c.desc}</span>
                        </span>
                      </div>
                    </Reveal>
                  ))}
                </div>
                <Reveal index={2}>
                  <Link href="/register" className="inline-flex items-center gap-2 mt-9 text-[#FF0000] font-semibold hover:text-[#FF3333] transition-colors group">
                    Start building today
                    <ChevronRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                  </Link>
                </Reveal>
              </div>

              <Reveal index={1}>
                <div className="relative rounded-2xl border border-[#232328] bg-[#0B0B0D] overflow-hidden shadow-[0_30px_90px_-30px_rgba(255,0,0,0.2)]">
                  <div className="h-10 border-b border-[#232328] bg-[#141417] flex items-center justify-between px-4">
                    <div className="flex gap-1.5">
                      <span className="w-3 h-3 rounded-full bg-[#FF0000]" />
                      <span className="w-3 h-3 rounded-full bg-[#3A3A40]" />
                      <span className="w-3 h-3 rounded-full bg-[#3A3A40]" />
                    </div>
                    <span className="text-xs text-[#8A8A94] font-mono">workspace — index.html</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#00FF88]/10 border border-[#00FF88]/25 text-[#00FF88] uppercase tracking-wider">Running</span>
                  </div>
                  <pre className="p-5 font-mono text-[12px] sm:text-[13px] leading-relaxed overflow-x-auto text-[#A1A1AA]">
{`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>MIMOX Project</title>
</head>
<body>
  <h1 class="text-[#FF0000]">Hello, MIMOX!</h1>
  <p>Built with Kilo Code AI</p>
</body>
</html>`}
                  </pre>
                  <div className="border-t border-[#232328] bg-[#141417]/70 px-4 py-3 flex items-center gap-3 text-xs text-[#8A8A94]">
                    <Terminal className="w-4 h-4 text-[#FF0000]" />
                    <span className="font-mono truncate">$ npm run dev — ready on :3000</span>
                    <span className="ml-auto w-2 h-2 rounded-full bg-[#00FF88] animate-pulse shrink-0" />
                  </div>
                </div>
              </Reveal>
            </div>
          </div>
        </section>

        {/* ---------- How it works ---------- */}
        <section id="how-it-works" className="relative px-4 sm:px-8 py-24 sm:py-32">
          <div className="max-w-6xl mx-auto">
            <Reveal>
              <div className="section-header">
                <h2>From idea to deployment in minutes</h2>
                <p>A streamlined, stable workflow for modern developers.</p>
              </div>
            </Reveal>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {steps.map((s, i) => (
                <Reveal key={s.step} index={i}>
                  <div className="card-modern p-7 h-full group relative">
                    <span className="absolute top-5 right-6 text-4xl font-extrabold text-[#232328] group-hover:text-[#FF0000]/25 transition-colors select-none">
                      {s.step}
                    </span>
                    <div className="w-11 h-11 rounded-lg flex items-center justify-center bg-[#FF0000]/10 border border-[#FF0000]/25 text-[#FF0000] mb-5 group-hover:scale-110 transition-transform">
                      <s.icon className="w-5 h-5" />
                    </div>
                    <h3 className="font-semibold text-white mb-2">{s.title}</h3>
                    <p className="text-sm text-[#8A8A94] leading-relaxed">{s.desc}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- Pricing ---------- */}
        <section id="pricing" className="relative px-4 sm:px-8 py-24 sm:py-32 bg-[#141417]/40 border-y border-[#232328]/60 overflow-hidden">
          <div className="max-w-6xl mx-auto relative">
            <Reveal>
              <div className="section-header">
                <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#FF0000]/10 border border-[#FF0000]/25 text-[#FF5555] text-[11px] font-semibold uppercase tracking-widest mb-4">
                  Pricing
                </span>
                <h2>Simple, transparent pricing</h2>
                <p>Choose the plan that fits your development needs.</p>
              </div>
            </Reveal>
            <div className="grid md:grid-cols-3 gap-6 items-stretch mt-4">
              {pricing.map((plan, i) => (
                <Reveal key={plan.name} index={i} className="h-full">
                  <div
                    className={`group relative rounded-[22px] p-8 h-full flex flex-col transition-all duration-300 hover:-translate-y-1.5 ${
                      plan.popular
                        ? "bg-gradient-to-b from-[#1A1416] to-[#0B0B0D] border-2 border-[#FF0000] shadow-[0_24px_70px_-20px_rgba(255,0,0,0.4)]"
                        : "bg-[#0B0B0D]/90 border border-[#232328] hover:border-[#FF0000]/45 hover:shadow-[0_20px_60px_-25px_rgba(255,0,0,0.25)]"
                    }`}
                  >
                    {plan.popular && (
                      <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1 bg-gradient-to-r from-[#FF0000] to-[#FF3333] text-white text-[11px] font-bold rounded-full uppercase tracking-wider whitespace-nowrap shadow-[0_6px_20px_-4px_rgba(255,0,0,0.7)]">
                        Most Popular
                      </div>
                    )}
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-bold text-white">{plan.name}</h3>
                      {plan.popular && <Sparkles className="w-4 h-4 text-[#FF0000]" />}
                    </div>
                    <div className="mt-5 mb-2 flex items-baseline gap-1">
                      <span className="text-5xl font-extrabold tracking-tight text-gradient">{plan.price}</span>
                      <span className="text-[#8A8A94] text-sm font-medium">/month</span>
                    </div>
                    <p className="text-sm text-[#8A8A94] mb-7">{plan.desc}</p>
                    <div className="h-px w-full bg-white/[0.06] mb-6" />
                    <ul className="space-y-3.5 mb-9 flex-1">
                      {plan.features.map((f) => (
                        <li key={f} className="flex items-center gap-3 text-sm text-[#E0E0E5]">
                          <span className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${
                            plan.popular
                              ? "bg-[#FF0000]/20 border border-[#FF0000]/40"
                              : "bg-white/[0.05] border border-white/[0.1]"
                          }`}>
                            <Check className={`w-3 h-3 ${plan.popular ? "text-[#FF5555]" : "text-[#FF0000]"}`} />
                          </span>
                          {f}
                        </li>
                      ))}
                    </ul>
                    <Link
                      href="/register"
                      className={`w-full py-3.5 rounded-xl font-semibold text-sm inline-flex items-center justify-center gap-2 transition-all duration-200 ${
                        plan.popular
                          ? "bg-gradient-to-r from-[#FF0000] to-[#FF3333] text-white hover:brightness-110 shadow-[0_10px_30px_-8px_rgba(255,0,0,0.6)]"
                          : "bg-[#141417] border border-[#232328] text-white hover:border-[#FF0000]/60 hover:bg-[#FF0000]/10"
                      }`}
                    >
                      {plan.popular ? "Get Started Pro" : `Choose ${plan.name}`}
                      <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* ---------- CTA ---------- */}
        <section className="relative px-4 sm:px-8 py-24 sm:py-32">
          <div className="max-w-4xl mx-auto">
            <Reveal>
              <div className="card-modern p-10 sm:p-16 relative overflow-hidden text-center">
                <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,0,0,0.12),transparent_60%)] pointer-events-none" />
                <div className="relative">
                  <div className="flex justify-center mb-7">
                    <Logo size={52} variant="mark" />
                  </div>
                  <h2 className="text-3xl md:text-5xl font-extrabold tracking-tight mb-5">
                    Ready to <span className="text-gradient-accent">build?</span>
                  </h2>
                  <p className="text-lg text-[#8A8A94] mb-10 max-w-xl mx-auto leading-relaxed">
                    Join developers building with MIMOX BUILDER AI and the Mimo Code engine.
                    Sign in with Google and ship your first project today.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-3.5 justify-center">
                    <Link href="/register" className="btn btn-primary btn-lg px-9 py-4 inline-flex items-center justify-center gap-2">
                      Get Started Free <ArrowRight className="w-5 h-5" />
                    </Link>
                    <a
                      href="/api/auth/google"
                      className="btn btn-outline btn-lg px-9 py-4 inline-flex items-center justify-center gap-2.5 bg-[#141417]/60"
                    >
                      <GoogleIcon className="w-5 h-5" /> Sign in with Google
                    </a>
                  </div>
                </div>
              </div>
            </Reveal>
          </div>
        </section>
      </main>

      {/* ---------- Footer ---------- */}
      <footer className="relative border-t border-[#232328]/60 bg-[#141417]/60">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 pt-16 pb-8">
          <div className="grid gap-12 md:grid-cols-12 mb-12">
            <div className="md:col-span-5">
              <div className="flex items-center gap-2.5 mb-4">
                <Logo size={30} variant="mark" />
                <span className="text-lg font-bold tracking-tight">
                  MIMOX <span className="text-gradient-accent">BUILDER AI</span>
                </span>
              </div>
              <p className="text-[#8A8A94] text-sm leading-relaxed max-w-sm">
                Professional AI-powered development platform. Build, edit, run, and test real
                software in your browser.
              </p>
              <div className="flex items-center gap-2 mt-6 text-xs text-[#5A5A62]">
                <ShieldCheck className="w-4 h-4 text-[#FF0000]" />
                Secure Google authentication · Isolated workspaces
              </div>
            </div>
            <nav className="md:col-span-2" aria-label="Product">
              <h4 className="font-semibold text-white mb-5 text-sm">Product</h4>
              <ul className="space-y-3 text-sm text-[#8A8A94]">
                <li><Link href="/#features" className="hover:text-white transition-colors">Features</Link></li>
                <li><Link href="/#showcase" className="hover:text-white transition-colors">Platform</Link></li>
                <li><Link href="/#how-it-works" className="hover:text-white transition-colors">How It Works</Link></li>
                <li><Link href="/#pricing" className="hover:text-white transition-colors">Pricing</Link></li>
              </ul>
            </nav>
            <nav className="md:col-span-2" aria-label="Account">
              <h4 className="font-semibold text-white mb-5 text-sm">Account</h4>
              <ul className="space-y-3 text-sm text-[#8A8A94]">
                <li><Link href="/register" className="hover:text-white transition-colors">Get Started</Link></li>
                <li><Link href="/login" className="hover:text-white transition-colors">Sign In</Link></li>
                <li><a href="/api/auth/google" className="hover:text-white transition-colors">Google Sign-In</a></li>
                <li><Link href="/dashboard" className="hover:text-white transition-colors">Dashboard</Link></li>
              </ul>
            </nav>
            <nav className="md:col-span-3" aria-label="Company">
              <h4 className="font-semibold text-white mb-5 text-sm">Company</h4>
              <ul className="space-y-3 text-sm text-[#8A8A94]">
                <li><Link href="/#hero" className="hover:text-white transition-colors">About</Link></li>
                <li><Link href="/#pricing" className="hover:text-white transition-colors">Pricing</Link></li>
                <li><Link href="/#features" className="hover:text-white transition-colors">Capabilities</Link></li>
              </ul>
            </nav>
          </div>
          <div className="border-t border-[#232328]/60 pt-7 flex flex-col sm:flex-row items-center justify-between gap-3">
            <p className="text-xs text-[#5A5A62]">© {new Date().getFullYear()} MIMOX BUILDER AI. All rights reserved.</p>
            <p className="text-xs text-[#5A5A62] font-mono">Powered by the Mimo Code engine</p>
          </div>
        </div>
      </footer>
    </div>
  );
}

