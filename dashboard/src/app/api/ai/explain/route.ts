import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

// The agent may make several AI calls, so allow up to 90 s.
export async function POST(request: NextRequest) {
  return forward(`${SERVICES.ai}/v1/explain`, { method: "POST", body: await request.text() }, 90_000);
}
