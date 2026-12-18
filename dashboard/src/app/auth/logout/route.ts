import { type NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, cognito } from "@/lib/auth";

export async function GET(request: NextRequest) {
  const c = cognito();
  if (!c) return NextResponse.redirect(new URL("/", request.url));
  // Ends Cognito's own session too; otherwise the next visit signs in silently.
  const url = new URL("/logout", c.domain);
  url.search = new URLSearchParams({ client_id: c.clientId, logout_uri: `${c.appUrl}/` }).toString();
  const res = NextResponse.redirect(url);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
