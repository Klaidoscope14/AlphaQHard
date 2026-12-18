// "Try the demo": look around a made-up shop without an account.
import { type NextRequest, NextResponse, connection } from "next/server";
import { DEMO_COOKIE, demoTenant, siteUrl } from "@/lib/auth";

export async function GET(request: NextRequest) {
  await connection(); // decided per visit, not once when the app is built
  const on = demoTenant() !== null;
  // A path, not a full address: behind a proxy the request does not say where we are.
  const res = new NextResponse(null, { status: 307, headers: { location: on ? "/overview" : "/" } });
  if (on) {
    res.cookies.set(DEMO_COOKIE, "1", {
      httpOnly: true,
      secure: siteUrl(request.url).startsWith("https:"),
      sameSite: "lax",
      path: "/",
      maxAge: 2 * 3600,
    });
  }
  return res;
}
