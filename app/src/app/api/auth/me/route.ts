import { getCurrentUser } from "@/lib/auth-db";
import { clearAuthCookies } from "@/lib/auth-crypto";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/response";
import { updateProfileSchema } from "@/lib/validate";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return error("Not authenticated", 401);
    }
    return success({ user });
  } catch (e: any) {
    return error(e.message || "Failed to get user", 500);
  }
}

export async function POST() {
  await clearAuthCookies();
  return success({ message: "Logged out" });
}

/** PATCH /api/auth/me — update the current user's profile (display name). */
export async function PATCH(req: Request) {
  const current = await getCurrentUser();
  if (!current) return error("Not authenticated", 401);

  const body = await req.json().catch(() => ({}));
  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) return error("Name must be 1-80 characters", 400);

  const updated: any = await prisma.user.update({
    where: { id: current.id },
    data: { name: parsed.data.name },
  });

  return success({
    user: {
      id: updated.id,
      email: updated.email,
      name: updated.name,
      image: updated.image ?? null,
      role: updated.role,
    },
  });
}
