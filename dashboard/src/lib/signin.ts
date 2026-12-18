// Sends someone to Amazon Cognito to sign in or to sign up (authorization code
// with PKCE, no client secret). Passwords are typed only on Cognito's pages.
import { createHash, randomBytes } from "node:crypto";
import { type NextRequest, NextResponse, connection } from "next/server";
import { DEMO_COOKIE, LOGIN_COOKIE, SESSION_COOKIE, cognito, safePath, verify } from "@/lib/auth";

export async function toCognito(request: NextRequest, page: "/oauth2/authorize" | "/signup") {
  await connection(); // decided per visit, not once when the app is built
  const c = cognito();
  // A path, not a full address: the request may name another host than the browser used.
  if (!c) return new NextResponse(null, { status: 307, headers: { location: "/overview" } });
  const next = safePath(request.nextUrl.searchParams.get("next"));
  // Already signed in: "Sign in" on the public pages opens the dashboard.
  if (await verify(request.cookies.get(SESSION_COOKIE)?.value)) {
    const res = NextResponse.redirect(new URL(next, c.appUrl));
    res.cookies.delete(DEMO_COOKIE);
    return res;
  }
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL(page, c.domain);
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
    maxAge: 1800, // a new person also waits for an email
  });
  return res;
}
