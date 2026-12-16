"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Logo from "@/components/Logo";
import GoogleIcon from "@/components/GoogleIcon";
import { fetchSessionUser, startGoogleSignIn } from "@/lib/auth-client";
import { User, Mail, Lock, ArrowRight, AlertCircle, Home } from "lucide-react";
import { MimoxSpinner } from "@/components/LoadingIndicator";
import { useRouter } from "next/navigation";

export default function RegisterPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState<"form" | "success">("form");
  const [form, setForm] = useState({ name: "", email: "", password: "", confirmPassword: "" });

  useEffect(() => {
    fetchSessionUser().then((me) => { if (me) window.location.href = "/dashboard"; }); // eslint-disable-line @next/next/no-location-assign-relative-destination
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (form.password !== form.confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    if (form.password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.email,
          password: form.password,
          name: form.name || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || data.details?.["email"]?.[0] || "Registration failed");
        return;
      }
      setStep("success");
      setTimeout(() => {
        router.push("/login");
      }, 1500);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Registration failed");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleRegister = () => {
    setGoogleLoading(true);
    startGoogleSignIn();
  };

  if (step === "success") {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 relative overflow-hidden bg-[#0B0B0D]">
        <div className="blob animate-float w-[700px] h-[700px] bg-[#FF0000]/10 top-[-280px] left-[-280px]"></div>
        <div className="blob animate-float-delayed w-[600px] h-[600px] bg-[#8B0000]/08 bottom-[-240px] right-[-240px]"></div>

        <div className="relative z-10 w-full max-w-md animate-fade-in-up">
          <div className="glass p-8 md:p-12 rounded-[24px] border border-[#232328]/60 shadow-[0_0_40px_-15px_rgba(0,0,0,0.5)] text-center">
            <div className="flex justify-center mb-6">
              <div className="w-16 h-16 rounded-full bg-[#FF0000]/20 flex items-center justify-center mx-auto mb-4">
                <span className="text-[#FF0000] text-2xl font-bold">✓</span>
              </div>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold text-gradient mb-2">Account Created</h1>
            <p className="text-center text-[#8A8A94] text-sm mb-8">
              Welcome to MIMOX BUILDER AI. Redirecting you to sign in…
            </p>
            <Link
              href="/login"
              className="btn btn-primary btn-md w-full py-3.5"
            >
              Go to Sign In
            </Link>
          </div>
        </div>
      </div>
    );
  }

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
          <h1 className="text-2xl md:text-3xl font-bold text-center text-gradient mb-2">Create Account</h1>
          <p className="text-center text-[#8A8A94] text-sm mb-10">Join MIMOX BUILDER AI</p>

          {error && (
            <div className="mb-6 p-3.5 rounded-lg bg-[#FF0000]/08 border border-[#FF0000]/20 text-sm text-[#FF5555] flex items-center gap-2 animate-fade-in" role="alert">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {/* Google Sign-Up */}
          <button
            onClick={handleGoogleRegister}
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
              <span className="bg-[#0B0B0D] px-2 text-[#5A5A62]">Or create with email</span>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-xs font-medium text-[#5A5A62] mb-2 uppercase tracking-wider">Full Name</label>
              <div className="relative">
                <User className="absolute left-3.5 top-3.5 w-4 h-4 text-[#5A5A62]" />
                <input
                  type="text"
                  placeholder="John Developer"
                  className="input w-full pl-10 pr-4 py-3.5"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
            </div>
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
            <div>
              <label className="block text-xs font-medium text-[#5A5A62] mb-2 uppercase tracking-wider">Confirm Password</label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-3.5 w-4 h-4 text-[#5A5A62]" />
                <input
                  type="password"
                  placeholder="••••••••"
                  className="input w-full pl-10 pr-4 py-3.5"
                  value={form.confirmPassword}
                  onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })}
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary btn-md w-full py-3.5 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {loading ? <MimoxSpinner size={16} /> : <>Create Account <ArrowRight className="w-4 h-4" /></>}
            </button>
          </form>

          <p className="mt-8 text-center text-sm text-[#8A8A94]">
            Already have an account?{" "}
            <Link
              href="/login"
              className="text-[#FF0000] hover:text-[#FF3333] underline-offset-4 hover:underline font-medium"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
