// Passes the dashboard's request to the cost service, so the browser only
// ever talks to the dashboard's own address (and never sees the API key).
import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

export async function GET(request: NextRequest) {
  const tenant = request.nextUrl.searchParams.get("tenant") ?? "dev";
  return forward(`${SERVICES.cost}/v1/costs?tenant=${encodeURIComponent(tenant)}`);
}
