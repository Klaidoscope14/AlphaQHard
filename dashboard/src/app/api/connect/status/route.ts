import { SERVICES, relay } from "@/lib/backend";

export const GET = relay("GET", `${SERVICES.account}/v1/connect/status`, { timeoutMs: 20_000 });
