"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import UserAvatar from "@/components/UserAvatar";
import { displayName, fetchSessionUser, logout as logoutRequest, type SessionUser } from "@/lib/auth-client";
import { User, Palette, Bell, Lock, LogOut, ArrowRight, Bot, Check } from "lucide-react";

export default function SettingsPage() {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchSessionUser().then((me) => { if (!cancelled) setUser(me); });
    return () => { cancelled = true; };
  }, []);

  const handleSignOut = async () => {
    setSigningOut(true);
    await logoutRequest();
    router.push("/");
    router.refresh();
  };

  return (
    <div className="flex flex-col">
      <main className="flex-1 p-6">
        <div className="max-w-3xl mx-auto">
          <div className="mb-8 animate-fade-in-up">
            <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
            <p className="text-[#8A8A94] text-sm mt-1">Manage your account and preferences.</p>
          </div>

          <div className="card-modern p-8 animate-fade-in-up delay-100">
            <div className="flex items-center gap-3 mb-8">
              <UserAvatar user={user} size="lg" />
              <div className="min-w-0">
                <h3 className="font-semibold text-[#E0E0E5] truncate">{displayName(user)}</h3>
                <p className="text-xs text-[#8A8A94] truncate">{user?.email ?? "Signed in account"}</p>
              </div>
              <span className="ml-auto text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#FF0000]/10 border border-[#FF0000]/25 text-[#FF0000] shrink-0">
                {user?.role === "ADMIN" ? "Administrator" : "Developer"}
              </span>
            </div>

            <div className="space-y-6">
              <div className="border-b border-[#232328] pb-6">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <User className="w-5 h-5 text-[#FF0000]" />
                    <div>
                      <h4 className="font-medium text-[#8A8A94]">Display Name</h4>
                      <p className="text-xs text-[#5A5A62]">Your public display name</p>
                    </div>
                  </div>
                  <input className="w-full bg-[#0B0B0D] border border-[#232328] rounded-lg p-2.5 text-[#E0E0E5] placeholder-[#5A5A62] focus:border-[#FF0000] focus:outline-none max-w-md" defaultValue={user?.name || displayName(user)} key={user?.id ?? "anon"} />
                </div>
              </div>

              <div className="border-b border-[#232328] pb-6">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <Palette className="w-5 h-5 text-[#FF0000]" />
                    <div>
                      <h4 className="font-medium text-[#8A8A94]">Theme</h4>
                      <p className="text-xs text-[#5A5A62]">Choose your interface theme</p>
                    </div>
                  </div>
                  <select className="bg-[#0B0B0D] border border-[#232328] rounded-lg p-2.5 text-[#E0E0E5] focus:border-[#FF0000] focus:outline-none max-w-sm">
                    <option>Red & Black (default)</option>
                  </select>
                </div>
              </div>

              <div className="border-b border-[#232328] pb-6">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <Bell className="w-5 h-5 text-[#FF0000]" />
                    <div>
                      <h4 className="font-medium text-[#8A8A94]">Notifications</h4>
                      <p className="text-xs text-[#5A5A62]">Receive updates about your projects</p>
                    </div>
                  </div>
                  <div className="relative">
                    <input type="checkbox" className="peer sr-only" />
                    <div className="w-11 h-6 rounded-full bg-[#232328] peer-checked:bg-[#FF0000] transition-colors duration-300">
                      <div className="w-4 h-4 rounded-full bg-white absolute left-1 top-1 peer-checked:right-1 transition-transform duration-300" />
                    </div>
                  </div>
                </div>
              </div>

              <div className="border-b border-[#232328] pb-6">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <Lock className="w-5 h-5 text-[#FF0000]" />
                    <div>
                      <h4 className="font-medium text-[#8A8A94]">Security</h4>
                      <p className="text-xs text-[#5A5A62]">Change password and security settings</p>
                    </div>
                  </div>
                  <Link href="#" className="text-sm text-[#FF0000] hover:text-[#FF3333] font-medium">
                    Change Password <ArrowRight className="w-3 h-3 ml-1" />
                  </Link>
                </div>
              </div>

              <div className="border-b border-[#232328] pb-6">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <Bot className="w-5 h-5 text-[#FF0000]" />
                    <div>
                      <h4 className="font-medium text-[#8A8A94]">AI Model</h4>
                      <p className="text-xs text-[#5A5A62]">اختر النموذج الافتراضي لوكيل MIMOX AI (نماذج مجانية فقط)</p>
                    </div>
                  </div>
                  <select
                    defaultValue="kilo-auto/free"
                    onChange={(e) => {
                      try { window.localStorage.setItem("mimox-agent-model", e.target.value); } catch {}
                    }}
                    className="bg-[#0B0B0D] border border-[#232328] rounded-lg p-2.5 text-[#E0E0E5] focus:border-[#FF0000] focus:outline-none max-w-sm"
                  >
                    <option value="kilo-auto/free">kilo-auto/free (افتراضي — مجاني)</option>
                    <option value="meta/muse-ember-1.1:free">meta/muse-ember-1.1:free (مجاني)</option>
                    <option value="nvidia/nemotron-3.5-lightning:free">nvidia/nemotron-3.5-lightning:free (مجاني)</option>
                    <option value="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free">nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free (مجاني)</option>
                    <option value="z-ai/glm-5.3:free">z-ai/glm-5.3:free (مجاني)</option>
                  </select>
                </div>
              </div>

              <div className="pt-6">
                <button
                  onClick={handleSignOut}
                  disabled={signingOut}
                  className="flex items-center gap-2 px-4 py-2.5 text-sm text-[#FF0000] hover:bg-[#FF0000]/10 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <LogOut className="w-4 h-4" />
                  {signingOut ? "Signing out…" : "Sign Out"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
