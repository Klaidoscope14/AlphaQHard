import type { NextRequest } from "next/server";
import { SERVICES, forward } from "@/lib/backend";

export async function PUT(request: NextRequest) {
  return forward(`${SERVICES.limit}/v1/budgets`, { method: "PUT", body: await request.text() });
}

export async function DELETE(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const tenant = encodeURIComponent(q.get("tenant") ?? "dev");
  const app = encodeURIComponent(q.get("app") ?? "");
  return forward(`${SERVICES.limit}/v1/budgets?tenant=${tenant}&app=${app}`, { method: "DELETE" });
}
