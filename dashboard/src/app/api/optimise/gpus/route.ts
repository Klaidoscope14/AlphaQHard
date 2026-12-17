import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

// The first call reads AWS's price list, which can take a while.
export async function GET(request: NextRequest) {
  const tenant = request.nextUrl.searchParams.get("tenant") ?? "dev";
  return forward(`${SERVICES.optimise}/v1/gpus?tenant=${encodeURIComponent(tenant)}`, {}, 60_000);
}
