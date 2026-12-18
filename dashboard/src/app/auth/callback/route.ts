// Cognito sends people back here with a one-time code, which we swap for a
// signed ID token and keep in a cookie scripts cannot read.
import { type NextRequest, NextResponse } from "next/server";
import { DEMO_COOKIE, LOGIN_COOKIE, SESSION_COOKIE, cognito, safePath, verify } from "@/lib/auth";

const SESSION_SECONDS = 8 * 3600; // same as the ID token (infra/platform)

function failed(message: string, status: number) {
  const res = new NextResponse(`${message}\n\nTry again: /auth/login`, { status, headers: { "content-type": "text/plain" } });
  res.cookies.delete({ name: LOGIN_COOKIE, path: "/auth" });
  return res;
}

export async function GET(request: NextRequest) {
  const c = cognito();
  if (!c) return failed("Sign-in is not set up.", 503);
  let login: { state?: string; verifier?: string; next?: string } = {};
  try {
    login = JSON.parse(request.cookies.get(LOGIN_COOKIE)?.value ?? "{}");
  } catch {
    /* treated as missing */
  }
  const code = request.nextUrl.searchParams.get("code");
  // The state ties this reply to the sign-in this same browser started.
  if (!code || !login.state || !login.verifier || login.state !== request.nextUrl.searchParams.get("state")) {
    return failed("Sign-in did not complete.", 400);
  }
  const reply = await fetch(new URL("/oauth2/token", c.domain), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: c.clientId,
      code,
      redirect_uri: `${c.appUrl}/auth/callback`,
      code_verifier: login.verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  const tokens = reply?.ok ? await reply.json().catch(() => null) : null;
  if (typeof tokens?.id_token !== "string") return failed("Cognito did not accept the sign-in.", 502);
  if (!(await verify(tokens.id_token))) {
    return failed("You are signed in, but your account is not linked to a customer. Ask your admin to add you.", 403);
  }
  const res = NextResponse.redirect(new URL(safePath(login.next), c.appUrl));
  res.cookies.set(SESSION_COOKIE, tokens.id_token, {
    httpOnly: true,
    secure: c.appUrl.startsWith("https:"),
    // "lax" also keeps other sites from sending our buttons' requests for you.
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
  res.cookies.delete({ name: LOGIN_COOKIE, path: "/auth" });
  // The demo cookie wins over a sign-in, so someone who tried the demo first would stay in it.
  res.cookies.delete(DEMO_COOKIE);
  return res;
}
