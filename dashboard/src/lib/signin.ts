// "Sign in" and "Create account" lead to our own page (app/signin). "Continue
// with Google" goes through Amazon Cognito (authorization code with PKCE, no
// client secret).
import { createHash, randomBytes } from "node:crypto";
import { type NextRequest, NextResponse, connection } from "next/server";
import { DEMO_COOKIE, LOGIN_COOKIE, SESSION_COOKIE, cognito, safePath, verify } from "@/lib/auth";

/** Signed in already: straight on to the dashboard. `null` if not. */
async function alreadyIn(request: NextRequest) {
  const c = cognito();
  const next = safePath(request.nextUrl.searchParams.get("next"));
  if (c && !(await verify(request.cookies.get(SESSION_COOKIE)?.value))) return null;
  // A path, not a full address: the request may name another host than the browser used.
  const res = new NextResponse(null, { status: 307, headers: { location: c ? next : "/overview" } });
  if (c) res.cookies.delete(DEMO_COOKIE);
  return res;
}

export async function toSignIn(request: NextRequest, isNew: boolean) {
  await connection(); // decided per visit, not once when the app is built
  const into = await alreadyIn(request);
  if (into) return into;
  const to = new URLSearchParams();
  if (isNew) to.set("new", "1");
  const next = safePath(request.nextUrl.searchParams.get("next"));
  if (next !== "/overview") to.set("next", next);
  return new NextResponse(null, { status: 307, headers: { location: `/signin${to.size ? `?${to}` : ""}` } });
}

export async function toGoogle(request: NextRequest) {
  await connection();
  const c = cognito();
  const into = await alreadyIn(request);
  if (into || !c) return into ?? new NextResponse("Sign-in is not set up.", { status: 503 });
  const next = safePath(request.nextUrl.searchParams.get("next"));
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL("/oauth2/authorize", c.domain);
  url.search = new URLSearchParams({
    response_type: "code",
    identity_provider: "Google",
    client_id: c.clientId,
    redirect_uri: `${c.appUrl}/auth/callback`,
    // "profile" puts custom:tenant in the token. With "email" alone Cognito leaves
    // it out, and nobody would belong to a workspace.
    scope: "openid email profile",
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
