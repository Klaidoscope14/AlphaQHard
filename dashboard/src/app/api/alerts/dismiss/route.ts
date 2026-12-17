import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

export async function POST(request: NextRequest) {
  return forward(`${SERVICES.notify}/v1/alerts/dismiss`, { method: "POST", body: await request.text() });
}
