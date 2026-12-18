// Starts sign-in with Cognito (authorization code with PKCE, no client secret).
import { createHash, randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { LOGIN_COOKIE, cognito, safePath } from "@/lib/auth";

export async function GET(request: NextRequest) {
  const c = cognito();
  if (!c) return NextResponse.redirect(new URL("/", request.url));
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const next = safePath(request.nextUrl.searchParams.get("next"));
  const url = new URL("/oauth2/authorize", c.domain);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: c.clientId,
    redirect_uri: `${c.appUrl}/auth/callback`,
    scope: "openid email",
    state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  }).toString();
  const res = NextResponse.redirect(url);
  res.cookies.set(LOGIN_COOKIE, JSON.stringify({ state, verifier, next }), {
    httpOnly: true,
    secure: c.appUrl.startsWith("https:"),
    sameSite: "lax",
    path: "/auth",
    maxAge: 600,
  });
  return res;
}
