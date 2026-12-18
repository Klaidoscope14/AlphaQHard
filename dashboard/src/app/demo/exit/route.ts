import { NextResponse, connection } from "next/server";
import { DEMO_COOKIE } from "@/lib/auth";

export async function GET() {
  await connection(); // a cookie is cleared per visit, so never prepared in advance
  const res = new NextResponse(null, { status: 307, headers: { location: "/welcome" } });
  res.cookies.delete(DEMO_COOKIE);
  return res;
}
