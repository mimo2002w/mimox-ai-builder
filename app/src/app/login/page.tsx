"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Logo from "@/components/Logo";
import GoogleIcon from "@/components/GoogleIcon";
import { fetchSessionUser, startGoogleSignIn } from "@/lib/auth-client";
import { Lock, Mail, ArrowRight, AlertCircle, Home } from "lucide-react";
import { MimoxSpinner } from "@/components/LoadingIndicator";

const OAUTH_ERRORS: Record<string, string> = {
  google_not_configured: "Google sign-in isn't configured on this deployment yet. Please use email sign-in below.",
  google_failed: "Google sign-in didn't complete. Please try again or use email sign-in.",
};

function safeNextPath(raw: string | null): string {
  if (raw && raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "/dashboard";
}

export default function LoginPage() {
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [form, setForm] = useState({ email: "", password: "" });

  // Read ?next= / ?error= once on mount (client initializers are SSR-guarded).
  const [nextPath] = useState(() =>
    typeof window === "undefined" ? "/dashboard" : safeNextPath(new URLSearchParams(window.location.search).get("next"))
  );
  const [error, setError] = useState(() => {
    if (typeof window === "undefined") return "";
    const code = new URLSearchParams(window.location.search).get("error");
    return code ? OAUTH_ERRORS[code] || "Sign-in failed. Please try again." : "";
  });

  useEffect(() => {
    // Already authenticated -> straight to the dashboard (full reload so the
    // middleware/session state is re-evaluated server-side).
    fetchSessionUser().then((me) => {
      if (me) window.location.href = "/dashboard"; // eslint-disable-line @next/next/no-location-assign-relative-destination
    });
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Login failed");
        return;
      }
      window.location.href = nextPath;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Login failed");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = () => {
    setGoogleLoading(true);
    startGoogleSignIn();
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 relative overflow-hidden bg-[#0B0B0D]">
      <div className="blob animate-float w-[700px] h-[700px] bg-[#FF0000]/10 top-[-280px] left-[-280px]"></div>
      <div className="blob animate-float-delayed w-[600px] h-[600px] bg-[#8B0000]/08 bottom-[-240px] right-[-240px]"></div>

      <div className="relative z-10 w-full max-w-md animate-fade-in-up">
        <Link href="/" className="inline-flex items-center gap-2 text-sm text-[#8A8A94] hover:text-white transition-colors mb-5 ml-1">
          <Home className="w-4 h-4" /> Back to home
        </Link>
        <div className="glass p-8 md:p-12 rounded-[24px] border border-[#232328]/60 shadow-[0_0_40px_-15px_rgba(0,0,0,0.5)]">
          <div className="flex justify-center mb-8">
            <Link href="/" aria-label="MIMOX BUILDER AI home"><Logo size={48} variant="mark" /></Link>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-center text-gradient mb-2">Welcome back</h1>
          <p className="text-center text-[#8A8A94] text-sm mb-10">Sign in to MIMOX BUILDER AI</p>

          {error && (
            <div className="mb-6 p-3.5 rounded-lg bg-[#FF0000]/08 border border-[#FF0000]/20 text-sm text-[#FF5555] flex items-center gap-2 animate-fade-in" role="alert">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {/* Google Sign-In */}
          <button
            onClick={handleGoogleLogin}
            disabled={googleLoading || loading}
            className="w-full mb-6 btn btn-outline btn-md py-3.5 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2.5 bg-[#141417]/60"
          >
            {googleLoading ? <MimoxSpinner size={16} /> : <GoogleIcon className="w-5 h-5" />}
            {googleLoading ? "Redirecting to Google…" : "Continue with Google"}
          </button>

          <div className="relative mb-6">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-[#232328]"></span>
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-[#0B0B0D] px-2 text-[#5A5A62]">Or continue with email</span>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-xs font-medium text-[#5A5A62] mb-2 uppercase tracking-wider">Email Address</label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-3.5 w-4 h-4 text-[#5A5A62]" />
                <input
                  type="email"
                  placeholder="name@company.com"
                  className="input w-full pl-10 pr-4 py-3.5"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#5A5A62] mb-2 uppercase tracking-wider">Password</label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-3.5 w-4 h-4 text-[#5A5A62]" />
                <input
                  type="password"
                  placeholder="••••••••"
                  className="input w-full pl-10 pr-4 py-3.5"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary btn-md w-full py-3.5 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading ? <MimoxSpinner size={16} /> : <>Sign in <ArrowRight className="w-4 h-4" /></>}
            </button>
          </form>

          <p className="mt-8 text-center text-sm text-[#8A8A94]">
            Don&apos;t have an account?{" "}
            <Link
              href="/register"
              className="text-[#FF0000] hover:text-[#FF3333] underline-offset-4 hover:underline font-medium"
            >
              Create account
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
