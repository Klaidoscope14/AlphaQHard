import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

// Raw request rows for the Requests log and app pages (oldest first).
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const tenant = encodeURIComponent(q.get("tenant") ?? "dev");
  const to = Number(q.get("to_ms")) || Date.now();
  const from = Number(q.get("from_ms")) || to - 24 * 3600_000;
  const limit = Math.min(Number(q.get("limit")) || 2000, 20_000);
  return forward(`${SERVICES.cost}/v1/requests?tenant=${tenant}&from_ms=${from}&to_ms=${to}&limit=${limit}`, {}, 20_000);
}
