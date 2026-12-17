import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

export async function POST(request: NextRequest) {
  return forward(`${SERVICES.control}/v1/decisions/resolve`, { method: "POST", body: await request.text() });
}
