// Runs before every page: people who are not signed in go to sign-in.
// API routes check for themselves as well (src/lib/backend.ts).
import { type NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, cognito, verify } from "@/lib/auth";

export async function proxy(request: NextRequest) {
  if (await verify(request.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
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
  matcher: ["/((?!auth/|healthz$|_next/static/|_next/image|favicon.ico$).*)"],
};
