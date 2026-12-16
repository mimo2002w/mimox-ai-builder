import { NextRequest } from "next/server";
import { handleGoogleCallback } from "@/lib/google-oauth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return handleGoogleCallback(req);
}
