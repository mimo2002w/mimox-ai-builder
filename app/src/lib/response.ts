import { NextResponse } from "next/server";

export function success(data: unknown, status = 200) {
  return NextResponse.json({ ok: true, data }, { status });
}

export function error(message: string, status = 400, details?: unknown) {
  return NextResponse.json({ ok: false, error: message, ...(details ? { details } : {}) }, { status });
}

export async function handleAuth(fn: (user: { id: string; email: string; name: string | null; role: string }) => Promise<NextResponse>) {
  const { requireAuth } = await import("@/lib/auth-db");
  try {
    const user = await requireAuth();
    return await fn(user);
  } catch (e: any) {
    const status = e?.status === 401 ? 401 : 500;
    return error(e?.message || (status === 401 ? "Unauthorized" : "Internal Server Error"), status);
  }
}
