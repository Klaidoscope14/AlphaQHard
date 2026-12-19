// What every way of signing in ends with: a token that names a customer, kept in
// a cookie scripts cannot read. Someone new gets their own workspace first.
import type { NextResponse } from "next/server";
import { DEMO_COOKIE, LOGIN_COOKIE, SESSION_COOKIE, type cognito, newcomer, verify } from "@/lib/auth";
import { KEY, SERVICES } from "@/lib/backend";

type Cognito = NonNullable<ReturnType<typeof cognito>>;

const SESSION_SECONDS = 8 * 3600; // same as the ID token (infra/platform)

export type Opened = { token: string; isNew: boolean } | { error: string; status: number };

/** `again` asks Cognito for a newer token of the same sign-in. */
export async function openAccount(token: string, again: () => Promise<unknown>): Promise<Opened> {
  if (await verify(token)) return { token, isNew: false };
  const person = await newcomer(token);
  if (!person) return { error: "Your account could not be checked.", status: 403 };
  const failed = { error: "We could not set up your workspace. Your account is fine; please try again in a minute.", status: 503 };
  const made = await fetch(`${SERVICES.account}/v1/signup`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": KEY },
    body: JSON.stringify({ login: person }),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (made?.status === 503) return { error: "We are not taking new sign-ups right now. You can still try the demo.", status: 503 };
  if (!made?.ok) return failed;
  // Cognito may need a moment before new tokens show the change.
  for (const wait of [0, 500, 1500]) {
    await new Promise((r) => setTimeout(r, wait));
    const fresh = await again();
    if (typeof fresh === "string" && (await verify(fresh))) return { token: fresh, isNew: true };
  }
  console.error("SIGN_UP_TOKEN: the workspace is there, but new tokens do not name it");
  return failed;
}

export function setSession(res: NextResponse, c: Cognito, token: string) {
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
}
