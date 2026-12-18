import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

export async function POST(request: NextRequest) {
  return forward(`${SERVICES.account}/v1/connect/apps`, { method: "POST", body: await request.text() }, 60_000);
}
