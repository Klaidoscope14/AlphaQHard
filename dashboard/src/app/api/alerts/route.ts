import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

export async function GET(request: NextRequest) {
  const tenant = request.nextUrl.searchParams.get("tenant") ?? "dev";
  return forward(`${SERVICES.notify}/v1/alerts?tenant=${encodeURIComponent(tenant)}&limit=30`);
}
