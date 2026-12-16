import { NextRequest } from "next/server";
import { googleSignInRedirect, googleSignInJson } from "@/lib/google-oauth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return googleSignInRedirect(req);
}

export async function POST(req: NextRequest) {
  return googleSignInJson(req);
}
