import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.account}/v1/connect/apps`, { admin: true, query: ["check"], timeoutMs: 60_000 });
export const POST = relay("POST", `${SERVICES.account}/v1/connect/apps`, { admin: true, timeoutMs: 60_000 });
export const PUT = relay("PUT", `${SERVICES.account}/v1/connect/apps`, { admin: true });
