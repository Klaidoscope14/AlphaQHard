import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.account}/v1/rollback`, { query: ["app"], timeoutMs: 30_000 });
export const POST = relay("POST", `${SERVICES.account}/v1/rollback`, { admin: true, timeoutMs: 60_000 });
