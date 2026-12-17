import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

export async function GET(request: NextRequest) {
  const tenant = request.nextUrl.searchParams.get("tenant") ?? "dev";
  return forward(`${SERVICES.ai}/v1/detection/settings?tenant=${encodeURIComponent(tenant)}`);
}

export async function PUT(request: NextRequest) {
  return forward(`${SERVICES.ai}/v1/detection/settings`, { method: "PUT", body: await request.text() });
}
