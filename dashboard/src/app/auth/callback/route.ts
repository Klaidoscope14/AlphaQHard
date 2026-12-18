// Cognito sends people back here with a one-time code, which we swap for a
// signed ID token and keep in a cookie scripts cannot read. Someone who just
// signed up first gets their own workspace.
import { type NextRequest, NextResponse } from "next/server";
import { DEMO_COOKIE, LOGIN_COOKIE, SESSION_COOKIE, cognito, newcomer, safePath, verify } from "@/lib/auth";
import { KEY, SERVICES } from "@/lib/backend";

const SESSION_SECONDS = 8 * 3600; // same as the ID token (infra/platform)

/** Only fixed texts of ours go in here, never anything from the request. */
function failed(message: string, status: number) {
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sign-in did not finish</title>
<body style="margin:0;min-height:100vh;display:grid;align-content:center;gap:20px;padding:24px;background:#0c0c0d;color:#ededef;font:18px/1.5 system-ui,sans-serif">
<h1 style="margin:0;font-size:40px;line-height:1.05;letter-spacing:-.03em">Sign-in did not finish</h1><p style="margin:0;max-width:44ch">${message}</p>
<p style="margin:0"><a href="/auth/login" style="color:#ff7a48">Try again</a> or <a href="/" style="color:#ededef">go to the home page</a></p>`;
  const res = new NextResponse(page, { status, headers: { "content-type": "text/html; charset=utf-8" } });
  res.cookies.delete({ name: LOGIN_COOKIE, path: "/auth" });
  return res;
}

type Tokens = { id_token?: unknown; refresh_token?: unknown } | null;

async function askCognito(domain: string, fields: Record<string, string>): Promise<Tokens> {
  const reply = await fetch(new URL("/oauth2/token", domain), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  return reply?.ok ? await reply.json().catch(() => null) : null;
}

/** Makes the workspace, then asks for a token that names it. Returns the token, or what went wrong. */
async function firstVisit(c: NonNullable<ReturnType<typeof cognito>>, login: string, refresh: string): Promise<{ token: string } | { error: string }> {
  const again = "We could not set up your workspace. Your account is fine; please try again in a minute.";
  const made = await fetch(`${SERVICES.account}/v1/signup`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": KEY },
    body: JSON.stringify({ login }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (made?.status === 503) return { error: "We are not taking new sign-ups right now. You can still try the demo." };
  if (!made?.ok) return { error: again };
  // Cognito may need a moment before new tokens show the change.
  for (const wait of [0, 500, 1500]) {
    await new Promise((r) => setTimeout(r, wait));
    const fresh = await askCognito(c.domain, { grant_type: "refresh_token", client_id: c.clientId, refresh_token: refresh });
    if (typeof fresh?.id_token === "string" && (await verify(fresh.id_token))) return { token: fresh.id_token };
  }
  return { error: again };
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
    return failed("The link was opened in another browser, or too much time passed.", 400);
  }
  const tokens = await askCognito(c.domain, {
    grant_type: "authorization_code",
    client_id: c.clientId,
    code,
    redirect_uri: `${c.appUrl}/auth/callback`,
    code_verifier: login.verifier,
  });
  if (typeof tokens?.id_token !== "string") return failed("Amazon Cognito did not accept the sign-in.", 502);
  let token = tokens.id_token;
  let next = safePath(login.next);
  if (!(await verify(token))) {
    const person = await newcomer(token);
    if (!person || typeof tokens.refresh_token !== "string") return failed("Your account could not be checked.", 403);
    const visit = await firstVisit(c, person, tokens.refresh_token);
    if ("error" in visit) return failed(visit.error, 503);
    token = visit.token;
    next = "/connect"; // a new workspace is empty until an AWS account is connected
  }
  const res = NextResponse.redirect(new URL(next, c.appUrl));
  res.cookies.set(SESSION_COOKIE, token, {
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
