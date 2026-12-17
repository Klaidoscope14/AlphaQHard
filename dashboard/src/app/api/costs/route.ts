// Passes the dashboard's request to the cost service, so the browser only
// ever talks to the dashboard's own address.
import type { NextRequest } from "next/server";

const COST_API_URL = process.env.COST_API_URL ?? "http://127.0.0.1:8082";

export async function GET(request: NextRequest) {
  const tenant = request.nextUrl.searchParams.get("tenant") ?? "dev";
  try {
    const res = await fetch(
      `${COST_API_URL}/v1/costs?tenant=${encodeURIComponent(tenant)}`,
      { cache: "no-store", signal: AbortSignal.timeout(5000) },
    );
    return new Response(await res.text(), {
      status: res.status,
      headers: { "content-type": "application/json" },
    });
  } catch {
    return Response.json({ error: "cost service unreachable" }, { status: 503 });
  }
}
