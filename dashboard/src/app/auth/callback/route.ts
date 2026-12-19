// After "Continue with Google", Cognito sends people back here with a one-time
// code, which we swap for a signed ID token.
import { type NextRequest, NextResponse } from "next/server";
import { LOGIN_COOKIE, cognito, safePath } from "@/lib/auth";
import { openAccount, setSession } from "@/lib/session";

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
  const account = await openAccount(tokens.id_token, async () =>
    typeof tokens.refresh_token === "string"
      ? (await askCognito(c.domain, { grant_type: "refresh_token", client_id: c.clientId, refresh_token: tokens.refresh_token }))?.id_token
      : null,
  );
  if ("error" in account) return failed(account.error, account.status);
  // A new workspace is empty until an AWS account is connected.
  const res = NextResponse.redirect(new URL(account.isNew ? "/connect" : safePath(login.next), c.appUrl));
  setSession(res, c, account.token);
  return res;
}
