// Who is signed in. On AWS people sign in with Amazon Cognito; the session
// cookie holds Cognito's signed ID token, checked on every request. The
// customer (tenant) and roles come from that token, never from the browser.

import { createRemoteJWKSet, jwtVerify } from "jose";

export const SESSION_COOKIE = "aq_session";
export const LOGIN_COOKIE = "aq_login"; // state and PKCE verifier during sign-in

export const DEMO_COOKIE = "aq_demo";

export type Session = { user: string; tenant: string; roles: string[]; demo?: boolean };

/** The customer with made-up data that visitors may look at, if there is a demo. */
export function demoTenant(): string | null {
  return process.env.DEMO_TENANT || null;
}

/** Where people reach us. Behind the load balancer the request itself does not say. */
export function siteUrl(requestUrl: string): string {
  return cognito()?.appUrl ?? new URL(requestUrl).origin;
}

type Cookies = { get(name: string): { value: string } | undefined };

/** Who is asking: a demo visitor, or whoever signed in. The demo cookie can be
 * made by anyone, which is fine: it only ever leads to the made-up data. */
export async function sessionFrom(cookies: Cookies): Promise<Session | null> {
  const demo = demoTenant();
  if (demo && cookies.get(DEMO_COOKIE)?.value === "1") return { user: "Demo visitor", tenant: demo, roles: [], demo: true };
  return verify(cookies.get(SESSION_COOKIE)?.value);
}

// Read when asked, not when built: the same image runs everywhere.
export function cognito() {
  const { COGNITO_ISSUER, COGNITO_CLIENT_ID, COGNITO_DOMAIN, APP_URL } = process.env;
  if (!COGNITO_ISSUER || !COGNITO_CLIENT_ID || !COGNITO_DOMAIN || !APP_URL) return null;
  return { issuer: COGNITO_ISSUER, clientId: COGNITO_CLIENT_ID, domain: COGNITO_DOMAIN, appUrl: APP_URL };
}

// Without Cognito the dashboard is open only on a developer's machine.
// Anywhere else a missing setting locks it instead of exposing it.
function localMode(): boolean {
  return process.env.NODE_ENV === "development" || process.env.AUTH_DISABLED === "1";
}

let keys: { issuer: string; get: ReturnType<typeof createRemoteJWKSet> } | null = null;

export async function verify(token: string | undefined): Promise<Session | null> {
  const c = cognito();
  if (!c) return localMode() ? { user: "local-admin", tenant: "dev", roles: ["admin"] } : null;
  if (!token) return null;
  if (keys?.issuer !== c.issuer) {
    keys = { issuer: c.issuer, get: createRemoteJWKSet(new URL(`${c.issuer}/.well-known/jwks.json`)) };
  }
  try {
    const { payload } = await jwtVerify(token, keys.get, { issuer: c.issuer, audience: c.clientId, algorithms: ["RS256"] });
    const tenant = payload["custom:tenant"];
    if (payload.token_use !== "id" || typeof tenant !== "string" || !tenant) return null;
    const groups = payload["cognito:groups"];
    return {
      user: String(payload.email ?? payload["cognito:username"] ?? payload.sub),
      tenant,
      roles: Array.isArray(groups) ? groups.filter((g): g is string => typeof g === "string") : [],
    };
  } catch {
    return null;
  }
}

// Only our own pages may be returned to after sign-in.
export function safePath(next: string | null | undefined): string {
  return next && /^\/(?![/\\])/.test(next) ? next : "/overview";
}
