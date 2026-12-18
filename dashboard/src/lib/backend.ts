// Server-side helper: forwards dashboard requests to our services with the
// internal API key, so the key never reaches the browser.

import type { NextRequest } from "next/server";
import { type Session, sessionFrom } from "@/lib/auth";

export const KEY = process.env.AQ_API_KEY ?? "dev-key";

export const SERVICES = {
  cost: process.env.COST_API_URL ?? "http://127.0.0.1:8082",
  limit: process.env.LIMIT_API_URL ?? "http://127.0.0.1:8083",
  control: process.env.CONTROL_API_URL ?? "http://127.0.0.1:8084",
  notify: process.env.NOTIFY_API_URL ?? "http://127.0.0.1:8085",
  ai: process.env.AI_API_URL ?? "http://127.0.0.1:8086",
  optimise: process.env.OPTIMISE_API_URL ?? "http://127.0.0.1:8087",
  account: process.env.ACCOUNT_API_URL ?? "http://127.0.0.1:8088",
};

// AQ_MOCK=1 answers from sample data instead of the services (npm run dev:mock).
// Sign-in still applies: without Cognito, `next dev` signs you in as a local admin.
export const MOCK = process.env.AQ_MOCK === "1";

type Options = {
  /** Only admins may call this. */
  admin?: boolean;
  timeoutMs?: number;
  /** Query values to pass on. Anything else the browser sends is ignored. */
  query?: string[];
};

/** Checks the sign-in. Returns the session, or the response to send instead. */
export async function signedIn(request: NextRequest, admin = false, demoMay = false): Promise<Session | Response> {
  const session = await sessionFrom(request.cookies);
  if (!session) return Response.json({ error: "please sign in" }, { status: 401 });
  // Visitors may look, never change anything, whatever the route allows.
  if (session.demo && request.method !== "GET" && !demoMay) {
    return Response.json({ error: "this is a demo: you can look at everything, but not change it" }, { status: 403 });
  }
  if (admin && !session.roles.includes("admin")) {
    return Response.json({ error: "only admins may do this" }, { status: 403 });
  }
  return session;
}

/** The browser's JSON body, with the customer set from the sign-in. */
export async function bodyFor(request: NextRequest, session: Session): Promise<Record<string, unknown> | null> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  // Some services read field names without regard to capitals, so "Tenant" next to
  // our "tenant" could name another customer. Drop every spelling of it.
  const own = Object.entries(body).filter(([k]) => k.normalize("NFKC").toLowerCase() !== "tenant");
  return { ...Object.fromEntries(own), tenant: session.tenant };
}

// All visitors see the same data, so one answer serves them all for a moment:
// a crowd in the demo must not slow down real customers.
const DEMO_FRESH_MS = 3000;
const demoAnswers = new Map<string, { at: number; answer: Promise<{ status: number; text: string }> }>();

function shared(key: string, ask: () => Promise<{ status: number; text: string }>) {
  const now = Date.now();
  const had = demoAnswers.get(key);
  if (had && now - had.at < DEMO_FRESH_MS) return had.answer;
  // Addresses come from the browser, so keep only a few.
  if (demoAnswers.size > 200) demoAnswers.clear();
  const answer = ask();
  demoAnswers.set(key, { at: now, answer });
  return answer;
}

/** A dashboard API route that passes the request on to one of our services. */
export function relay(method: "GET" | "POST" | "PUT" | "DELETE", target: string, opts: Options = {}) {
  return async (request: NextRequest): Promise<Response> => {
    const session = await signedIn(request, opts.admin);
    if (session instanceof Response) return session;
    const url = new URL(target);
    let body: string | undefined;
    if (method === "GET" || method === "DELETE") {
      for (const k of opts.query ?? []) {
        const v = request.nextUrl.searchParams.get(k);
        if (v !== null) url.searchParams.set(k, v);
      }
      url.searchParams.set("tenant", session.tenant);
    } else {
      const json = await bodyFor(request, session);
      if (!json) return Response.json({ error: "bad request" }, { status: 400 });
      body = JSON.stringify(json);
    }
    try {
      const ask = async () => {
        if (MOCK) {
          const { mockResponse } = await import("./mock");
          const res = await mockResponse(url.href, { method, body });
          return { status: res.status, text: await res.text() };
        }
        const res = await fetch(url, {
        method,
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        headers: {
          "content-type": "application/json",
          "x-api-key": KEY,
          // Headers carry plain ASCII only.
          "x-aq-user": session.user.replace(/[^\x21-\x7e]/g, "?"),
          "x-aq-roles": session.roles.map(encodeURIComponent).join(","),
        },
      });
        // A refused internal key is our problem, not a reason to sign in again.
        return { status: res.status === 401 ? 502 : res.status, text: await res.text() };
      };
      const { status, text } = session.demo && method === "GET" ? await shared(url.href, ask) : await ask();
      return new Response(text, {
        status,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    } catch {
      return Response.json({ error: "service unreachable" }, { status: 503 });
    }
  };
}
