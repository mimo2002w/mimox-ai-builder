export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: string;
}

/** Fetches the current session user from the existing /api/auth/me endpoint. */
export async function fetchSessionUser(): Promise<SessionUser | null> {
  try {
    const res = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    return (data?.data?.user as SessionUser) ?? null;
  } catch {
    return null;
  }
}

/** Secure logout via the existing /api/auth/logout endpoint (clears cookies). */
export async function logout(): Promise<void> {
  try {
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
  } catch {
    // Cookies are cleared server-side; even if the request fails we still
    // navigate away from the protected UI.
  }
}

/** Starts the Google OAuth flow (full-page redirect to the consent screen). */
export function startGoogleSignIn(): void {
  // Full-page redirect to the OAuth endpoint (external consent flow).
  window.location.href = "/api/auth/google"; // eslint-disable-line @next/next/no-location-assign-relative-destination
}

export function displayName(user: SessionUser | null | undefined): string {
  if (!user) return "Account";
  return user.name?.trim() || user.email.split("@")[0] || "Account";
}

export function initials(user: SessionUser | null | undefined): string {
  const name = displayName(user);
  const parts = name.replace(/[@._-]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0]?.[0] || user?.email?.[0] || "U").toUpperCase();
}
