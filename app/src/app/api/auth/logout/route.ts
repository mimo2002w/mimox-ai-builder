import { clearAuthCookies } from "@/lib/auth-crypto";
import { getCurrentUser } from "@/lib/auth-db";
import { success } from "@/lib/response";
import { auditLog } from "@/lib/audit";

export async function POST() {
  const user = await getCurrentUser();
  if (user) {
    await auditLog({
      userId: user.id,
      action: "auth.logout",
      entityType: "user",
      entityId: user.id,
    }).catch(() => {});
  }
  await clearAuthCookies();
  return success({ message: "Logged out" });
}
