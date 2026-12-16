import { clearAuthCookies } from "@/lib/auth-crypto";
import { success } from "@/lib/response";

export async function POST() {
  await clearAuthCookies();
  return success({ message: "Logged out" });
}
