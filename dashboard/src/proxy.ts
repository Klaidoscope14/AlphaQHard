// Runs before every page but the public ones: people who are not signed in go
// to sign-in. A new public page must be added to the matcher below.
// API routes check for themselves as well (src/lib/backend.ts).
import { type NextRequest, NextResponse } from "next/server";
import { cognito, sessionFrom } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  if (await sessionFrom(request.cookies)) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "please sign in" }, { status: 401 });
  }
  const c = cognito();
  if (!c) return new NextResponse("Sign-in is not set up, so the dashboard is locked.", { status: 503 });
  const login = new URL("/auth/login", c.appUrl);
  login.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!$|product$|how-it-works$|security$|welcome$|signin$|auth/|demo$|demo/exit$|healthz$|_next/static/|_next/image|favicon.ico$).*)"],
};
